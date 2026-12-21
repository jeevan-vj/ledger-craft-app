import { assistantScreenLink } from './assistantLinks';

const invoiceId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

describe('assistant screen links', () => {
  it('opens the invoice list, a saved draft, and expenses', () => {
    expect(assistantScreenLink('/invoices')).toEqual({
      tab: 'Invoices',
      params: { state: { index: 0, routes: [{ name: 'InvoiceList' }] } },
    });
    expect(assistantScreenLink(`/invoices/${invoiceId}`)).toEqual({
      tab: 'Invoices',
      params: {
        state: {
          index: 1,
          routes: [{ name: 'InvoiceList' }, { name: 'InvoiceDetail', params: { invoiceId } }],
        },
      },
    });
    expect(assistantScreenLink('/expenses')).toEqual({
      tab: 'More',
      params: { state: { index: 1, routes: [{ name: 'SettingsList' }, { name: 'ExpenseList' }] } },
    });
  });

  it('opens the invoice form for /invoices/new', () => {
    expect(assistantScreenLink('/invoices/new')).toEqual({
      tab: 'Invoices',
      params: { state: { index: 1, routes: [{ name: 'InvoiceList' }, { name: 'InvoiceCreate' }] } },
    });
  });

  it('opens quotes on the invoices tab', () => {
    expect(assistantScreenLink('/quotes')).toEqual({
      tab: 'Invoices',
      params: { state: { index: 1, routes: [{ name: 'InvoiceList' }, { name: 'QuoteList' }] } },
    });
  });

  it('opens reports, and GST inside reports', () => {
    const reports = {
      tab: 'More',
      params: { state: { index: 1, routes: [{ name: 'SettingsList' }, { name: 'Reports' }] } },
    };
    expect(assistantScreenLink('/reports')).toEqual(reports);
    expect(assistantScreenLink('/gst')).toEqual(reports);
  });

  it('opens the customers tab', () => {
    expect(assistantScreenLink('/customers')).toEqual({
      tab: 'Customers',
      params: { state: { index: 0, routes: [{ name: 'CustomerList' }] } },
    });
  });

  it('falls back to the invoice list for an unknown path', () => {
    expect(assistantScreenLink('/somewhere-else')).toEqual({
      tab: 'Invoices',
      params: { state: { index: 0, routes: [{ name: 'InvoiceList' }] } },
    });
  });
});
