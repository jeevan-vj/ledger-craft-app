import { Linking } from 'react-native';
import type { LinkingOptions } from '@react-navigation/native';
import { settleGoogleReturn } from '@/features/auth/api/authApi';
import { readExactGoogleReturn } from '@/features/auth/googleSignIn';
import type { CustomerStackParamList, InvoiceStackParamList, MoreStackParamList, RootStackParamList } from './types';

export const mobileLinking: LinkingOptions<RootStackParamList> = {
  prefixes: ['https://easybiz.iamjeevan.com', 'easybizinvoice://'],
  async getInitialURL() {
    const url = await Linking.getInitialURL();
    if (url && readExactGoogleReturn(url)) {
      await settleGoogleReturn(url).catch(() => false);
      return null;
    }
    return url;
  },
  subscribe(listener) {
    const subscription = Linking.addEventListener('url', ({ url }) => {
      if (readExactGoogleReturn(url)) {
        void settleGoogleReturn(url).catch(() => false);
        return;
      }
      listener(url);
    });
    return () => subscription.remove();
  },
  config: {
    screens: {
      ResetPassword: 'reset-password',
      PublicInvoice: 'shared/invoice/:shareToken',
      PublicQuote: 'shared/quote/:shareToken',
      ImportCapture: 'imports/new/:entry',
      Main: {
        screens: {
          Invoices: {
            screens: {
              QuoteDetail: 'quotes/:quoteId',
              InvoiceDetail: 'invoices/:invoiceId',
            },
          },
          More: {
            screens: {
              CompanyTeam: 'settings',
              AccountSecurity: 'settings/security',
              TaxSetAside: 'tax/set-aside',
              AccountingTools: 'accounting/tools',
              CustomerStatements: 'customer-statements',
              PaymentReminders: 'settings/payment-reminders',
              BankAccountList: 'banking/accounts',
              BankAccountDetail: 'banking/accounts/:bankAccountId',
              BankStatementImport: 'banking/accounts/:bankAccountId/import',
              RecurringSchedules: 'settings/recurring',
              BankReconciliation: 'banking/reconcile',
              BankReconciliationMatch: 'banking/reconcile/:transactionId',
              BankMatchingRules: 'banking/reconcile/rules',
            },
          },
        },
      },
    },
  },
};

/** Home, invoices, customers, then everything else. Customers stay a tab. */
export const mainTabs = ['Dashboard', 'Invoices', 'Customers', 'More'] as const;

export const moreMenuSections = [
  {
    title: 'Accounting',
    rows: [
      {
        label: 'Financial reports',
        subtitle: 'Profit, cash, balances and aging',
        screen: 'Reports',
      },
      { label: 'Tax to set aside', subtitle: 'GST and income tax estimate', screen: 'TaxSetAside' },
      { label: 'Accounting tools', subtitle: 'Opening balances, journals and ledger audit', screen: 'AccountingTools' },
    ],
  },
  {
    title: 'Sales',
    rows: [
      { label: 'Customer statements', subtitle: 'Open items, activity and secure sharing', screen: 'CustomerStatements' },
      {
        label: 'Items',
        subtitle: 'Products, services and prices',
        screen: 'ItemList',
      },
    ],
  },
  {
    title: 'Banking',
    rows: [
      {
        label: 'Bank accounts',
        subtitle: 'Balances and imported transactions',
        screen: 'BankAccountList',
      },
      {
        label: 'Reconcile',
        subtitle: 'Match imported bank transactions',
        screen: 'BankReconciliation',
      },
    ],
  },
  {
    title: 'Account',
    rows: [
      { label: 'Payment reminders', subtitle: 'Schedules, opt-outs and delivery history', screen: 'PaymentReminders' },
      {
        label: 'Business profile',
        subtitle: 'Details, GST, invoices and quotes',
        screen: 'BusinessSettings',
      },
      {
        label: 'Company & team',
        subtitle: 'Switch companies, roles and invitations',
        screen: 'CompanyTeam',
      },
      {
        label: 'Recurring schedules',
        subtitle: 'Automated documents and transactions',
        screen: 'RecurringSchedules',
      },
      {
        label: 'Account security',
        subtitle: 'Password, email and signed-in devices',
        screen: 'AccountSecurity',
      },
      {
        label: 'Delete account',
        subtitle: 'Export first, then permanently delete',
        screen: 'AccountDeletion',
      },
    ],
  },
  {
    title: 'Money out',
    rows: [
      {
        label: 'Expenses',
        subtitle: 'Track purchases and receipts',
        screen: 'ExpenseList',
      },
      {
        label: 'Purchases',
        subtitle: 'Vendors, bills and payments',
        screen: 'PurchaseList',
      },
    ],
  },
] as const;

export type MoreMenuScreen = (typeof moreMenuSections)[number]['rows'][number]['screen'];

type InvoiceDestination =
  | { name: 'InvoiceList' }
  | { name: 'InvoiceCreate'; params?: { customerId?: string } }
  | { name: 'InvoiceDetail'; params: { invoiceId: string } }
  | { name: 'QuoteList' }
  | { name: 'QuoteCreate'; params?: { customerId?: string } }
  | { name: 'QuoteDetail'; params: { quoteId: string } };

type CustomerDestination =
  | { name: 'CustomerList' }
  | { name: 'CustomerCreate' }
  | { name: 'CustomerDetail'; params: { customerId: string } };

type MoreDestination =
  | { name: 'AccountingTools' }
  | { name: 'Reports' }
  | { name: 'TaxSetAside' }
  | { name: 'BusinessSettings' }
  | { name: 'CompanyTeam'; params?: { invite?: string } }
  | { name: 'RecurringSchedules' }
  | { name: 'PaymentReminders' }
  | { name: 'CustomerStatements' }
  | { name: 'AccountDeletion' }
  | { name: 'AccountSecurity' }
  | { name: 'ItemList' }
  | { name: 'BankAccountList' }
  | { name: 'BankReconciliation' }
  | { name: 'ExpenseList' }
  | { name: 'PurchaseList' }
  | { name: 'ExpenseCreate' };

export type NestedRoute = {
  name: keyof CustomerStackParamList | keyof InvoiceStackParamList | keyof MoreStackParamList;
  params?: Record<string, unknown>;
};

export type NestedStackState = {
  index: number;
  routes: NestedRoute[];
};

/**
 * Puts the list under the destination so Back returns to it.
 * Cross-tab `navigate` otherwise lands on a screen with nowhere to go back to.
 */
export function stackAbove(
  rootName: NestedRoute['name'],
  destination: { name: NestedRoute['name']; params?: Record<string, unknown> },
): NestedStackState {
  if (destination.name === rootName) {
    return { index: 0, routes: [{ name: rootName }] };
  }
  const route: NestedRoute = destination.params
    ? { name: destination.name, params: destination.params }
    : { name: destination.name };
  return { index: 1, routes: [{ name: rootName }, route] };
}

export function invoiceTabParams(destination: InvoiceDestination): { state: NestedStackState } {
  if (destination.name === 'InvoiceList') {
    return { state: stackAbove('InvoiceList', { name: 'InvoiceList' }) };
  }
  const params = 'params' in destination ? destination.params : undefined;
  return {
    state: stackAbove(
      'InvoiceList',
      params ? { name: destination.name, params } : { name: destination.name },
    ),
  };
}

export function customerTabParams(destination: CustomerDestination): { state: NestedStackState } {
  return {
    state: stackAbove(
      'CustomerList',
      destination.name === 'CustomerDetail'
        ? { name: destination.name, params: destination.params }
        : { name: destination.name },
    ),
  };
}

export function moreTabParams(destination: MoreDestination): { state: NestedStackState } {
  return { state: stackAbove('SettingsList', destination) };
}

export type HomeQuickActionId = 'newInvoice' | 'newQuote' | 'recordPayment' | 'addExpense' | 'addCustomer';

export type HomeQuickActionLink = {
  tab: 'Invoices' | 'Customers' | 'More';
  params: { state: NestedStackState };
};

/**
 * Home tiles. Record payment opens the invoice list because payment capture
 * starts there: marking an invoice paid opens the existing payment modal.
 * There is no standalone record-payment screen.
 */
export function homeQuickActionLink(action: HomeQuickActionId): HomeQuickActionLink {
  switch (action) {
    case 'newInvoice':
      return { tab: 'Invoices', params: invoiceTabParams({ name: 'InvoiceCreate' }) };
    case 'newQuote':
      return {
        tab: 'Invoices',
        params: {
          state: {
            index: 2,
            routes: [
              { name: 'InvoiceList' },
              { name: 'QuoteList' },
              { name: 'QuoteCreate' },
            ],
          },
        },
      };
    case 'recordPayment':
      return { tab: 'Invoices', params: invoiceTabParams({ name: 'InvoiceList' }) };
    case 'addExpense':
      return { tab: 'More', params: moreTabParams({ name: 'ExpenseCreate' }) };
    case 'addCustomer':
      return { tab: 'Customers', params: customerTabParams({ name: 'CustomerCreate' }) };
  }
}
