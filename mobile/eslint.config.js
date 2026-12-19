const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

// Flat config for Expo SDK 58 (eslint-config-expo/flat). Build output is
// ignored. Source, tests, and scripts stay in the lint set.
const jestGlobals = {
  jest: 'readonly',
  describe: 'readonly',
  it: 'readonly',
  test: 'readonly',
  expect: 'readonly',
  beforeEach: 'readonly',
  afterEach: 'readonly',
  beforeAll: 'readonly',
  afterAll: 'readonly',
};

const nodeGlobals = {
  __dirname: 'readonly',
  __filename: 'readonly',
  module: 'writable',
  require: 'readonly',
  exports: 'writable',
  process: 'readonly',
};

const tombstoneImportMessage =
  'This service is a Supabase tombstone. Call the Hono feature API. See AGENTS.md golden paths.';

const tombstoneModules = [
  'supabaseClient',
  'accountService',
  'businessProfileService',
  'customerService',
  'expenseCategoryService',
  'expenseService',
  'invoiceService',
  'itemService',
  'storageService',
];

const existingTombstoneImporters = [
  'src/__tests__/setup/testEnv.ts',
  'src/components/customers/CustomerPicker.tsx',
  'src/components/expense/AccountPicker.test.tsx',
  'src/components/expense/AccountPicker.tsx',
  'src/components/expense/CategoryPicker.tsx',
  'src/components/invoice/InvoiceDeliverySection.test.tsx',
  'src/components/invoice/InvoiceDeliverySection.tsx',
  'src/components/invoice/InvoicePreview.tsx',
  'src/components/invoice/InvoiceShareActions.test.tsx',
  'src/components/invoice/InvoiceShareActions.tsx',
  'src/components/invoice/PaymentCaptureModal.test.tsx',
  'src/components/items/ItemPicker.tsx',
  'src/features/business-profile/api/businessProfileApi.ts',
  'src/features/customers/model/filterCustomers.test.ts',
  'src/features/customers/model/filterCustomers.ts',
  'src/features/items/model/itemForms.ts',
  'src/features/payments/paymentQueries.test.ts',
  'src/features/payments/paymentQueries.ts',
  'src/hooks/useReceiptScanning.ts',
  'src/screens/auth/OnboardingGst.test.tsx',
  'src/screens/auth/OnboardingScreen.tsx',
  'src/screens/customers/CustomerDetailScreen.tsx',
  'src/screens/customers/CustomerFormScreen.tsx',
  'src/screens/customers/CustomerListScreen.tsx',
  'src/screens/expenses/ExpenseCreateScreen.test.tsx',
  'src/screens/expenses/ExpenseCreateScreen.tsx',
  'src/screens/expenses/ExpenseEditScreen.test.tsx',
  'src/screens/expenses/ExpenseEditScreen.tsx',
  'src/screens/expenses/ExpenseListScreen.tsx',
  'src/screens/invoices/GuidedInvoiceCreate.test.tsx',
  'src/screens/invoices/GuidedInvoiceCreate.tsx',
  'src/screens/invoices/InvoiceCreateScreen.tsx',
  'src/screens/invoices/InvoiceDetailScreen.tsx',
  'src/screens/invoices/InvoiceListScreen.sale.test.tsx',
  'src/screens/invoices/InvoiceListScreen.tsx',
  'src/screens/invoices/PublicInvoiceScreen.test.tsx',
  'src/screens/invoices/PublicInvoiceScreen.tsx',
  'src/screens/items/ItemDetailScreen.tsx',
  'src/screens/items/ItemFormScreen.tsx',
  'src/screens/items/ItemListScreen.tsx',
  'src/screens/main/DashboardScreen.test.tsx',
  'src/screens/main/DashboardScreen.tsx',
  'src/screens/quotes/QuoteDetailScreen.tsx',
  'src/screens/quotes/QuoteFormScreen.tsx',
  'src/screens/sales/SaleSuccessState.test.tsx',
  'src/screens/sales/SaleSuccessState.tsx',
  'src/screens/settings/BusinessSettingsScreen.test.tsx',
  'src/screens/settings/BusinessSettingsScreen.tsx',
  'src/services/__tests__/businessProfileService.test.ts',
  'src/services/__tests__/customerService.test.ts',
  'src/services/__tests__/invoiceService.test.ts',
  'src/services/__tests__/itemService.test.ts',
  'src/services/accountService.ts',
  'src/services/businessProfileService.ts',
  'src/services/customerService.ts',
  'src/services/expenseCategoryService.ts',
  'src/services/expenseService.ts',
  'src/services/invoiceService.ts',
  'src/services/itemService.ts',
  'src/services/storageService.ts',
];

// React Compiler rules that eslint-config-expo 58 turns on as errors. The app was written
// before them: they report as warnings until each finding is fixed, then move to 'error'.
// Every rule that was an error before SDK 58 is still an error.
const reactCompilerRulesToAdopt = [
  'react-hooks/set-state-in-effect',
  'react-hooks/refs',
  'react-hooks/preserve-manual-memoization',
  'react-hooks/purity',
  'react-hooks/immutability',
];

module.exports = defineConfig([
  expoConfig,
  {
    rules: Object.fromEntries(reactCompilerRulesToAdopt.map((rule) => [rule, 'warn'])),
  },
  {
    ignores: ['dist/*', '.expo/*', 'coverage/*'],
  },
  {
    files: [
      'jest.setup.js',
      'jest.gesture-setup.js',
      '**/*.test.{js,ts,tsx}',
      '**/__tests__/**/*.{js,ts,tsx}',
    ],
    languageOptions: { globals: jestGlobals },
  },
  {
    files: ['scripts/**/*.js', '*.config.js', 'babel.config.js'],
    languageOptions: { globals: nodeGlobals },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', {
        paths: tombstoneModules.map((name) => ({
          name: `@/services/${name}`,
          message: tombstoneImportMessage,
        })),
        patterns: tombstoneModules.map((name) => ({
          group: [`**/${name}`, `./${name}`],
          message: tombstoneImportMessage,
        })),
      }],
    },
  },
  {
    files: existingTombstoneImporters,
    rules: { 'no-restricted-imports': 'off' },
  },
]);
