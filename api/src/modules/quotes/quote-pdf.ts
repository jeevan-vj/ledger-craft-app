import {
  generateInvoiceHTML,
  quoteDocumentLabels,
  type BusinessProfileDto,
  type DocumentTemplateId,
  type QuoteDto,
} from '@ledgercraft/contracts';
import type { PdfRenderer } from '../documents/pdf-renderer';
import { hashIdempotencyPayload } from '../invoices/idempotency';
import type { MailAttachment } from '../invoices/mailer';
import type { FileStorage } from '../storage/file-storage';

export type QuotePdfTools = { render: PdfRenderer; storage: FileStorage };

/** The templates are drawn for a 595px phone preview. On paper the same design uses the full A4 width. */
const A4_STYLE = `<style>
  @page { size: A4; margin: 36px 0; }
  @page :first { margin-top: 0; }
  html, body { width: 794px; min-height: 0; background: var(--inv-surface); }
  body { padding-top: 24px; padding-bottom: 0; line-height: 1.45; }
  * { box-shadow: none !important; text-shadow: none !important; }
  .invoice-container { max-width: none; border: 0; }
  .status-badge, .footer { display: none; }
  .header { padding-top: 24px; padding-bottom: 24px; margin-bottom: 20px; }
  .content { padding-top: 0; padding-bottom: 0; }
  .info-section, .info-block, .info-cards, .info-grid, .invoice-info, .invoice-section, .details-section, .details-grid, .totals-section, .notes-section, .terms-section, table {
    margin-top: 0; margin-bottom: 16px;
  }
  .notes-section, .terms-section { padding-top: 12px; padding-bottom: 12px; }
  thead { display: table-header-group; }
  tr, .total-row, .notes-section, .terms-section { break-inside: avoid; }
</style></head>`;

function amount(value: string | null | undefined): number | undefined {
  return value == null ? undefined : Number(value);
}

/** Totals are the stored server values. The customer receives this document, so it always reads as sent. */
export function quoteDocumentHtml(quote: QuoteDto, profile: BusinessProfileDto): string {
  return generateInvoiceHTML({
    invoiceNumber: quote.quoteNumber,
    customer: quote.customerDetails ?? (quote.customerName ? { name: quote.customerName, email: '' } : undefined),
    date: quote.date,
    dueDate: quote.expiryDate,
    items: quote.items.map((item) => ({
      description: item.description,
      quantity: Number(item.quantity),
      unit: item.unit,
      rate: Number(item.rate),
      total: Number(item.total),
    })),
    subtotal: Number(quote.subtotal),
    taxAmount: Number(quote.taxAmount),
    discount: amount(quote.discount),
    additionalCharges: amount(quote.additionalCharges),
    additionalChargesTotal: amount(quote.additionalChargesTotal),
    total: Number(quote.total),
    taxInclusive: quote.taxInclusive,
    status: 'sent',
    notes: quote.notes,
    terms: quote.terms,
    currency: quote.currency,
  }, profile, (quote.templateName ?? 'classic') as DocumentTemplateId, quoteDocumentLabels(quote.kind))
    .replace('</head>', A4_STYLE);
}

export function quotePdfPrefix(organisationId: string, quoteId: string): string {
  return `${organisationId}/quote-email/${quoteId}/`;
}

/**
 * The PDF for one email attempt, or undefined to send the link alone. A slow or failed render
 * never blocks the email.
 *
 * Resend rejects a retried key whose body changed, and two renders never produce the same bytes.
 * The first outcome for an attempt is therefore stored and reused, including "no PDF" (zero bytes).
 * The share token is part of the key because editing a draft replaces its link. Only the latest
 * attempt is kept for each quote.
 */
export async function quoteEmailAttachment(
  tools: QuotePdfTools,
  input: { organisationId: string; quote: QuoteDto; profile: BusinessProfileDto; shareToken: string; deliveryKey: string },
): Promise<MailAttachment | undefined> {
  const { quote } = input;
  const prefix = quotePdfPrefix(input.organisationId, quote.id);
  const key = `${prefix}${hashIdempotencyPayload({ deliveryKey: input.deliveryKey, shareToken: input.shareToken })}.pdf`;
  try {
    let bytes = (await tools.storage.get(key))?.bytes;
    if (!bytes) {
      const rendered = await tools.render(quoteDocumentHtml(quote, input.profile)).catch((error: unknown) => {
        console.warn(JSON.stringify({ msg: 'quote_pdf_unavailable', reason: error instanceof Error ? error.message : 'unknown' }));
        return new Uint8Array();
      });
      // A concurrent request for the same attempt may have finished first; both must send its bytes.
      bytes = (await tools.storage.get(key))?.bytes;
      if (!bytes) {
        bytes = rendered.byteLength <= tools.storage.maxBytes ? rendered : new Uint8Array();
        await tools.storage.purgePrefix?.(prefix);
        await tools.storage.put({ key, contentType: 'application/pdf', bytes });
      }
    }
    if (bytes.byteLength === 0) return undefined;
    const label = quote.kind === 'estimate' ? 'Estimate' : 'Quote';
    return { filename: `${label}-${quote.quoteNumber.replace(/[^A-Za-z0-9._-]+/g, '-')}.pdf`, bytes };
  } catch (error) {
    console.warn(JSON.stringify({ msg: 'quote_pdf_unavailable', reason: `storage: ${error instanceof Error ? error.message : 'unknown'}` }));
    return undefined;
  }
}
