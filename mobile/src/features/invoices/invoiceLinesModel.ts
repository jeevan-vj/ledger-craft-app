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
}

type SalesTaxCode = 'standard_15' | 'zero_rated' | 'exempt';

const NUMBER_PATTERN = /^\d+(\.\d+)?$/;
const MONEY_PATTERN = /^\d+(\.\d{1,2})?$/;

function cleanNumber(value: string): string {
  return value.trim().replace(/,/g, '');
}

function validQuantity(value: string): boolean {
  const text = cleanNumber(value);
  return NUMBER_PATTERN.test(text) && Number(text) > 0;
}

function validRate(value: string): boolean {
  return MONEY_PATTERN.test(cleanNumber(value));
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

/** Totals from the API's computeInvoiceTotals, GST added on top, as the saved invoice is priced. */
export function previewInvoiceLines(
  lines: readonly DraftLine[],
  taxEnabled: boolean,
  taxRate: number,
): InvoiceLinesPreview {
  const rate = taxEnabled ? String(taxRate) : '0';
  const totals = computeInvoiceTotals(
    {
      items: lines.map((line) => ({
        description: line.description.trim(),
        quantity: validQuantity(line.quantity) ? cleanNumber(line.quantity) : '0',
        rate: validRate(line.rate) ? cleanNumber(line.rate) : '0',
      })),
      taxInclusive: false,
      taxRate: rate,
    },
    rate,
  );
  return {
    subtotal: Number(totals.subtotal),
    taxAmount: Number(totals.taxAmount),
    total: Number(totals.total),
    lineTotals: totals.lines.map((line) => Number(line.total)),
  };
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
  const taxes = input.taxEnabled ? [{ id: 'default', name: 'Tax', rate: input.taxRate }] : [];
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
    lineItems: input.lines.map((line, index) => ({
      id: String(index + 1),
      description: line.description.trim(),
      quantity: Number(cleanNumber(line.quantity)),
      unit: line.unit || 'each',
      rate: Number(cleanNumber(line.rate)),
      total: preview.lineTotals[index] ?? 0,
      ...(taxCode ? { taxCode } : {}),
      taxes,
    })),
  };
}

function draftLineFromSaved(item: LineItem): DraftLine {
  return {
    key: item.id,
    description: item.description,
    quantity: String(item.quantity),
    rate: String(item.rate),
    unit: item.unit || 'each',
    itemId: null,
  };
}

/** Totals for the full invoice editor, from the same API helper as a new invoice. */
export function priceLineItems(items: readonly LineItem[], taxEnabled: boolean, taxRate: number): InvoiceLinesPreview {
  return previewInvoiceLines(items.map(draftLineFromSaved), taxEnabled, taxRate);
}

/** Lines ready to save: rounded totals, and the GST rate and code on every line. */
export function taxCodedLineItems(
  items: readonly LineItem[],
  tax: { taxEnabled: boolean; taxRate: number; zeroRatedChoice: 'zero_rated' | 'exempt' | null },
): LineItem[] {
  const { lineTotals } = priceLineItems(items, tax.taxEnabled, tax.taxRate);
  const taxCode = tax.taxEnabled
    ? (tax.taxRate === 15 ? 'standard_15' as const : undefined)
    : tax.zeroRatedChoice ?? undefined;
  const taxes = tax.taxEnabled ? [{ id: 'default', name: 'Tax', rate: tax.taxRate }] : [];
  return items.map((item, index) => {
    const { taxCode: _previousCode, ...rest } = item;
    return { ...rest, total: lineTotals[index] ?? 0, ...(taxCode ? { taxCode } : {}), taxes };
  });
}
