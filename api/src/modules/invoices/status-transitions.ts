import type { InvoiceStatus } from '@ledgercraft/contracts';
import { apiError } from '../../http-error';

/**
 * Status changes a PATCH may make. Paid and partly paid come only from recorded
 * payments and credit notes; cancellation and restore have their own endpoints.
 * A posted invoice never returns to draft because its journal already exists.
 */
const PATCHABLE_TRANSITIONS: Readonly<Record<InvoiceStatus, readonly InvoiceStatus[]>> = {
  draft: ['sent'],
  sent: ['overdue'],
  overdue: ['sent'],
  paid: [],
  cancelled: [],
};

export type PatchableInvoiceStatus = 'sent' | 'overdue';

function isPatchable(from: InvoiceStatus, to: InvoiceStatus): to is PatchableInvoiceStatus {
  return PATCHABLE_TRANSITIONS[from].includes(to);
}

/** Returns the requested status when a PATCH may apply it, otherwise throws 409 with the way forward. */
export function patchableInvoiceStatus(from: InvoiceStatus, to: InvoiceStatus): PatchableInvoiceStatus {
  if (isPatchable(from, to)) return to;
  if (to === 'paid') {
    throw apiError(409, 'INVOICE_STATUS_TRANSITION', 'Paid status comes from recorded payments. Record a payment or issue a credit note instead of changing the status.');
  }
  if (from === 'cancelled') {
    throw apiError(409, 'INVOICE_STATUS_TRANSITION', 'Cancelled invoices keep their status. Restore the invoice before changing it.');
  }
  if (to === 'draft') {
    throw apiError(409, 'INVOICE_STATUS_TRANSITION', 'Posted invoices cannot go back to draft. Cancel the invoice or issue a credit note instead.');
  }
  if (from === 'paid') {
    throw apiError(409, 'INVOICE_STATUS_TRANSITION', 'Paid invoices keep their status. Reverse the payment to reopen the invoice.');
  }
  throw apiError(409, 'INVOICE_STATUS_TRANSITION', `An invoice cannot move from ${from} to ${to}.`);
}
