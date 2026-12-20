import { computeInvoiceTotals } from '../../../../api/src/modules/invoices/totals';
import type { Invoice, LineItem } from '@/types/invoice';
import type { InvoiceDates } from '@/features/invoices/firstInvoiceModel';

/** One invoice line while the user is editing it. Number fields stay text until saved. */
export interface DraftLine {
  key: string;
  description: string;
  quantity: string;
  rate: string;
  unit: string;
  /** The catalogue item it came from. Saved lines copy the item; nothing links back. */
  itemId: string | null;
}

export interface InvoiceLinesPreview {
  subtotal: number;
  taxAmount: number;
  total: number;
  lineTotals: number[];
  /** Set when the totals helper rejects the lines (for example an invalid discount). */
  error?: string;
}

type SalesTaxCode = 'standard_15' | 'zero_rated' | 'exempt';
type TotalsItem = Parameters<typeof computeInvoiceTotals>[0]['items'][number];

const NUMBER_PATTERN = /^\d+(\.\d+)?$/;
const MONEY_PATTERN = /^\d+(\.\d{1,2})?$/;
const THOUSANDS_COMMA = /^\d{1,3}(,\d{3})+$/;
const DEFAULT_TAX_ID = 'default';

/**
 * A typed quantity or price as plain decimal text. With a point, commas group thousands
 * ("1,200.50"). Without one, "1,000" groups thousands and any other comma is a decimal
 * comma ("12,50"), as a decimal keypad in a comma region types it.
 */
export function parseLineNumber(value: string): string {
  const text = value.trim().replace(/\s/g, '');
  if (text.includes('.') || THOUSANDS_COMMA.test(text)) return text.replace(/,/g, '');
  return text.replace(',', '.');
}

function validQuantity(value: string): boolean {
  const text = parseLineNumber(value);
  return NUMBER_PATTERN.test(text) && Number(text) > 0;
}

function validRate(value: string): boolean {
  return MONEY_PATTERN.test(parseLineNumber(value));
}

/** Decimal text for a stored number, without exponent notation or float noise. */
function numberText(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '0';
  return value.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 10 });
}

export function draftLineFromItem(
  item: { id: string; name: string; salePrice?: string | number | null; unit?: string | null },
  key: string,
): DraftLine {
  const price = item.salePrice == null || item.salePrice === '' ? null : Number(item.salePrice);
  return {
    key,
    description: item.name,
    quantity: '1',
    rate: price == null || !Number.isFinite(price) ? '' : price.toFixed(2),
    unit: item.unit?.trim() || 'each',
    itemId: item.id,
  };
}

export function emptyDraftLine(key: string): DraftLine {
  return { key, description: '', quantity: '1', rate: '', unit: 'each', itemId: null };
}

export function invoiceLinesError(lines: readonly DraftLine[]): string | null {
  if (lines.length === 0) return 'Add an item to charge for.';
  if (lines.some((line) => !line.description.trim())) return 'Each line needs a description.';
  if (lines.some((line) => !validQuantity(line.quantity))) return 'Enter a quantity above zero on each line.';
  if (lines.some((line) => !validRate(line.rate))) return 'Enter a price on each line.';
  if (previewInvoiceLines(lines, false, 0).subtotal <= 0) return 'The invoice total must be more than zero.';
  return null;
}

/** Quantity and price of a line as they will be saved, for display. */
export function draftLineNumbers(line: DraftLine): { quantity: number; rate: number } {
  return {
    quantity: validQuantity(line.quantity) ? Number(parseLineNumber(line.quantity)) : 0,
    rate: validRate(line.rate) ? Number(parseLineNumber(line.rate)) : 0,
  };
}

function priceItems(items: TotalsItem[], taxEnabled: boolean, taxRate: number): InvoiceLinesPreview {
  const rate = taxEnabled ? String(taxRate) : '0';
  try {
    const totals = computeInvoiceTotals({ items, taxInclusive: false, taxRate: rate }, rate);
    return {
      subtotal: Number(totals.subtotal),
      taxAmount: Number(totals.taxAmount),
      total: Number(totals.total),
      lineTotals: totals.lines.map((line) => Number(line.total)),
    };
  } catch (caught) {
    const message = caught instanceof Error && caught.message.trim() ? caught.message : 'Totals could not be worked out.';
    return { subtotal: 0, taxAmount: 0, total: 0, lineTotals: items.map(() => 0), error: message };
  }
}

/** Totals from the API's computeInvoiceTotals, GST added on top, as the saved invoice is priced. */
export function previewInvoiceLines(
  lines: readonly DraftLine[],
  taxEnabled: boolean,
  taxRate: number,
): InvoiceLinesPreview {
  return priceItems(
    lines.map((line) => {
      const numbers = draftLineNumbers(line);
      return { description: line.description.trim(), quantity: String(numbers.quantity), rate: String(numbers.rate) };
    }),
    taxEnabled,
    taxRate,
  );
}

export function buildInvoiceDraftFromLines(input: {
  invoiceNumber: string;
  customerId: string;
  lines: readonly DraftLine[];
  currency: string;
  taxEnabled: boolean;
  taxRate: number;
  salesTaxCode?: SalesTaxCode;
  notes?: string | null;
  terms?: string | null;
  dates: InvoiceDates;
}): { invoice: Partial<Invoice>; lineItems: LineItem[] } {
  const preview = previewInvoiceLines(input.lines, input.taxEnabled, input.taxRate);
  const taxCode = input.salesTaxCode ?? (input.taxEnabled && input.taxRate === 15 ? 'standard_15' : undefined);
  // Each line carries its rate. Deriving it from the rounded invoice GST can miss 15%.
  const taxes = input.taxEnabled ? [{ id: DEFAULT_TAX_ID, name: 'Tax', rate: input.taxRate }] : [];
  return {
    invoice: {
      invoiceNumber: input.invoiceNumber,
      customerId: input.customerId,
      date: input.dates.date,
      dueDate: input.dates.dueDate,
      subtotal: preview.subtotal,
      taxAmount: preview.taxAmount,
      total: preview.total,
      notes: input.notes?.trim() || '',
      terms: input.terms?.trim() || '',
      currency: input.currency,
      templateName: 'classic',
      status: 'draft',
    },
    lineItems: input.lines.map((line, index) => {
      const numbers = draftLineNumbers(line);
      return {
        id: String(index + 1),
        description: line.description.trim(),
        quantity: numbers.quantity,
        unit: line.unit || 'each',
        rate: numbers.rate,
        total: preview.lineTotals[index] ?? 0,
        ...(taxCode ? { taxCode } : {}),
        taxes,
      };
    }),
  };
}

interface EditorTax {
  taxEnabled: boolean;
  taxRate: number;
  zeroRatedChoice: 'zero_rated' | 'exempt' | null;
}

/** A tax the user typed on this line, or the one it was saved with. Empty means the invoice rate. */
function ownTaxes(item: LineItem): LineItem['taxes'] | null {
  return item.taxes && item.taxes.length > 0 ? item.taxes : null;
}

function editorLineTaxes(item: LineItem, tax: EditorTax): NonNullable<LineItem['taxes']> {
  if (!tax.taxEnabled) return [];
  return ownTaxes(item) ?? [{ id: DEFAULT_TAX_ID, name: 'Tax', rate: tax.taxRate }];
}

function editorTotalsItem(item: LineItem, taxes: NonNullable<LineItem['taxes']>): TotalsItem {
  return {
    description: item.description.trim(),
    quantity: numberText(item.quantity),
    rate: numberText(item.rate),
    discountType: item.discountType,
    discountValue: item.discountValue == null ? null : numberText(item.discountValue),
    taxes: taxes.map((assignment) => ({ ...assignment, rate: numberText(assignment.rate) })),
  };
}

/** Totals for the full invoice editor, from the same API helper as a new invoice. */
export function priceLineItems(items: readonly LineItem[], taxEnabled: boolean, taxRate: number): InvoiceLinesPreview {
  const tax = { taxEnabled, taxRate, zeroRatedChoice: null };
  return priceItems(items.map((item) => editorTotalsItem(item, editorLineTaxes(item, tax))), taxEnabled, taxRate);
}

/**
 * Lines ready to save: blank lines dropped, rounded totals, and the GST rate and code on
 * every line. A line keeps its own tax; the rest take the invoice rate.
 */
export function taxCodedLineItems(items: readonly LineItem[], tax: EditorTax): LineItem[] {
  const filled = items.filter((item) => item.description.trim());
  const { lineTotals } = priceLineItems(filled, tax.taxEnabled, tax.taxRate);
  return filled.map((item, index) => {
    const { taxCode: savedCode, ...rest } = item;
    const taxes = editorLineTaxes(item, tax);
    const rateSum = taxes.reduce((sum, assignment) => sum + Number(assignment.rate), 0);
    let taxCode: SalesTaxCode | undefined;
    if (!tax.taxEnabled) taxCode = tax.zeroRatedChoice ?? undefined;
    else if (rateSum === 15) taxCode = 'standard_15';
    else if (rateSum === 0 && (savedCode === 'zero_rated' || savedCode === 'exempt')) taxCode = savedCode;
    return { ...rest, total: lineTotals[index] ?? 0, ...(taxCode ? { taxCode } : {}), taxes };
  });
}
