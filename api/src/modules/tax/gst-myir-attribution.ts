import type { GstAdjustment, GstCalculationSnapshot, GstCalculationSource, GstMyIrBoxNumber } from '@ledgercraft/contracts';
import { decimal, moneyToCents, roundMoney, type Decimal } from '../invoices/money';
import { allocateGstSettlements } from './gst-payments';
import { adjustmentBoxAmount } from './gst-return-boxes';

/** Which saved source put how much into a box. Amounts come from the snapshot only. */
export type AttributedType = 'invoice' | 'bill' | 'expense' | 'credit_note' | 'payment' | 'bill_payment' | 'credit_note_refund' | 'customs_gst' | 'adjustment' | 'prior_period_correction' | 'journal' | 'box';
export type AttributedSource = {
  type: AttributedType;
  id: string;
  /** The invoice, bill or credit note behind a settlement or credit. */
  documentId?: string;
  reversal: boolean;
  date: string | null;
  amount: string;
  /** Position in the saved adjustments or corrections. */
  index?: number;
};
export type BoxAttribution =
  | { status: 'available'; total: string; note: string | null; sources: AttributedSource[] }
  | { status: 'supporting'; supportsBox: GstMyIrBoxNumber; total: string; note: string | null; sources: AttributedSource[] }
  | { status: 'unavailable'; reason: string };

export const V2_REASON = 'Source detail is unavailable for this snapshot version (gst-ledger-v2). The saved box amounts are unchanged.';
export const OMITTED_REASON = 'This box needs confirmation, so there is no amount to break down.';
export const UNRECONCILED_REASON = 'The saved snapshot does not hold enough detail to match sources to this box to the cent, so no source list is shown. The saved box amount is unchanged.';
const MATCHED_NOTE = 'The snapshot does not store a tax code for each invoice. Untaxed invoices were matched to the saved zero-rated and exempt totals; this is the only combination that agrees.';
const REMAINDER_NOTE = 'One source has both taxed and untaxed lines. Its share is what remains of the saved total after every other source.';

type Values = GstCalculationSource['values'];
type Snapshot = Extract<GstCalculationSnapshot, { version: 'gst-ledger-v3' }>;
/** `untaxed` is the part of `gross` without GST: all of it, none of it, or an estimate for a mixed document. */
type Movement = Omit<AttributedSource, 'amount'> & { gross: Decimal; gst: Decimal; document: string | null; kind: 'taxed' | 'untaxed' | 'mixed'; untaxed: Decimal };

const ZERO = decimal(0);
const text = (values: Values, key: string) => (values[key] == null ? null : String(values[key]));
const amountOf = (values: Values | undefined, key: string) => decimal(values?.[key] == null ? '0' : String(values[key]));
const total = <T>(rows: T[], pick: (row: T) => Decimal) => rows.reduce((sum, row) => sum.add(pick(row)), ZERO);
const isZero = (value: Decimal) => value.compare(0) === 0;
const negateIf = (value: Decimal, negative: boolean) => (negative ? ZERO.sub(value) : value);
const sameCents = (left: Decimal, right: string) => moneyToCents(left) === moneyToCents(right);

const SALES = new Set(['invoice', 'invoice_cancellation', 'invoice_restore', 'credit_note', 'credit_note_reversal']);
const BILLS = new Set(['bill', 'bill_void', 'bill_restore']);
const EXPENSES = new Set(['expense', 'expense_reversal']);
const CUSTOMS = new Set(['customs_gst', 'customs_gst_reversal']);
const NEGATIVE = new Set(['invoice_cancellation', 'bill_void', 'expense_reversal', 'credit_note']);
/** 3/23 of a gross rounds to the cent, so the reverse can be out by just under 4 cents. */
const SINGLE_ROUNDING = '0.04';
const REMAINDER_TOLERANCE = '0.10';

function taxClass(gross: Decimal, tax: Decimal): Pick<Movement, 'kind' | 'untaxed'> {
  if (isZero(tax)) return { kind: 'untaxed', untaxed: gross };
  const untaxed = gross.sub(tax.mul('23').div('3'));
  return untaxed.abs().compare(SINGLE_ROUNDING) <= 0 ? { kind: 'taxed', untaxed: ZERO } : { kind: 'mixed', untaxed };
}

/** Read-only index over one snapshot. The registration rules mirror gst-registration.repository.ts. */
function index(snapshot: Snapshot) {
  const byType = (type: GstCalculationSource['type']) => new Map(snapshot.sources.filter((row) => row.type === type).map((row) => [row.id, row]));
  const journals = byType('journals'); const invoices = byType('invoices'); const bills = byType('bills'); const expenses = byType('expenses');
  const payments = byType('payments'); const billPayments = byType('billPayments'); const creditNotes = byType('creditNotes'); const refunds = byType('creditNoteRefunds');
  const lines = new Map<string, GstCalculationSource[]>();
  for (const row of byType('journalLines').values()) {
    const journal = String(row.values.journalId);
    const rows = lines.get(journal);
    if (rows) rows.push(row); else lines.set(journal, [row]);
  }
  const { settings, period } = snapshot;
  const registeredFrom = settings.configured && settings.gstRegistrationStatus === 'registered' ? settings.gstRegisteredFrom : null;
  const from = registeredFrom && registeredFrom > period.from ? registeredFrom : period.from;

  const firstPosted = new Map<string, string>();
  for (const row of journals.values()) {
    const key = `${row.values.referenceType}:${row.values.referenceId}`;
    const previous = firstPosted.get(key);
    if (!previous || row.date < previous) firstPosted.set(key, row.date);
  }
  const supplyDate = (kind: string, sources: Map<string, GstCalculationSource>, id: string | null | undefined) => (id ? firstPosted.get(`${kind}:${id}`) ?? sources.get(id)?.date : undefined);
  const creditDate = (id: string | null | undefined) => supplyDate('invoice', invoices, id ? creditNotes.get(id)?.documentId : undefined);
  function origin(row: GstCalculationSource, seen = new Set<string>()): string {
    if (seen.has(row.id)) return row.date;
    seen.add(row.id);
    const type = text(row.values, 'referenceType') ?? ''; const id = text(row.values, 'referenceId');
    if (['invoice', 'invoice_cancellation', 'invoice_restore'].includes(type)) return supplyDate('invoice', invoices, id) ?? row.date;
    if (BILLS.has(type)) return supplyDate('bill', bills, id) ?? row.date;
    if (type === 'expense') return supplyDate('expense', expenses, id) ?? row.date;
    if (type === 'credit_note') return creditDate(id) ?? row.date;
    const source = id ? journals.get(id) : undefined;
    if (source) return origin(source, seen);
    return type === 'expense_reversal' ? supplyDate('expense', expenses, id) ?? row.date : row.date;
  }
  return {
    journals: [...journals.values()], journalById: journals, invoices, bills, expenses, payments, billPayments, creditNotes, refunds, registeredFrom, from, to: period.to,
    eligible: (row: GstCalculationSource) => !registeredFrom || origin(row) >= registeredFrom,
    creditExcluded: (id: string) => Boolean(registeredFrom && (creditDate(id) ?? registeredFrom) < registeredFrom),
    /** Debit minus credit on one GST control account. */
    accountNet: (journalId: string, account: string) => total((lines.get(journalId) ?? []).filter((row) => row.values.accountNumber === account), (row) => amountOf(row.values, 'debit').sub(amountOf(row.values, 'credit'))),
  };
}
type Index = ReturnType<typeof index>;

function referencedDocument(ix: Index, row: GstCalculationSource, documents: Map<string, GstCalculationSource>): string | null {
  const id = text(row.values, 'referenceId');
  if (!id || documents.has(id)) return id;
  // A reversal can point at the journal it reverses.
  const original = ix.journalById.get(id);
  return original ? text(original.values, 'referenceId') : id;
}

function invoiceClass(ix: Index, invoiceId: string | null, gross: Decimal): Pick<Movement, 'kind' | 'untaxed'> {
  const invoice = invoiceId ? ix.invoices.get(invoiceId) : undefined;
  if (!invoice) return { kind: 'mixed', untaxed: ZERO };
  const base = amountOf(invoice.values, 'baseTotal');
  const whole = taxClass(base, amountOf(invoice.values, 'baseTaxAmount'));
  if (whole.kind === 'untaxed') return { kind: 'untaxed', untaxed: gross };
  return whole.kind === 'taxed' || isZero(base) ? { kind: 'taxed', untaxed: ZERO } : { kind: 'mixed', untaxed: gross.mul(whole.untaxed).div(base) };
}

function invoiceSales(ix: Index): Movement[] {
  return ix.journals.filter((row) => SALES.has(String(row.values.referenceType)) && row.date >= ix.from && row.date <= ix.to && ix.eligible(row)).map((row): Movement => {
    const type = String(row.values.referenceType);
    const credit = type === 'credit_note' || type === 'credit_note_reversal';
    const id = referencedDocument(ix, row, credit ? ix.creditNotes : ix.invoices);
    const document = credit ? (id ? ix.creditNotes.get(id)?.documentId ?? null : null) : id;
    const gross = negateIf(amountOf(row.values, 'total'), NEGATIVE.has(type));
    return {
      type: credit ? 'credit_note' : 'invoice', id: id ?? row.id, ...(document ? { documentId: document } : {}), document, date: row.date,
      reversal: type === 'invoice_cancellation' || type === 'credit_note_reversal', gross, gst: ZERO.sub(ix.accountNet(row.id, '2200')), ...invoiceClass(ix, document, gross),
    };
  });
}

type Settlement = Parameters<typeof allocateGstSettlements>[0][number];
type Credit = NonNullable<Parameters<typeof allocateGstSettlements>[3]>[number];
type SettlementEvent = { kind: 'receipt' | 'credit'; id: string; documentId: string; reverse: boolean; date: string; gross: Decimal; tax: Decimal };

/**
 * One amount per settlement event, using the engine's own cumulative allocator.
 * An event's share is the allocation with it minus the allocation without it, so the
 * shares of a document always add up to the engine's figure for that document.
 */
function settlementEvents(rows: Settlement[], budgets: Map<string, string>, period: { from: string; to: string }, credits: Credit[] = []): SettlementEvent[] {
  const result: SettlementEvent[] = [];
  for (const documentId of new Set(rows.map((row) => row.documentId))) {
    if (!budgets.has(documentId)) continue;
    const events = [
      ...rows.filter((row) => row.documentId === documentId).flatMap((row) => [{ kind: 'receipt' as const, row, date: row.date, reverse: false }, ...(row.reversalDate ? [{ kind: 'receipt' as const, row, date: row.reversalDate, reverse: true }] : [])]),
      ...credits.filter((row) => row.documentId === documentId).flatMap((row) => [{ kind: 'credit' as const, row, date: row.date, reverse: false }, ...(row.reversalDate ? [{ kind: 'credit' as const, row, date: row.reversalDate, reverse: true }] : [])]),
    ].filter((event) => event.date <= period.to)
      // Same order as allocateGstSettlements.
      .sort((a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind) || Number(a.reverse) - Number(b.reverse) || a.row.id.localeCompare(b.row.id));
    const receipts = new Map<string, Settlement>(); const credited = new Map<string, Credit>();
    let before = { gross: '0.00', tax: '0.00' };
    for (const event of events) {
      const reversalDate = event.reverse ? event.date : null;
      if (event.kind === 'receipt') receipts.set(event.row.id, { ...event.row, reversalDate }); else credited.set(event.row.id, { ...event.row, reversalDate });
      const after = allocateGstSettlements([...receipts.values()], budgets, { from: '0001-01-01', to: period.to }, [...credited.values()]);
      if (event.date >= period.from) {
        result.push({ kind: event.kind, id: event.row.id, documentId, reverse: event.reverse, date: event.date, gross: decimal(after.gross).sub(before.gross), tax: decimal(after.tax).sub(before.tax) });
      }
      before = after;
    }
  }
  return result;
}

function settlement(row: GstCalculationSource, document: GstCalculationSource): Settlement {
  return {
    id: row.id, documentId: document.id, amount: String(row.values.amount), date: row.date, reversalDate: text(row.values, 'reversalDate'), status: 'completed',
    total: String(document.values.total), baseTotal: String(document.values.baseTotal), currency: String(document.values.currency), bookBaseAmount: text(row.values, 'bookBaseAmount'),
  };
}
const convertible = (row: Settlement) => row.currency === 'NZD' || row.bookBaseAmount !== null;

function settlementRows(rows: Map<string, GstCalculationSource>, documents: Map<string, GstCalculationSource>): Settlement[] {
  return [...rows.values()].flatMap((row) => { const document = documents.get(row.documentId ?? ''); return document ? [settlement(row, document)] : []; });
}

/** GST posted by a document's original journal, or null when that journal is before registration. */
function postedTax(ix: Index, kind: 'invoice' | 'bill', account: string): Map<string, string> {
  const result = new Map<string, Decimal>();
  for (const row of ix.journals) {
    const id = text(row.values, 'referenceId');
    if (row.values.referenceType !== kind || !id || !ix.eligible(row) || (ix.registeredFrom && row.date < ix.registeredFrom)) continue;
    result.set(id, (result.get(id) ?? ZERO).add(negateIf(ix.accountNet(row.id, account), kind === 'invoice')));
  }
  return new Map([...result].map(([id, amount]) => [id, amount.toFixed()]));
}

function paymentSales(ix: Index): Movement[] {
  const period = { from: ix.from, to: ix.to };
  const credits: Credit[] = [...ix.creditNotes.values()].filter((row) => row.documentId && !ix.creditExcluded(row.id)).map((row) => ({
    id: row.id, documentId: row.documentId!, amount: String(row.values.receivableAmount), date: row.date, reversalDate: text(row.values, 'reversalDate'),
    tax: amountOf(row.values, 'baseTaxAmount').sub(amountOf(row.values, 'baseCustomerCreditTaxAmount')).toFixed(),
  }));
  const receipts = settlementEvents(settlementRows(ix.payments, ix.invoices).filter(convertible), postedTax(ix, 'invoice', '2200'), period, credits).map((event): Movement => ({
    type: event.kind === 'credit' ? 'credit_note' : 'payment', id: event.id, documentId: event.documentId, document: event.documentId,
    reversal: event.reverse, date: event.date, gross: event.gross, gst: event.tax, ...invoiceClass(ix, event.documentId, event.gross),
  }));
  const refunds: Settlement[] = [...ix.refunds.values()].flatMap((row) => {
    const credit = ix.creditNotes.get(row.documentId ?? '');
    return credit && !ix.creditExcluded(credit.id) ? [{
      id: row.id, documentId: credit.id, amount: String(row.values.amount), date: row.date, reversalDate: text(row.values, 'reversalDate'), status: 'completed',
      total: String(credit.values.customerCreditAmount), baseTotal: String(credit.values.customerCreditAmount), currency: 'NZD', bookBaseAmount: text(row.values, 'bookBaseAmount'),
    }] : [];
  });
  const refundTax = new Map(refunds.map((row) => [row.documentId, String(ix.creditNotes.get(row.documentId)!.values.baseCustomerCreditTaxAmount)]));
  return [...receipts, ...settlementEvents(refunds, refundTax, period).map((event): Movement => {
    const invoiceId = ix.creditNotes.get(event.documentId)?.documentId ?? null; const gross = ZERO.sub(event.gross);
    return { type: 'credit_note_refund', id: event.id, ...(invoiceId ? { documentId: invoiceId } : {}), document: invoiceId, reversal: event.reverse, date: event.date, gross, gst: ZERO.sub(event.tax), ...invoiceClass(ix, invoiceId, gross) };
  })];
}

/** `gross` is the most a purchase could add to Box 11; `untaxed` estimates how much of that is not claimable. */
function purchases(ix: Index, basis: Snapshot['period']['basis']): Movement[] {
  const inPeriod = ix.journals.filter((row) => row.date >= ix.from && row.date <= ix.to && ix.eligible(row));
  const expenseRows = inPeriod.filter((row) => EXPENSES.has(String(row.values.referenceType))).map((row): Movement => {
    const id = referencedDocument(ix, row, ix.expenses); const values = id ? ix.expenses.get(id)?.values : undefined;
    const proportion = amountOf(values, 'claimablePercentage').div('100').mul(decimal('100').sub(amountOf(values, 'privateUsePercentage'))).div('100');
    const excluded = values?.gstTreatment === 'exempt' || values?.gstTreatment === 'zero_rated';
    const claimed = excluded ? ZERO : decimal(roundMoney(amountOf(values, 'baseTaxAmount').mul(proportion)));
    const eligible = isZero(claimed) ? ZERO : decimal(roundMoney(amountOf(values, 'baseAmount').mul(proportion)));
    const reversal = row.values.referenceType === 'expense_reversal';
    return { type: 'expense', id: id ?? row.id, document: id, reversal, date: row.date, gross: negateIf(eligible, reversal), gst: ix.accountNet(row.id, '2150'), kind: 'taxed', untaxed: ZERO };
  });
  const billClass = (id: string | null, gross: Decimal): Pick<Movement, 'kind' | 'untaxed'> => {
    const values = id ? ix.bills.get(id)?.values : undefined; const base = amountOf(values, 'baseTotal');
    const whole = taxClass(base, amountOf(values, 'baseTaxAmount'));
    return whole.kind !== 'mixed' || isZero(base) ? { kind: 'taxed', untaxed: ZERO } : { kind: 'mixed', untaxed: gross.mul(whole.untaxed).div(base) };
  };
  const billBudget = (id: string | null) => { const values = id ? ix.bills.get(id)?.values : undefined; return isZero(amountOf(values, 'baseTaxAmount')) ? ZERO : amountOf(values, 'baseTotal'); };
  if (basis === 'invoice') {
    return [...expenseRows, ...inPeriod.filter((row) => BILLS.has(String(row.values.referenceType))).map((row): Movement => {
      const id = referencedDocument(ix, row, ix.bills); const reversal = row.values.referenceType === 'bill_void'; const gross = negateIf(billBudget(id), reversal);
      return { type: 'bill', id: id ?? row.id, document: id, reversal, date: row.date, gross, gst: ix.accountNet(row.id, '2150'), ...billClass(id, gross) };
    })];
  }
  const settlements = settlementRows(ix.billPayments, ix.bills); const tax = postedTax(ix, 'bill', '2150');
  const budgets = new Map(settlements.map((row) => [row.documentId, tax.has(row.documentId) ? roundMoney(billBudget(row.documentId)) : '0.00']));
  const period = { from: ix.from, to: ix.to };
  const gst = new Map(settlementEvents(settlements.filter(convertible), tax, period).map((event) => [`${event.id}:${event.reverse}`, event.tax]));
  return [...expenseRows, ...settlementEvents(settlements, budgets, period).map((event): Movement => ({
    type: 'bill_payment', id: event.id, documentId: event.documentId, document: event.documentId, reversal: event.reverse, date: event.date,
    gross: event.tax, gst: gst.get(`${event.id}:${event.reverse}`) ?? ZERO, ...billClass(event.documentId, event.tax),
  }))];
}

/** The remainder belongs to a mixed document only when exactly one exists and its own GST supports the size. */
function soleMixed(rows: Movement[], remainder: Decimal): Movement | null {
  const mixed = rows.filter((row) => row.kind === 'mixed' && !isZero(row.gross));
  return mixed.length === 1 && mixed[0].untaxed.sub(remainder).abs().compare(REMAINDER_TOLERANCE) <= 0 ? mixed[0] : null;
}

/** Finds the one set of untaxed invoices whose net gross is `target`. Null when none or more than one exists. */
function onlyCombination(nets: Array<[string, bigint]>, target: bigint): Set<string> | null {
  const found = new Map<bigint, { count: number; mask: bigint }>([[0n, { count: 1, mask: 0n }]]);
  for (const [position, [, net]] of nets.entries()) {
    // Copied first: counts found in this round must not include this invoice twice.
    for (const [sum, entry] of [...found].map(([key, value]) => [key, { ...value }] as const)) {
      const next = sum + net; const existing = found.get(next); const mask = entry.mask | (1n << BigInt(position));
      if (existing) existing.count += entry.count; else found.set(next, { count: entry.count, mask });
    }
    if (found.size > 20_000) return null;
  }
  const match = found.get(target);
  return match?.count === 1 ? new Set(nets.filter((_, position) => (match.mask >> BigInt(position)) & 1n).map(([id]) => id)) : null;
}

type Split = { zero: Map<Movement, Decimal>; exempt: Map<Movement, Decimal>; note: string | null };
/** Splits untaxed sales into the saved zero-rated and exempt totals, or null when the snapshot cannot settle it. */
function splitUntaxed(rows: Movement[], zeroTotal: Decimal, exemptTotal: Decimal): Split | null {
  const untaxed = rows.filter((row) => row.kind === 'untaxed'); const all = new Map(untaxed.map((row) => [row, row.gross]));
  if (isZero(zeroTotal) || isZero(exemptTotal)) {
    const single = isZero(exemptTotal) ? zeroTotal : exemptTotal;
    const remainder = single.sub(total(untaxed, (row) => row.gross));
    let note: string | null = null;
    if (!isZero(remainder)) {
      const mixed = soleMixed(rows, remainder);
      if (!mixed) return null;
      all.set(mixed, remainder); note = REMAINDER_NOTE;
    }
    return isZero(exemptTotal) ? { zero: all, exempt: new Map(), note } : { zero: new Map(), exempt: all, note };
  }
  if (!isZero(total(untaxed, (row) => row.gross).sub(zeroTotal).sub(exemptTotal))) return null;
  const nets = new Map<string, Decimal>();
  for (const row of untaxed) nets.set(row.document ?? row.id, (nets.get(row.document ?? row.id) ?? ZERO).add(row.gross));
  const combination = onlyCombination([...nets].filter(([, net]) => !isZero(net)).map(([id, net]) => [id, moneyToCents(net)]), moneyToCents(zeroTotal));
  if (!combination) return null;
  // Documents that net to nil stay in Box 5 and Box 7: the snapshot cannot say which class they were.
  const pick = (wanted: boolean) => new Map([...all].filter(([row]) => !isZero(nets.get(row.document ?? row.id)!) && combination.has(row.document ?? row.id) === wanted));
  return { zero: pick(true), exempt: pick(false), note: MATCHED_NOTE };
}

const unavailable = (reason: string): BoxAttribution => ({ status: 'unavailable', reason });

/** The gate every list goes through: it must equal the saved box to the cent or it is not shown. */
function reconciled(box: string | undefined, sources: AttributedSource[], note: string | null = null): BoxAttribution {
  if (box === undefined) return unavailable(OMITTED_REASON);
  if (!sameCents(total(sources, (row) => decimal(row.amount)), box)) return unavailable(UNRECONCILED_REASON);
  return { status: 'available', total: box, note, sources: [...sources].sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999')) };
}
function supporting(box: string | undefined, supportsBox: GstMyIrBoxNumber, from: BoxAttribution): BoxAttribution {
  if (box === undefined) return unavailable(OMITTED_REASON);
  return from.status === 'available' ? { ...from, status: 'supporting', supportsBox } : unavailable(UNRECONCILED_REASON);
}

export function attributeGstBoxes(snapshot: Snapshot, adjustments: GstAdjustment[]): Record<GstMyIrBoxNumber, BoxAttribution> {
  const boxes = snapshot.myIrBoxes; const ix = index(snapshot); const { basis } = snapshot.period;
  const listed = (rows: Movement[], pick: (row: Movement) => Decimal): AttributedSource[] => rows.flatMap((row) => {
    const amount = pick(row);
    return isZero(amount) ? [] : [{ type: row.type, id: row.id, ...(row.documentId ? { documentId: row.documentId } : {}), reversal: row.reversal, date: row.date, amount: roundMoney(amount) }];
  });
  const adjusted = (kind: 'output' | 'input', pick: (row: GstAdjustment) => string): AttributedSource[] => adjustments.flatMap((row, position) => {
    const amount = pick(row);
    return row.kind !== kind || isZero(decimal(amount)) ? [] : [{ type: 'adjustment' as const, id: `adjustment-${position + 1}`, reversal: false, date: null, amount: roundMoney(amount), index: position }];
  });
  const gross = (row: GstAdjustment) => row.grossAdjustment ?? '0.00';
  const corrections = (kind: 'output' | 'input'): AttributedSource[] => (snapshot.priorPeriodCorrections ?? []).flatMap((row, position) => (row.kind === kind
    ? [{ type: 'prior_period_correction' as const, id: row.id, reversal: false, date: null, amount: row.amount, index: position }] : []));

  const sales = basis === 'payments' ? paymentSales(ix) : invoiceSales(ix);
  const bought = purchases(ix, basis);
  const customs: AttributedSource[] = ix.journals.filter((row) => CUSTOMS.has(String(row.values.referenceType)) && row.date >= snapshot.period.from && row.date <= ix.to).map((row): AttributedSource => ({
    type: 'customs_gst', id: referencedCustoms(ix, row), reversal: row.values.referenceType === 'customs_gst_reversal', date: row.date, amount: roundMoney(ix.accountNet(row.id, '2150')),
  }));

  const box5 = (() => {
    if (boxes['5'] === undefined || boxes['6'] === undefined) return { five: unavailable(OMITTED_REASON), six: unavailable(OMITTED_REASON), seven: unavailable(OMITTED_REASON) };
    const exemptTotal = decimal(snapshot.figures.totalSales).sub(boxes['5']);
    const split = splitUntaxed(sales, decimal(boxes['6']), exemptTotal);
    const included = (row: Movement) => row.gross.sub(split?.exempt.get(row) ?? 0);
    return {
      five: split || isZero(exemptTotal) ? reconciled(boxes['5'], [...listed(sales, included), ...adjusted('output', gross)], isZero(exemptTotal) ? null : split!.note) : unavailable(UNRECONCILED_REASON),
      six: split ? reconciled(boxes['6'], listed(sales, (row) => split.zero.get(row) ?? ZERO), split.note) : unavailable(UNRECONCILED_REASON),
      seven: split ? reconciled(boxes['7'], [...listed(sales, (row) => included(row).sub(split.zero.get(row) ?? 0)), ...adjusted('output', gross)], split.note) : unavailable(UNRECONCILED_REASON),
    };
  })();

  const eleven = (() => {
    if (boxes['11'] === undefined) return unavailable(OMITTED_REASON);
    const inputGross = adjusted('input', gross);
    const surplus = total(bought, (row) => row.gross).add(total(inputGross, (row) => decimal(row.amount))).sub(boxes['11']);
    const mixed = isZero(surplus) ? undefined : soleMixed(bought, surplus);
    if (mixed === null) return unavailable(UNRECONCILED_REASON);
    return reconciled(boxes['11'], [...listed(bought, (row) => (row === mixed ? row.gross.sub(surplus) : row.gross)), ...inputGross], mixed ? REMAINDER_NOTE : null);
  })();

  const combined = (box: '10' | '14' | '15', parts: Array<['8' | '9' | '10' | '12' | '13' | '14', boolean]>): BoxAttribution => reconciled(boxes[box], parts.map(([part, subtract]): AttributedSource => ({
    type: 'box', id: `box-${part}`, reversal: false, date: null, amount: roundMoney(negateIf(decimal(boxes[part]), subtract)),
  })));
  // Without Boxes 8 and 9 (or 12 and 13) the engine saves the ledger GST in the total box, so ledger GST is listed.
  const manual = (account: '2200' | '2150'): AttributedSource[] => ix.journals.flatMap((row) => {
    const type = String(row.values.referenceType);
    if (SALES.has(type) || BILLS.has(type) || EXPENSES.has(type) || CUSTOMS.has(type) || row.date < ix.from || row.date > ix.to || !ix.eligible(row)) return [];
    const amount = negateIf(ix.accountNet(row.id, account), account === '2200');
    return isZero(amount) ? [] : [{ type: 'journal' as const, id: row.id, reversal: false, date: row.date, amount: roundMoney(amount) }];
  });
  const ledgerOutput = () => reconciled(boxes['10'], [...listed(sales, (row) => row.gst), ...(basis === 'payments' ? [] : manual('2200')), ...adjusted('output', (row) => row.amount)]);
  const ledgerInput = () => reconciled(boxes['14'], [...listed(bought, (row) => row.gst), ...customs, ...(basis === 'invoice' ? manual('2150') : []), ...adjusted('input', (row) => row.amount)]);

  return {
    '5': box5.five, '6': box5.six, '7': box5.seven,
    '8': supporting(boxes['8'], '7', box5.seven),
    '9': reconciled(boxes['9'], [...adjusted('output', adjustmentBoxAmount), ...corrections('output')]),
    '10': boxes['8'] !== undefined && boxes['9'] !== undefined ? combined('10', [['8', false], ['9', false]]) : ledgerOutput(),
    '11': eleven,
    '12': supporting(boxes['12'], '11', eleven),
    '13': reconciled(boxes['13'], [...customs, ...adjusted('input', adjustmentBoxAmount), ...corrections('input')]),
    '14': boxes['12'] !== undefined && boxes['13'] !== undefined ? combined('14', [['12', false], ['13', false]]) : ledgerInput(),
    '15': combined('15', [['10', false], ['14', true]]),
  };
}

function referencedCustoms(ix: Index, row: GstCalculationSource): string {
  const id = text(row.values, 'referenceId');
  const original = id ? ix.journalById.get(id) : undefined;
  return (original ? text(original.values, 'referenceId') : id) ?? row.id;
}
