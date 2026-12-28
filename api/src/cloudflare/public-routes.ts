const ID = '[0-9a-f-]{36}';
const PUBLIC_STATEMENT = new RegExp(`^/api/public/customer-statements/(${ID})\\.[a-f0-9]{64}$`);
const PUBLIC_READ = new RegExp(`^/api/public/(?:invoices|quotes)/(${ID})_${ID}$`);
const PUBLIC_RESPOND = new RegExp(`^/api/public/quotes/(${ID})_${ID}/respond$`);
const PUBLIC_GST_UNSUBSCRIBE = new RegExp(`^/api/public/gst-reminders/unsubscribe/(${ID})\\.${ID}\\.gst-reminder\\.[a-f0-9]{64}$`);
const PUBLIC_PAY = new RegExp(`^/api/public/pay/(${ID})_${ID}$`);
const PUBLIC_QUOTE_REQUEST = new RegExp(`^/api/public/quote-requests/(${ID})$`);

/**
 * Organisation id for an unauthenticated public ledger route, or null when the
 * request must keep the normal session gate (401 without a session).
 * Only exact invoice/quote/statement share reads, quote responses, pay redirects,
 * signed GST reminder unsubscribe links and the quote request webhook match.
 * The webhook checks its own key inside the ledger.
 */
export function publicLedgerOrganisationId(pathname: string): string | null {
  return PUBLIC_STATEMENT.exec(pathname)?.[1] ?? PUBLIC_READ.exec(pathname)?.[1] ?? PUBLIC_RESPOND.exec(pathname)?.[1] ?? PUBLIC_PAY.exec(pathname)?.[1] ?? PUBLIC_GST_UNSUBSCRIBE.exec(pathname)?.[1] ?? PUBLIC_QUOTE_REQUEST.exec(pathname)?.[1] ?? null;
}
