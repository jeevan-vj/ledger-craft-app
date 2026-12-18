import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

const tombstoneImportMessage =
  "Hosted Supabase and the old client data stack are tombstones. Call the Hono feature API. See AGENTS.md golden paths.";

const bannedWebImports = {
  paths: [
    { name: "@/integrations/supabase/client", message: tombstoneImportMessage },
    { name: "@/services/supabaseService", message: tombstoneImportMessage },
    { name: "@/services/supabaseDataService", message: tombstoneImportMessage },
    { name: "@/services/api", message: tombstoneImportMessage },
    { name: "@/context/AppContext", message: tombstoneImportMessage },
    { name: "@/context/AuthContext", message: tombstoneImportMessage },
    { name: "@/lib/store", message: tombstoneImportMessage },
  ],
  patterns: [
    { group: ["@/lib/store/*"], message: tombstoneImportMessage },
  ],
};

// Files that already import a tombstone. New files are not listed, so a new import fails.
const existingTombstoneImporters = [
  "src/__tests__/database-template.test.tsx",
  "src/__tests__/payment-workflow.test.ts",
  "src/__tests__/template-persistence.test.tsx",
  "src/components/expense/ExpenseGSTSummary.tsx",
  "src/components/expense/ExpenseTaxInterface.tsx",
  "src/components/invoice/InvoiceForm.tsx",
  "src/components/invoice/ItemSelector.tsx",
  "src/components/invoice/PaymentReminderModal.tsx",
  "src/components/invoice/ShareInvoiceModal.tsx",
  "src/components/tax/ComplianceStatus.tsx",
  "src/components/tax/QuarterlyTrends.tsx",
  "src/context/AppContext.tsx",
  "src/context/AuthContext.tsx",
  "src/features/tax/gstPreparation.test.ts",
  "src/lib/store/__tests__/authSlice.test.ts",
  "src/lib/store/slices/authSlice.ts",
  "src/pages/CreateInvoice.tsx",
  "src/pages/JournalEntriesPage.tsx",
  "src/pages/PublicInvoice.tsx",
  "src/pages/TaxConfigurationPage.tsx",
  "src/services/ServiceContainer.ts",
  "src/services/__tests__/expenseCategoryService.test.ts",
  "src/services/__tests__/expenseService.test.ts",
  "src/services/__tests__/storageService.test.ts",
  "src/services/accountManagementService.ts",
  "src/services/accountingJournalService.ts",
  "src/services/bankAccountService.ts",
  "src/services/dashboardDataService.ts",
  "src/services/dataManager.ts",
  "src/services/financialReportsService.ts",
  "src/services/gstReconciliationService.ts",
  "src/services/paymentService.ts",
  "src/services/reconciliationService.ts",
  "src/services/simpleTaxService.ts",
  "src/services/storageService.ts",
  "src/services/supabaseDataService.ts",
  "src/services/supabaseService.ts",
  "src/services/transactionImportService.ts",
  "src/utils/paymentDiagnostics.ts",
  "src/utils/taxDataExample.ts",
];

// SelectValue without real children shows the item text only while that item
// is mounted, so the pill went blank after a status changed (invoice list).
const selectValueLabelRule = {
  selector:
    "JSXElement[openingElement.name.name='SelectValue'] > JSXExpressionContainer > LogicalExpression[right.type='Identifier'][right.name='undefined']",
  message: "Give SelectValue a label for every value, not `?? undefined`. Without children Radix can render it blank.",
};

// Invoice and quote templates paint with light-only colours. Under the dark
// theme they lose their title and table headers unless a `.print-template-wrapper`
// ancestor forces a white page (see src/index.css).
const templateRenderRule = {
  selector: "CallExpression[callee.name='renderTemplateComponent']",
  message: "Render templates inside a `.print-template-wrapper` element, then add this file to templateRenderers in eslint.config.js.",
};

const templateRenderers = [
  "src/pages/SharedInvoice.tsx",
  "src/pages/SharedQuote.tsx",
  "src/services/invoiceTemplateRenderer.tsx",
  "**/*.test.{ts,tsx}",
];

export default tseslint.config(
  { ignores: ["dist", "scripts/fixtures/**"] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": [
        "warn",
        { allowConstantExport: true },
      ],
      "@typescript-eslint/no-unused-vars": "off",
      "no-restricted-imports": ["error", bannedWebImports],
      "no-restricted-syntax": ["error", selectValueLabelRule, templateRenderRule],
    },
  },
  {
    files: templateRenderers,
    rules: {
      "no-restricted-syntax": ["error", selectValueLabelRule],
    },
  },
  {
    files: existingTombstoneImporters,
    rules: {
      "no-restricted-imports": "off",
    },
  },
  {
    files: ["mobile/src/services/supabaseClient.ts"],
    rules: {
      // This isolated compatibility stub intentionally models legacy query
      // chains dynamically; production data access uses typed Hono APIs.
      "@typescript-eslint/no-explicit-any": "off",
    },
  }
);
