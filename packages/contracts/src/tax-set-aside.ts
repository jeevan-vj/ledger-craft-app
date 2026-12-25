import { z } from 'zod';
import { gstDateSchema } from './gst-settings';

/** Shown beside every set-aside figure, on every client. */
export const TAX_SET_ASIDE_LABEL = 'Estimate only — not tax advice and not a filed return';

const money = z.string().regex(/^\d{1,12}\.\d{2}$/, 'Enter an amount of zero or more with two decimal places');
const signedMoney = z.string().regex(/^-?\d+\.\d{2}$/);
const amount = z.string().regex(/^\d+\.\d{2}$/);

export const taxEntityTypeSchema = z.enum(['sole_trader', 'company']);

export const updateTaxSetAsideRequestSchema = z.object({
  /** The year the client was showing, so a page left open over a year change cannot save into the wrong year. */
  taxYear: z.number().int().min(2000).max(2100),
  entityType: taxEntityTypeSchema,
  /** Other income for the whole year, such as wages. Sole traders only. */
  otherIncome: money,
  /** Last year's residual income tax. Null means the person has not entered it. */
  lastYearResidualTax: money.nullable(),
  provisionalTaxPaid: money,
}).strict();

const setAsideGstPeriodSchema = z.object({
  periodStart: gstDateSchema, periodEnd: gstDateSchema, dueDate: gstDateSchema,
  kind: z.enum(['current', 'finished']),
  /** Net GST from the GST preparation. Negative means a refund. */
  netGst: signedMoney,
  /** What to set aside. A refund counts as zero. */
  amount,
}).strict();

const incomeTaxBandSchema = z.object({
  rate: z.string().regex(/^\d+(\.\d+)?$/), from: amount, to: amount.nullable(),
  /** Business profit taxed in this band, after other income has used the lower bands. */
  taxable: amount, tax: amount,
}).strict();

export const taxSetAsideResponseSchema = z.object({
  label: z.literal(TAX_SET_ASIDE_LABEL),
  asOf: gstDateSchema,
  taxYear: z.object({ year: z.number().int(), from: gstDateSchema, to: gstDateSchema }).strict(),
  entityType: taxEntityTypeSchema.nullable(),
  inputs: z.object({ otherIncome: amount, lastYearResidualTax: amount.nullable(), provisionalTaxPaid: amount }).strict(),
  gst: z.object({
    status: z.enum(['included', 'not_registered', 'settings_needed', 'unsupported']),
    amount: amount.nullable(), periods: z.array(setAsideGstPeriodSchema), notes: z.array(z.string()),
  }).strict(),
  incomeTax: z.object({
    status: z.enum(['estimated', 'entity_type_needed', 'rates_unavailable', 'unsupported']),
    /** Posted profit for the financial year to date. */
    profit: signedMoney.nullable(),
    bands: z.array(incomeTaxBandSchema),
    tax: amount.nullable(),
    /** Tax less provisional tax already paid, never below zero. */
    amount: amount.nullable(),
    notes: z.array(z.string()),
  }).strict(),
  provisional: z.object({
    status: z.enum(['last_year_tax_needed', 'not_expected', 'expected', 'unavailable']),
    total: amount.nullable(),
    instalments: z.array(z.object({ number: z.number().int(), dueDate: gstDateSchema.nullable(), amount }).strict()),
    notes: z.array(z.string()),
  }).strict(),
  /** Null until both the GST and income tax parts are known, so a partial figure is never shown as the total. */
  total: amount.nullable(),
}).strict();

export type TaxEntityType = z.infer<typeof taxEntityTypeSchema>;
export type UpdateTaxSetAsideRequest = z.infer<typeof updateTaxSetAsideRequestSchema>;
export type TaxSetAsideResponse = z.infer<typeof taxSetAsideResponseSchema>;

/** `8,000` or `$8000.5` becomes `8000.00` or `8000.50`. Null when it is not an amount of zero or more. */
export function normaliseSetAsideAmount(value: string): string | null {
  const match = /^(\d{1,12})(?:\.(\d{0,2}))?$/.exec(value.replace(/[$,\s]/g, ''));
  return match ? `${match[1]}.${(match[2] ?? '').padEnd(2, '0')}` : null;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** A calendar date without a time zone: `2027-01-15` becomes `15 Jan 2027`. */
export function formatSetAsideDate(value: string): string {
  const [year, month, day] = value.split('-').map(Number);
  return `${day} ${MONTHS[month - 1]} ${year}`;
}
