/**
 * Status menu entries for one invoice. Mirrors the API's PATCH rules:
 * draft -> sent, sent <-> overdue. A posted invoice never returns to draft,
 * and paid comes only from a recorded payment, so the menu offers
 * "Record payment…" (payment capture) instead of a raw paid status.
 */
export type InvoiceStatusMenuValue = 'draft' | 'sent' | 'overdue' | 'paid' | 'cancelled' | 'record-payment' | (string & {});

export interface InvoiceStatusMenuOption {
  value: InvoiceStatusMenuValue;
  label: string;
  kind: 'current' | 'status' | 'record-payment';
}

const LABELS: Record<string, string> = {
  draft: 'Draft',
  sent: 'Sent',
  paid: 'Paid',
  overdue: 'Overdue',
  cancelled: 'Cancelled',
};

const PATCHABLE: Record<string, readonly ('sent' | 'overdue')[]> = {
  draft: ['sent'],
  sent: ['overdue'],
  overdue: ['sent'],
};

function labelFor(status: string): string {
  return LABELS[status] ?? (status ? status.charAt(0).toUpperCase() + status.slice(1).replace(/_/g, ' ') : 'Unknown');
}

function hasBalanceDue(invoice: { balanceDue?: number | string | null; total?: number | string | null }): boolean {
  const balance = Number(invoice.balanceDue ?? invoice.total ?? 0);
  return Number.isFinite(balance) && balance > 0;
}

export function invoiceStatusMenuOptions(invoice: {
  status?: string | null;
  balanceDue?: number | string | null;
  total?: number | string | null;
}): InvoiceStatusMenuOption[] {
  const status = String(invoice.status ?? '');
  const options: InvoiceStatusMenuOption[] = [{ value: status, label: labelFor(status), kind: 'current' }];
  for (const next of PATCHABLE[status] ?? []) {
    options.push({ value: next, label: labelFor(next), kind: 'status' });
  }
  if ((status === 'sent' || status === 'overdue') && hasBalanceDue(invoice)) {
    options.push({ value: 'record-payment', label: 'Record payment…', kind: 'record-payment' });
  }
  return options;
}

/** True when the menu has something to offer beyond the current status. */
export function canChangeInvoiceStatus(invoice: Parameters<typeof invoiceStatusMenuOptions>[0]): boolean {
  return invoiceStatusMenuOptions(invoice).length > 1;
}
