import type { NavigatorScreenParams } from '@react-navigation/native';

export type RootStackParamList = {
  Auth: undefined;
  Main: NavigatorScreenParams<MainTabParamList> | undefined;
  ForgotPassword: undefined;
  ResetPassword: { token?: string; error?: string } | undefined;
  PublicInvoice: { shareToken: string };
  PublicQuote: { shareToken: string };
  ImportCapture: { entry: 'invoices' | 'purchases' };
  ImportReview: { importId: string; filename: string; mimeType: string; localUri: string };
  ImportOriginal: { importId: string; filename: string; mimeType: string };
};

export type AuthStackParamList = {
  Intro: undefined;
  Login: undefined;
  Signup: undefined;
  ForgotPassword: undefined;
  ResetPassword: { token?: string; error?: string } | undefined;
  Onboarding: undefined;
};

export type HomeStackParamList = {
  DashboardHome: undefined;
  Assistant: undefined;
};

export type CustomerStackParamList = {
  CustomerStatements: { customerId?: string } | undefined;
  CustomerList: undefined;
  CustomerCreate: undefined;
  CustomerDetail: { customerId: string };
  CustomerEdit: { customerId: string };
};

export type InvoiceStackParamList = {
  InvoiceList: undefined;
  InvoiceCreate: { customerId?: string } | undefined;
  InvoiceEdit: { invoiceId: string };
  InvoiceDetail: { invoiceId: string; entry?: 'create' };
  QuoteList: undefined;
  /** With `requestId`, the form starts from that website request and saves the quote against it. */
  QuoteCreate: { customerId?: string; customerName?: string; requestId?: string } | undefined;
  QuoteRequests: undefined;
  QuoteEdit: { quoteId: string };
  QuoteDetail: { quoteId: string };
  /** Contextual detour so Back returns to the invoice instead of the More tab. */
  BusinessSettings: undefined;
};

export type ExpenseStackParamList = {
  ExpenseList: undefined;
  ExpenseCreate: undefined;
  ExpenseEdit: { expenseId: string };
};

export type PurchaseStackParamList = {
  PurchaseList: undefined;
  BillCreate: undefined;
  BillEdit: { billId: string };
  BillDetail: { billId: string };
};

export type ItemStackParamList = {
  ItemList: undefined;
  ItemCreate: undefined;
  ItemEdit: { itemId: string };
  ItemDetail: { itemId: string };
};

export type BankingStackParamList = {
  BankAccountList: undefined;
  BankAccountCreate: undefined;
  BankAccountDetail: { bankAccountId: string };
  BankAccountEdit: { bankAccountId: string };
  BankTransactionCreate: { bankAccountId: string };
  BankTransactionEdit: { bankAccountId: string; transactionId: string };
  BankTransferCreate: { sourceAccountId: string };
  BankStatementImport: { bankAccountId: string };
  BankReconciliation: undefined;
  BankReconciliationMatch: { transactionId: string };
  BankMatchingRules: undefined;
};

export type SettingsStackParamList = {
  CustomerStatements: { customerId?: string } | undefined;
  PaymentReminders: undefined;
  SettingsList: undefined;
  BusinessSettings: undefined;
  Reports: undefined;
  TaxSetAside: undefined;
  AccountingTools: undefined;
  CompanyTeam: { invite?: string } | undefined;
  RecurringSchedules: undefined;
  AccountDeletion: undefined;
  AccountSecurity: undefined;
};

export type MoreStackParamList = SettingsStackParamList & ExpenseStackParamList & PurchaseStackParamList & ItemStackParamList & BankingStackParamList;

export type SellStackParamList = {
  SellHome: undefined;
  SalesSummary: undefined;
};

export type MainTabParamList = {
  Dashboard: NavigatorScreenParams<HomeStackParamList>;
  Invoices: NavigatorScreenParams<InvoiceStackParamList>;
  Customers: NavigatorScreenParams<CustomerStackParamList>;
  /** Present only while the on-device Quick sale switch is on. */
  Sell: NavigatorScreenParams<SellStackParamList>;
  More: NavigatorScreenParams<MoreStackParamList>;
};

/** @deprecated Use nested stack param lists. Kept for existing screen imports. */
export type AppTabParamList = InvoiceStackParamList &
  ExpenseStackParamList &
  PurchaseStackParamList &
  ItemStackParamList &
  BankingStackParamList &
  SettingsStackParamList &
  HomeStackParamList;
