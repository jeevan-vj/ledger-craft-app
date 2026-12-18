/** Which proposals in a chat were saved, so a reopened chat shows the saved invoice instead of the proposal. */
type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function savedInvoicesKey(userId: string, organisationId: string): string {
  return `ledgercraft.assistant.saved-invoices.v1.${userId}.${organisationId}`;
}

export function readSavedInvoices(storage: StorageLike, userId: string, organisationId: string): Record<string, string> {
  try {
    const parsed = JSON.parse(storage.getItem(savedInvoicesKey(userId, organisationId)) ?? '{}') as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    return Object.fromEntries(Object.entries(parsed).filter(([proposalId, invoiceId]) => UUID.test(proposalId) && typeof invoiceId === 'string' && UUID.test(invoiceId)));
  } catch {
    return {};
  }
}

export function rememberSavedInvoice(storage: StorageLike, userId: string, organisationId: string, proposalId: string, invoiceId: string): Record<string, string> {
  const next = { ...readSavedInvoices(storage, userId, organisationId), [proposalId]: invoiceId };
  const entries = Object.entries(next).slice(-50);
  storage.setItem(savedInvoicesKey(userId, organisationId), JSON.stringify(Object.fromEntries(entries)));
  return Object.fromEntries(entries);
}
