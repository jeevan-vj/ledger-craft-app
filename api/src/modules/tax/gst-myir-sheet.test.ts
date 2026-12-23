import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { gstMyIrSheetCsv, gstMyIrSheetSchema, gstMyIrSheetSummary, type GstAdjustment, type GstMyIrBoxNumber, type GstMyIrSheet, type GstPeriodCorrection, type GstPreparationResponse, type TaxReturnDto } from '@ledgercraft/contracts';
import { createApp } from '../../app';
import { createDb } from '../../db/local';
import { invoices } from '../../db/schema/invoices';
import { taxReturns } from '../../db/schema/tax';
import { getDatabaseUrl } from '../../env';
import { withTestDb } from '../../test/harness';
import { createAuth } from '../auth/auth';
import { moneyToCents } from '../invoices/money';

const origin = { Origin: 'http://localhost:8080', 'Content-Type': 'application/json' };
type Basis = 'invoice' | 'payments' | 'hybrid';
type Id = { id: string };

async function books(basis: Basis, name = 'Harbour Cafe') {
  const { db, sql } = createDb(getDatabaseUrl());
  const app = createApp({ auth: createAuth(db), db, checkDatabase: async () => true });
  const signup = await app.request('/api/auth/sign-up/email', { method: 'POST', headers: origin, body: JSON.stringify({ name: 'GST sheet owner', email: `${crypto.randomUUID()}@example.test`, password: 'Local-GST-sheet-2026!' }) });
  const headers = { ...origin, Cookie: signup.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ') };
  const request = async <T = Record<string, unknown>>(path: string, method = 'GET', body?: unknown, expected = 200) => {
    const response = await app.request(path, { method, headers: { ...headers, ...(method === 'POST' ? { 'Idempotency-Key': crypto.randomUUID() } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const value = response.status === 204 ? null : await response.json();
    expect(response.status, `${method} ${path} ${JSON.stringify(value)}`).toBe(expected);
    return value as T;
  };
  await request('/api/business-profile', 'PUT', { name: 'Kauri GST Limited', email: 'owner@example.test', country: 'NZ', defaultTaxRate: '15' });
  await request('/api/tax/gst-settings', 'PUT', { gstRegistrationStatus: 'registered', taxId: '49091850', gstRegisteredFrom: '2026-04-01', gstAccountingBasis: basis, gstFilingFrequency: 'two_monthly', gstPeriodAnchor: 10 });
  const customer = await request<Id>('/api/customers', 'POST', { name, email: 'buyer@example.test' }, 201);
  const vendor = await request<Id>('/api/vendors', 'POST', { name: 'Stock Supplies' }, 201);
  const account = await request<Id>('/api/accounts', 'POST', { name: 'Purchases', type: 'expense', accountClass: 'expense', accountNumber: '5300' }, 201);
  const bank = await request<Id>('/api/bank-accounts', 'POST', { accountName: 'Operating', accountNumber: '12-3456-000001-00', bankName: 'Test', accountType: 'checking', currency: 'NZD' }, 201);
  const sale = async (date: string, items: Array<{ rate: string; taxCode?: string }>, taxRate = '15', dueDate = '2026-10-31') => {
    const invoice = await request<Id & { invoiceNumber: string }>('/api/invoices', 'POST', { customerId: customer.id, currency: 'NZD', date, dueDate, taxInclusive: taxRate !== '0', taxRate, items: items.map((item) => ({ description: 'Supply', quantity: '1', ...item })) }, 201);
    await request(`/api/invoices/${invoice.id}`, 'PATCH', { status: 'sent' });
    return invoice;
  };
  const bill = async (date: string, lines: Array<{ unitPrice: string; taxRate: string }>) => {
    const row = await request<Id>('/api/bills', 'POST', { vendorId: vendor.id, issueDate: date, dueDate: '2026-10-31', currency: 'NZD', taxInclusive: true, lines: lines.map((line) => ({ description: 'Stock', quantity: '1', accountId: account.id, ...line })) }, 201);
    await request(`/api/bills/${row.id}/receive`, 'POST', {});
    return row;
  };
  const receive = (invoiceId: string, amount: string, paymentDate: string) => request<Id>('/api/payments', 'POST', { invoiceId, amount, paymentDate, paymentMethod: 'bank_transfer', referenceNumber: `BANK-${paymentDate}` }, 201);
  const payBill = (billId: string, amount: string, paymentDate: string) => request(`/api/bills/${billId}/payments`, 'POST', { bankAccountId: bank.id, amount, paymentDate }, 201);
  const save = async (adjustments?: GstAdjustment[], from = '2026-09-01', to = '2026-10-31') => {
    const prepared = adjustments
      ? await request<GstPreparationResponse>('/api/tax/gst-preparation', 'POST', { from, to, reviewConfirmed: true, adjustments })
      : await request<GstPreparationResponse>(`/api/tax/gst-preparation?from=${from}&to=${to}`);
    return request<TaxReturnDto>('/api/tax-returns', 'POST', {
      periodStart: from, periodEnd: to, returnType: 'GST', totalSales: prepared.totalSales, totalPurchases: prepared.totalPurchases, gstOnSales: prepared.gstOnSales, gstOnPurchases: prepared.gstOnPurchases, netGst: prepared.netGstPosition,
      returnData: { preparation: { basis: prepared.basis, baseCurrency: 'NZD', calculationFingerprint: prepared.calculation!.fingerprint }, ...(prepared.review ? { gstReview: prepared.review } : {}) },
    }, 201);
  };
  const sheet = async (id: string) => gstMyIrSheetSchema.parse(await request(`/api/tax-returns/${id}/myir-sheet`));
  return { db, sql, app, headers, request, sale, bill, receive, payBill, save, sheet, customer };
}
type Books = Awaited<ReturnType<typeof books>>;

const box = (sheet: GstMyIrSheet, number: GstMyIrBoxNumber) => sheet.boxes.find((row) => row.box === number)!;
function sources(sheet: GstMyIrSheet, number: GstMyIrBoxNumber) {
  const { drilldown } = box(sheet, number);
  if (drilldown.status === 'unavailable') throw new Error(`Box ${number}: ${drilldown.reason}`);
  return drilldown.sources;
}

/** Every box has a source list, and each list equals the saved amount in whole cents. */
function expectExact(sheet: GstMyIrSheet, saved: TaxReturnDto) {
  const snapshot = saved.returnData!.gstCalculation!;
  expect(sheet.boxes.map((row) => row.box)).toEqual(['5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15']);
  for (const row of sheet.boxes) {
    expect(row.amount, `Box ${row.box}`).toBe(snapshot.myIrBoxes[row.box]);
    const cents = sources(sheet, row.box).reduce((sum, source) => sum + moneyToCents(source.amount), 0n);
    const expected = row.box === '8' ? box(sheet, '7').amount : row.box === '12' ? box(sheet, '11').amount : row.amount;
    expect(cents, `Box ${row.box}`).toBe(moneyToCents(expected!));
    expect(row.drilldown.status).toBe(row.box === '8' || row.box === '12' ? 'supporting' : 'available');
  }
}

/** Odd cents, part payments, a credit note, a claim from before the period, zero-rated and exempt sales, private use and Customs GST. */
async function trade(f: Books) {
  const earlier = await f.sale('2026-08-20', [{ rate: '100.01' }, { rate: '37.77' }]);
  const standard = await f.sale('2026-09-04', [{ rate: '100.01' }, { rate: '37.77' }]);
  const second = await f.sale('2026-10-04', [{ rate: '333.33' }]);
  const exported = await f.sale('2026-09-20', [{ rate: '2000.05', taxCode: 'zero_rated' }], '0');
  const exempt = await f.sale('2026-10-02', [{ rate: '1000.10', taxCode: 'exempt' }], '0');
  await f.receive(second.id, '99.99', '2026-10-05');
  const credit = await f.request<Id>('/api/credit-notes', 'POST', { invoiceId: second.id, issueDate: '2026-10-10', reason: 'Agreed service credit', taxInclusive: true, taxRate: '15', items: [{ description: 'Credit', quantity: '1', rate: '33.34' }] }, 201);
  const stock = await f.bill('2026-09-18', [{ unitPrice: '2300.01', taxRate: '15' }]);
  const expense = await f.request<Id>('/api/expenses', 'POST', { description: 'Partly private cost', vendorName: 'Phone Co', amount: '460.00', taxAmount: '60.00', gstTreatment: 'standard', privateUsePercentage: 25, currency: 'NZD', status: 'approved', expenseDate: '2026-09-22' }, 201);
  await f.request('/api/expenses', 'POST', { description: 'GST-free bank fee', amount: '20.00', taxAmount: '0.00', gstTreatment: 'exempt', currency: 'NZD', status: 'approved', expenseDate: '2026-10-03' }, 201);
  const customs = await f.request<Id>('/api/tax/customs-gst', 'POST', { invoiceDate: '2026-10-20', paymentDate: '2026-10-28', amount: '150.00', reference: 'CUS-150', description: 'Imported stock' }, 201);
  await f.receive(earlier.id, '50.00', '2026-08-28');
  await f.receive(earlier.id, '33.33', '2026-09-10');
  await f.receive(earlier.id, '54.45', '2026-10-11');
  await f.receive(second.id, '100.00', '2026-10-15');
  await f.receive(exported.id, '2000.05', '2026-10-04');
  await f.receive(exempt.id, '1000.10', '2026-10-18');
  await f.payBill(stock.id, '700.01', '2026-09-30');
  await f.payBill(stock.id, '1000.00', '2026-10-12');
  return { standard, second, exported, exempt, credit, stock, expense, customs };
}

describe('GET /api/tax-returns/:id/myir-sheet', () => {
  it.each(['invoice', 'payments', 'hybrid'] as const)('lists %s-basis sources that add up to every box to the cent', async (basis) => withTestDb(async () => {
    const f = await books(basis);
    try {
      const made = await trade(f);
      const saved = await f.save([
        { kind: 'output', type: 'private_use_output', amount: '10.00', reason: 'Private use of a business asset', sourceReference: 'PU-1' },
        { kind: 'output', type: 'change_of_use_output', amount: '15.03', grossAdjustment: '115.01', reason: 'Change of use on a vehicle', sourceReference: 'CU-1' },
        { kind: 'input', type: 'entertainment', amount: '-4.50', reason: 'Half of client entertainment', sourceReference: 'ENT-1' },
      ]);
      const sheet = await f.sheet(saved.id);
      expect(sheet).toMatchObject({ basis, returnStatus: 'draft', filed: false, snapshotVersion: 'gst-ledger-v3', drilldownUnavailable: false });
      expectExact(sheet, saved);
      expect(box(sheet, '8').drilldown).toMatchObject({ status: 'supporting', supportsBox: '7' });
      expect(box(sheet, '12').drilldown).toMatchObject({ status: 'supporting', supportsBox: '11' });

      // The export is zero-rated, the exempt sale is in no sales box.
      const paid = basis === 'payments';
      expect(sources(sheet, '6')).toEqual([expect.objectContaining({ type: paid ? 'payment' : 'invoice', amount: '2000.05', counterparty: 'Harbour Cafe', reference: expect.stringContaining(made.exported.invoiceNumber) })]);
      expect(sources(sheet, '5').some((row) => row.reference?.includes(made.exempt.invoiceNumber))).toBe(false);
      if (!paid) {
        expect(sources(sheet, '5').find((row) => row.id === made.standard.id)).toMatchObject({ type: 'invoice', amount: '137.78', date: '2026-09-04', link: { type: 'invoice', id: made.standard.id } });
        expect(sources(sheet, '5').find((row) => row.id === made.credit.id)).toMatchObject({ type: 'credit_note', amount: '-33.34', link: { type: 'invoice', id: made.second.id } });
      } else {
        expect(sources(sheet, '5').filter((row) => row.type === 'payment' && row.link?.type === 'payment')).toHaveLength(5);
        expect(sources(sheet, '5').some((row) => row.date === '2026-08-28')).toBe(false);
      }
      expect(sources(sheet, '11').filter((row) => row.type === (basis === 'invoice' ? 'bill' : 'bill_payment')).map((row) => row.amount)).toEqual(basis === 'invoice' ? ['2300.01'] : ['700.01', '1000.00']);
      expect(sources(sheet, '11').find((row) => row.type === 'expense')).toMatchObject({ id: made.expense.id, amount: '345.00', reference: 'Partly private cost', counterparty: 'Phone Co', link: { type: 'expense', id: made.expense.id } });
      expect(sources(sheet, '9').map((row) => [row.type, row.reference, row.amount])).toEqual([['adjustment', 'PU-1', '10.00'], ['adjustment', 'CU-1', '0.03']]);
      expect(sources(sheet, '13')).toEqual([
        expect.objectContaining({ type: 'customs_gst', id: made.customs.id, reference: 'CUS-150', amount: '150.00' }),
        expect.objectContaining({ type: 'adjustment', reference: 'ENT-1', amount: '-4.50' }),
      ]);
      expect(sources(sheet, '15').map((row) => row.reference)).toEqual(['Box 10', 'Box 14']);
    } finally { await f.sql.end(); }
  }));

  it.each(['invoice', 'payments'] as const)('keeps %s-basis reversals, refunds and a mixed bill exact', async (basis) => withTestDb(async () => {
    const f = await books(basis);
    try {
      const invoice = await f.sale('2026-09-04', [{ rate: '100.01' }]);
      const reversed = await f.receive(invoice.id, '60.00', '2026-09-06');
      await f.request(`/api/payments/${reversed.id}/reverse`, 'POST', { reason: 'Bank reversed the receipt', reversalDate: '2026-10-06' });
      await f.receive(invoice.id, '100.01', '2026-10-07');
      const bill = await f.bill('2026-09-18', [{ unitPrice: '115.00', taxRate: '15' }, { unitPrice: '50.00', taxRate: '0' }]);
      await f.payBill(bill.id, '165.00', '2026-10-08');
      const saved = await f.save();
      expect(saved.returnData!.gstCalculation!.myIrBoxes['11']).toBe('115.00');
      const sheet = await f.sheet(saved.id);
      expectExact(sheet, saved);
      expect(sources(sheet, '11')).toHaveLength(1);
      if (basis === 'payments') expect(sources(sheet, '5').map((row) => [row.reversal, row.amount])).toEqual([[false, '60.00'], [true, '-60.00'], [false, '100.01']]);
    } finally { await f.sql.end(); }
  }));

  it('refuses to guess when two mixed bills share an unclaimable amount', async () => withTestDb(async () => {
    const f = await books('invoice');
    try {
      await f.bill('2026-09-18', [{ unitPrice: '115.00', taxRate: '15' }, { unitPrice: '50.00', taxRate: '0' }]);
      await f.bill('2026-09-19', [{ unitPrice: '230.00', taxRate: '15' }, { unitPrice: '20.00', taxRate: '0' }]);
      const sheet = await f.sheet((await f.save()).id);
      expect(box(sheet, '11')).toMatchObject({ status: 'ready', amount: '345.00', drilldown: { status: 'unavailable', reason: expect.stringContaining('to the cent') } });
      expect(box(sheet, '12').drilldown.status).toBe('unavailable');
      expect(box(sheet, '14').drilldown.status).toBe('available');
    } finally { await f.sql.end(); }
  }));

  it('refuses to choose between equal zero-rated and exempt invoices', async () => withTestDb(async () => {
    const f = await books('invoice');
    try {
      await f.sale('2026-09-20', [{ rate: '500', taxCode: 'zero_rated' }], '0');
      await f.sale('2026-09-21', [{ rate: '500', taxCode: 'exempt' }], '0');
      const sheet = await f.sheet((await f.save()).id);
      expect(box(sheet, '6')).toMatchObject({ amount: '500.00', drilldown: { status: 'unavailable' } });
      expect(box(sheet, '5').drilldown.status).toBe('unavailable');
    } finally { await f.sql.end(); }
  }));

  it('shows omitted sales boxes as needing confirmation, never as zero', async () => withTestDb(async () => {
    const f = await books('invoice');
    try {
      await f.sale('2026-09-04', [{ rate: '115.00' }]);
      const saved = await f.save();
      const { returnData } = saved; const calculation = returnData!.gstCalculation!;
      const { '5': _5, '6': _6, '7': _7, '8': _8, '9': _9, ...rest } = calculation.myIrBoxes;
      await f.db.update(taxReturns).set({ returnData: { ...returnData, gstCalculation: { ...calculation, myIrBoxes: rest, mappingStatus: 'requires_confirmation' } } }).where(eq(taxReturns.id, saved.id));
      const sheet = await f.sheet(saved.id);
      for (const number of ['5', '6', '7', '8', '9'] as const) expect(box(sheet, number)).toMatchObject({ status: 'needs_confirmation', amount: null, drilldown: { status: 'unavailable' } });
      expect(box(sheet, '10')).toMatchObject({ status: 'ready', amount: '15.00' });
      expect(sources(sheet, '10')).toEqual([expect.objectContaining({ type: 'invoice', amount: '15.00' })]);
    } finally { await f.sql.end(); }
  }));

  it('renders a v2 snapshot with its saved boxes and says the source detail is unavailable', async () => withTestDb(async () => {
    const f = await books('invoice');
    try {
      await f.sale('2026-09-04', [{ rate: '115.00' }]);
      const saved = await f.save(); const { returnData } = saved;
      const { customsGst: _customs, rounding: _rounding, roundingReviewRequired: _review, ...v2 } = returnData!.gstCalculation as Record<string, unknown>;
      await f.db.update(taxReturns).set({ returnData: { ...returnData, gstCalculation: { ...v2, version: 'gst-ledger-v2' } } }).where(eq(taxReturns.id, saved.id));
      const sheet = await f.sheet(saved.id);
      expect(sheet).toMatchObject({ snapshotVersion: 'gst-ledger-v2', drilldownUnavailable: true, rounding: null });
      expect(box(sheet, '5')).toMatchObject({ status: 'ready', amount: '115.00' });
      expect(sheet.boxes.every((row) => row.drilldown.status === 'unavailable')).toBe(true);
    } finally { await f.sql.end(); }
  }));

  it('puts prior-period corrections under Box 9 with a link to the corrected source', async () => withTestDb(async () => {
    const f = await books('invoice');
    try {
      const july = await f.sale('2026-07-15', [{ rate: '115.00' }]);
      const filed = await f.save(undefined, '2026-07-01', '2026-08-31');
      await f.request(`/api/tax-returns/${filed.id}/file`, 'POST', { irdReference: 'MYIR-JUL-AUG' });
      const correction = await f.request<GstPeriodCorrection>('/api/tax/gst-corrections', 'POST', { originalPeriodStart: '2026-07-01', originalPeriodEnd: '2026-08-31', sourceType: 'invoice', sourceId: july.id, action: 'changed', kind: 'output', amount: '40.00', reason: 'Output GST was understated in July' }, 201);
      const saved = await f.save(); const sheet = await f.sheet(saved.id);
      expectExact(sheet, saved);
      expect(sheet.priorPeriodCorrections).toEqual([expect.objectContaining({ id: correction.id, amount: '40.00' })]);
      expect(sources(sheet, '9')).toEqual([expect.objectContaining({ type: 'prior_period_correction', id: correction.id, amount: '40.00', reference: july.invoiceNumber, link: { type: 'invoice', id: july.id } })]);
    } finally { await f.sql.end(); }
  }));

  it('keeps a filed sheet and its CSV on the filed snapshot after the source documents change', async () => withTestDb(async () => {
    const f = await books('invoice');
    try {
      const invoice = await f.sale('2026-09-04', [{ rate: '115.00' }]);
      const draft = await f.save();
      const filed = await f.request<TaxReturnDto>(`/api/tax-returns/${draft.id}/file`, 'POST', { irdReference: 'MYIR-SEP-OCT' });
      const before = await f.sheet(filed.id); const csv = gstMyIrSheetCsv(gstMyIrSheetSummary(filed)!);
      expect(before).toMatchObject({ filed: true, returnStatus: 'submitted', irdReference: 'MYIR-SEP-OCT' });
      // Bypass the period lock: change the books underneath the filed return (posted journals are immutable, so the invoice and a new sale change).
      await f.db.update(invoices).set({ total: '999.00', baseTotal: '999.00', taxAmount: '0.00', baseTaxAmount: '0.00', date: '2026-12-01' }).where(eq(invoices.id, invoice.id));
      await f.sale('2026-11-04', [{ rate: '230.00' }], '15', '2026-11-30');
      const after = await f.sheet(filed.id);
      expect(after).toEqual(before);
      expectExact(after, filed);
      expect(gstMyIrSheetCsv(gstMyIrSheetSummary(await f.request<TaxReturnDto>(`/api/tax-returns/${filed.id}`))!)).toBe(csv);
    } finally { await f.sql.end(); }
  }));

  it('hides returns, document numbers and counterparties of other organisations', async () => withTestDb(async () => {
    const a = await books('invoice', 'Customer of A'); const b = await books('invoice', 'Secret customer of B');
    try {
      const mine = await a.sale('2026-09-04', [{ rate: '115.00' }]); const theirs = await b.sale('2026-09-04', [{ rate: '115.00' }]);
      const saved = await a.save();
      expect((await b.app.request(`/api/tax-returns/${saved.id}/myir-sheet`, { headers: b.headers })).status).toBe(404);
      expect((await a.app.request(`/api/tax-returns/${saved.id}/myir-sheet`)).status).toBe(401);
      expect(sources(await a.sheet(saved.id), '5')).toEqual([expect.objectContaining({ counterparty: 'Customer of A' })]);

      // Even a snapshot in A that names B's invoice must not reveal it.
      await a.db.update(taxReturns).set({ returnData: JSON.parse(JSON.stringify(saved.returnData).replaceAll(mine.id, theirs.id)) }).where(eq(taxReturns.id, saved.id));
      const foreign = await a.sheet(saved.id);
      expect(sources(foreign, '5')).toEqual([expect.objectContaining({ id: theirs.id, reference: null, counterparty: null, link: null, amount: '115.00' })]);
      expect(JSON.stringify(foreign)).not.toContain('Secret customer of B');

      // Nor may A's own invoice reveal a customer row held by B.
      await a.db.update(taxReturns).set({ returnData: saved.returnData }).where(eq(taxReturns.id, saved.id));
      await a.sql.exec('PRAGMA foreign_keys = OFF');
      await a.db.update(invoices).set({ customerId: b.customer.id }).where(eq(invoices.id, mine.id));
      expect(sources(await a.sheet(saved.id), '5')).toEqual([expect.objectContaining({ id: mine.id, counterparty: null })]);
    } finally { await a.sql.end(); await b.sql.end(); }
  }));
});
