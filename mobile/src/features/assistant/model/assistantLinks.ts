import { customerTabParams, invoiceTabParams, moreTabParams, type HomeQuickActionLink } from '@/navigation/links';

const quoteId = /^\/quotes\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const invoiceId = /^\/invoices\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

/** Maps an assistant link onto the matching app screen. Unknown paths open the invoice list. */
export function assistantScreenLink(href: string): HomeQuickActionLink {
  switch (href) {
    case '/invoices/new':
      return { tab: 'Invoices', params: invoiceTabParams({ name: 'InvoiceCreate' }) };
    case '/quotes':
      return { tab: 'Invoices', params: invoiceTabParams({ name: 'QuoteList' }) };
    case '/reports':
    case '/gst':
      // GST preparation lives on the Reports screen.
      return { tab: 'More', params: moreTabParams({ name: 'Reports' }) };
    case '/customers':
      return { tab: 'Customers', params: customerTabParams({ name: 'CustomerList' }) };
    case '/expenses':
      return { tab: 'More', params: moreTabParams({ name: 'ExpenseList' }) };
    case '/items':
      return { tab: 'More', params: moreTabParams({ name: 'ItemList' }) };
    case '/bills':
      return { tab: 'More', params: moreTabParams({ name: 'PurchaseList' }) };
    case '/recurring':
      return { tab: 'More', params: moreTabParams({ name: 'RecurringSchedules' }) };
    case '/payment-reminders':
      return { tab: 'More', params: moreTabParams({ name: 'PaymentReminders' }) };
    case '/customer-statements':
      return { tab: 'More', params: moreTabParams({ name: 'CustomerStatements' }) };
    case '/bank-accounts':
      return { tab: 'More', params: moreTabParams({ name: 'BankAccountList' }) };
    case '/reconciliation':
      return { tab: 'More', params: moreTabParams({ name: 'BankReconciliation' }) };
    case '/settings':
      return { tab: 'More', params: moreTabParams({ name: 'BusinessSettings' }) };
    default:
      break;
  }
  const invoice = invoiceId.exec(href);
  if (invoice?.[1]) {
    return { tab: 'Invoices', params: invoiceTabParams({ name: 'InvoiceDetail', params: { invoiceId: invoice[1] } }) };
  }
  const quote = quoteId.exec(href);
  if (quote?.[1]) {
    return { tab: 'Invoices', params: invoiceTabParams({ name: 'QuoteDetail', params: { quoteId: quote[1] } }) };
  }
  return { tab: 'Invoices', params: invoiceTabParams({ name: 'InvoiceList' }) };
}
