import { z } from 'zod';
import type { GstCalculationSnapshot } from './gst-calculation';
import { gstPriorPeriodCorrectionDisclosureSchema } from './gst-corrections';
import { gstAdjustmentTypeSchema, gstBasisSchema, type GstPreparationResponse } from './gst-preparation';
import { gstDateSchema } from './gst-settings';
import { reportCsvCell } from './report-export';

/** GST101A boxes in the order myIR asks for them. */
export const GST_MYIR_BOXES = [
  ['5', 'Total sales and income, including GST and zero-rated supplies'],
  ['6', 'Zero-rated supplies included in Box 5'],
  ['7', 'Box 5 minus Box 6'],
  ['8', 'Box 7 × 3 ÷ 23'],
  ['9', 'Adjustments from your calculation sheet'],
  ['10', 'Total GST collected on sales and income'],
  ['11', 'Purchases and expenses, including GST, that meet tax invoicing requirements (excludes imported goods and exempt purchases)'],
  ['12', 'Box 11 × 3 ÷ 23'],
  ['13', 'Credit adjustments from your calculation sheet'],
  ['14', 'Total GST credit for purchases and expenses'],
  ['15', 'Difference between Box 10 and Box 14'],
] as const;
export type GstMyIrBoxNumber = (typeof GST_MYIR_BOXES)[number][0];
export const GST_MYIR_NEEDS_CONFIRMATION = 'Needs confirmation';

export const gstAdjustmentTypeLabels: Record<z.infer<typeof gstAdjustmentTypeSchema>, string> = {
  private_use_output: 'Private use', bad_debt_recovered: 'Bad debt recovered', change_of_use_output: 'Change of use',
  bad_debt_written_off: 'Bad debt written off', customs_gst: 'Customs GST', change_of_use_input: 'Change of use', entertainment: 'Entertainment',
  prior_period_correction: 'Prior-period correction', other: 'Other',
};

export const gstMyIrSourceTypes = [
  'invoice', 'bill', 'expense', 'credit_note', 'payment', 'bill_payment', 'credit_note_refund',
  'customs_gst', 'adjustment', 'prior_period_correction', 'journal', 'box',
] as const;
export type GstMyIrSourceType = (typeof gstMyIrSourceTypes)[number];
export const gstMyIrSourceTypeLabels: Record<GstMyIrSourceType, string> = {
  invoice: 'Invoice', bill: 'Bill', expense: 'Expense', credit_note: 'Credit note', payment: 'Payment received', bill_payment: 'Bill payment',
  credit_note_refund: 'Credit note refund', customs_gst: 'Customs GST', adjustment: 'Adjustment', prior_period_correction: 'Prior-period correction',
  journal: 'Journal', box: 'Box total',
};

const money = z.string().regex(/^-?\d+\.\d{2}$/);
const boxNumber = z.enum(GST_MYIR_BOXES.map(([box]) => box) as [GstMyIrBoxNumber, ...GstMyIrBoxNumber[]]);

export const gstMyIrSourceLinkSchema = z.object({
  type: z.enum(['invoice', 'bill', 'expense', 'payment', 'journal']),
  id: z.string().uuid(),
  /** The invoice a payment belongs to, for clients without a payment screen. */
  invoiceId: z.string().uuid().optional(),
}).strict();

export const gstMyIrSourceSchema = z.object({
  type: z.enum(gstMyIrSourceTypes),
  id: z.string().min(1),
  /** True for a cancellation, void or reversal of the source. */
  reversal: z.boolean(),
  reference: z.string().nullable(),
  counterparty: z.string().nullable(),
  description: z.string().nullable(),
  date: gstDateSchema.nullable(),
  amount: money,
  link: gstMyIrSourceLinkSchema.nullable(),
}).strict();

/**
 * available: the sources add up to the box amount exactly.
 * supporting: Box 8 and Box 12 are 3/23 of another box, so that box's sources are listed instead.
 * unavailable: no source list that agrees to the cent can be shown. `reason` says why.
 */
export const gstMyIrDrilldownSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('available'), total: money, note: z.string().nullable(), sources: z.array(gstMyIrSourceSchema) }).strict(),
  z.object({ status: z.literal('supporting'), supportsBox: boxNumber, total: money, note: z.string().nullable(), sources: z.array(gstMyIrSourceSchema) }).strict(),
  z.object({ status: z.literal('unavailable'), reason: z.string().min(1) }).strict(),
]);

export const gstMyIrBoxSchema = z.object({
  box: boxNumber,
  label: z.string().min(1),
  status: z.enum(['ready', 'needs_confirmation']),
  amount: money.nullable(),
}).strict().refine((row) => (row.status === 'ready') === (row.amount !== null), 'A box without an amount needs confirmation');

export const gstMyIrAdjustmentSchema = z.object({
  box: z.enum(['9', '13']),
  type: gstAdjustmentTypeSchema,
  amount: money,
  grossAdjustment: money.nullable(),
  reason: z.string().min(1),
  sourceReference: z.string().min(1),
  note: z.string().nullable(),
}).strict();

const summaryFields = {
  taxReturnId: z.string().min(1),
  periodStart: z.string().min(1),
  periodEnd: z.string().min(1),
  basis: gstBasisSchema.nullable(),
  returnStatus: z.enum(['draft', 'submitted', 'approved', 'rejected']),
  filed: z.boolean(),
  superseded: z.boolean(),
  irdReference: z.string().nullable(),
  snapshotVersion: z.enum(['gst-ledger-v2', 'gst-ledger-v3']),
  /** Ledger GST minus the 3/23 form figure. Not part of any box. Null before v3. */
  rounding: z.object({ output: money, input: money, reviewRequired: z.boolean() }).strict().nullable(),
  adjustments: z.array(gstMyIrAdjustmentSchema),
  priorPeriodCorrections: z.array(gstPriorPeriodCorrectionDisclosureSchema),
};
export const gstMyIrSheetSummarySchema = z.object({ ...summaryFields, boxes: z.array(gstMyIrBoxSchema).length(11) }).strict();
export const gstMyIrSheetSchema = z.object({
  ...summaryFields,
  boxes: z.array(z.object({
    box: boxNumber, label: z.string().min(1), status: z.enum(['ready', 'needs_confirmation']), amount: money.nullable(), drilldown: gstMyIrDrilldownSchema,
  }).strict()).length(11),
  drilldownUnavailable: z.boolean(),
}).strict();

export type GstMyIrBox = z.infer<typeof gstMyIrBoxSchema>;
export type GstMyIrSource = z.infer<typeof gstMyIrSourceSchema>;
export type GstMyIrSourceLink = z.infer<typeof gstMyIrSourceLinkSchema>;
export type GstMyIrDrilldown = z.infer<typeof gstMyIrDrilldownSchema>;
export type GstMyIrAdjustment = z.infer<typeof gstMyIrAdjustmentSchema>;
export type GstMyIrSheetSummary = z.infer<typeof gstMyIrSheetSummarySchema>;
export type GstMyIrSheet = z.infer<typeof gstMyIrSheetSchema>;

/** The parts of a saved return the sheet reads. Current books are never an input. */
export type GstMyIrSavedReturn = {
  id: string;
  periodStart: string;
  periodEnd: string;
  status: GstMyIrSheetSummary['returnStatus'];
  irdReference?: string | null;
  supersededAt?: string | null;
  returnData?: {
    preparation?: { basis: GstPreparationResponse['basis'] };
    gstCalculation?: GstCalculationSnapshot;
    gstReview?: GstPreparationResponse['review'];
  } | null;
};

/** Formats the saved snapshot as the myIR sheet. Nothing is calculated here. Null when no snapshot was saved. */
export function gstMyIrSheetSummary(saved: GstMyIrSavedReturn): GstMyIrSheetSummary | null {
  const calculation = saved.returnData?.gstCalculation;
  if (!calculation) return null;
  const v3 = calculation.version === 'gst-ledger-v3' ? calculation : undefined;
  return {
    taxReturnId: saved.id, periodStart: saved.periodStart, periodEnd: saved.periodEnd,
    basis: calculation.period?.basis ?? saved.returnData?.preparation?.basis ?? null,
    returnStatus: saved.status, filed: saved.status === 'submitted' || saved.status === 'approved', superseded: Boolean(saved.supersededAt),
    irdReference: saved.irdReference ?? null, snapshotVersion: calculation.version,
    boxes: GST_MYIR_BOXES.map(([box, label]) => {
      const amount = calculation.myIrBoxes?.[box] ?? null;
      return { box, label, status: amount === null ? 'needs_confirmation' : 'ready', amount };
    }),
    rounding: v3?.rounding ? { ...v3.rounding, reviewRequired: Boolean(v3.roundingReviewRequired) } : null,
    adjustments: (saved.returnData?.gstReview?.adjustments ?? []).map((row) => ({
      box: row.kind === 'output' ? '9' : '13', type: row.type ?? 'other', amount: row.amount, grossAdjustment: row.grossAdjustment ?? null,
      reason: row.reason, sourceReference: row.sourceReference, note: row.note ?? null,
    })),
    priorPeriodCorrections: v3?.priorPeriodCorrections ?? [],
  };
}

/** Plain decimal for the clipboard: no currency symbol, no thousands separator. */
export function gstMyIrPlainAmount(amount: string): string {
  if (!/^-?\d+\.\d{2}$/.test(amount)) throw new Error('This box has no exact amount to copy.');
  return /^-0+\.00$/.test(amount) ? '0.00' : amount;
}

export function gstMyIrCopyAllText(sheet: Pick<GstMyIrSheetSummary, 'boxes'>): string {
  return sheet.boxes.map((row) => `Box ${row.box}: ${row.amount === null ? GST_MYIR_NEEDS_CONFIRMATION : gstMyIrPlainAmount(row.amount)}`).join('\n');
}

/** Lines printed under the boxes on every export: rounding, typed adjustments and corrections. */
export function gstMyIrDisclosureRows(sheet: GstMyIrSheetSummary): Array<{ box: '9' | '13' | null; label: string; amount: string }> {
  return [
    ...(sheet.rounding ? [
      { box: null, label: 'Rounding difference on output GST (ledger minus myIR form, not included in Box 9)', amount: sheet.rounding.output },
      { box: null, label: 'Rounding difference on input GST (ledger minus myIR form, not included in Box 13)', amount: sheet.rounding.input },
    ] : []),
    ...sheet.adjustments.map((row) => ({
      box: row.box, amount: row.amount,
      label: `${gstAdjustmentTypeLabels[row.type]} adjustment (GST): ${row.reason} [${row.sourceReference}]${row.note && row.note !== row.reason ? ` - ${row.note}` : ''}${row.grossAdjustment && !/^-?0+\.00$/.test(row.grossAdjustment) ? `; gross change ${row.grossAdjustment}, so 3/23 of it is in Box ${row.box === '9' ? '8' : '12'}` : ''}`,
    })),
    ...sheet.priorPeriodCorrections.map((row) => ({
      box: row.kind === 'output' ? '9' as const : '13' as const, amount: row.amount,
      label: `Prior-period correction for ${row.originalPeriodStart} to ${row.originalPeriodEnd}: ${row.reason}`,
    })),
  ];
}

/** Every cell goes through reportCsvCell, which neutralises spreadsheet formulas. */
export function gstMyIrSheetCsv(sheet: GstMyIrSheetSummary): string {
  const status = `${sheet.filed ? 'Recorded as filed' : sheet.returnStatus === 'draft' ? 'Draft - not filed' : 'Rejected'}${sheet.superseded ? ' (superseded)' : ''}`;
  const rows: string[][] = [
    ['Box', 'Label', 'Amount'],
    ...sheet.boxes.map((row) => [row.box, row.label, row.amount === null ? GST_MYIR_NEEDS_CONFIRMATION : gstMyIrPlainAmount(row.amount)]),
    ...gstMyIrDisclosureRows(sheet).map((row) => [row.box ? `Included in Box ${row.box}` : '', row.label, row.amount]),
    [],
    ['Period', `${sheet.periodStart} to ${sheet.periodEnd}`],
    ['Status', status],
    ...(sheet.irdReference ? [['myIR confirmation reference', sheet.irdReference]] : []),
    ['Snapshot version', sheet.snapshotVersion],
  ];
  return rows.map((row) => row.map(reportCsvCell).join(',')).join('\n');
}

export function gstMyIrSheetCsvFilename(sheet: Pick<GstMyIrSheetSummary, 'periodStart' | 'periodEnd' | 'filed'>): string {
  return `GST-myIR-${sheet.periodStart}-to-${sheet.periodEnd}-${sheet.filed ? 'filed' : 'draft'}.csv`;
}
