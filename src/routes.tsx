import React, { lazy, Suspense } from "react";
import { Outlet, RouteObject } from "react-router-dom";
import { RouteErrorFallback } from "@/components/errors/AppErrorFallback";
import { createSentryBrowserRouter, initSentry } from "@/lib/sentry/init";

void initSentry();
import { AppLayout } from "@/components/layout/AppLayout";
import { Spinner } from "@/components/ui/spinner";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "@/hooks/use-toast";
import { AppProvider } from "./context/StableAppContext";
import { TooltipProvider } from "./components/ui/tooltip";
import { AuthProvider } from "./context/StableAuthContext";
import { Toaster } from "./components/ui/toaster";
import { Toaster as Sonner } from "./components/ui/sonner";
import ProtectedRoute from "@/components/auth/ProtectedRoute";
import { CreateQuote, EditQuote, QuoteRequests, QuoteViewPage, Quotes, SharedQuote } from "@/routes/quotePages";
import { PermissionGuard } from "@/components/auth/PermissionGuard";
//import AccountsPage from './pages/Accounts';

const Dashboard = lazy(() => import("@/pages/Dashboard"));
const Invoices = lazy(() => import("@/pages/Invoices"));
const CreateInvoice = lazy(() => import("@/pages/CreateInvoice"));
const EditInvoice = lazy(() => import("@/pages/EditInvoice"));
const CustomerStatementPage = lazy(() => import("@/features/customer-statements/CustomerStatementPage"));
const ReminderSettingsPage = lazy(() => import("@/features/customer-statements/ReminderSettingsPage"));
const GstReminderUnsubscribePage = lazy(() => import("@/features/tax/GstReminderUnsubscribePage"));
const SharedStatementPage = lazy(() => import("@/features/customer-statements/SharedStatementPage"));
const Customers = lazy(() => import("@/pages/Customers"));
const Items = lazy(() => import("@/pages/Items"));
const Settings = lazy(() => import("@/pages/Settings"));
const NotFound = lazy(() => import("@/pages/NotFound"));
const Login = lazy(() => import("@/pages/Login"));
const Signup = lazy(() => import("@/pages/Signup"));
const ModernLogin = lazy(() => import("@/pages/ModernLogin"));
const ModernSignup = lazy(() => import("@/pages/ModernSignup"));
const InvoiceViewPage = lazy(() => import("@/pages/InvoiceViewPage"));
// Keep this feature page lazy without increasing the legacy routes-file refresh baseline.
// eslint-disable-next-line react-refresh/only-export-components
const InvoiceImportPage = lazy(() => import("@/features/invoice-import/InvoiceImportPage"));
// eslint-disable-next-line react-refresh/only-export-components
const AssistantPage = lazy(() => import("@/features/assistant/AssistantPage"));
const PublicInvoice = lazy(() => import("@/pages/PublicInvoice"));
const SharedInvoice = lazy(() => import("@/pages/SharedInvoice"));
const AccountsPage = lazy(() => import("@/pages/Accounts"));
const Categories = lazy(() => import("@/pages/Categories"));
const Expenses = lazy(() => import("@/pages/Expenses"));
const ExpenseCategories = lazy(() => import("@/pages/ExpenseCategories"));
const BankAccounts = lazy(() => import("@/pages/BankAccounts"));
const TransactionImport = lazy(() => import("@/pages/TransactionImport"));
const ReconciliationPage = lazy(() => import("@/pages/ReconciliationPage"));
const Onboarding = lazy(() => import("@/pages/Onboarding"));
const EmailConfirmation = lazy(() => import("@/pages/EmailConfirmation"));
const TermsPage = lazy(() => import("@/pages/LegalPage").then((module) => ({ default: module.TermsPage })));
const PrivacyPage = lazy(() => import("@/pages/LegalPage").then((module) => ({ default: module.PrivacyPage })));
const SupportPage = lazy(() => import("@/pages/LegalPage").then((module) => ({ default: module.SupportPage })));

// Payment & Accounting Pages
const PaymentsPage = lazy(() => import("@/pages/PaymentsPage"));
const ReceiptsPage = lazy(() => import("@/pages/ReceiptsPage"));
const AccountingDashboardPage = lazy(() => import("@/pages/AccountingDashboardPage"));
const TaxConfigurationPage = lazy(() => import("@/pages/TaxConfigurationPage"));
const TaxOverviewPage = lazy(() => import("@/pages/TaxOverviewPage"));
const FinancialReportsPage = lazy(() => import("@/pages/FinancialReportsPage"));
const IRDReportingPage = lazy(() => import("@/pages/IRDReportingPage"));
const JournalEntriesPage = lazy(() => import("@/pages/JournalEntriesPage"));
const ReceiptViewPage = lazy(() => import("@/pages/ReceiptViewPage"));
const Vendors = lazy(() => import("@/pages/Vendors"));
const Bills = lazy(() => import("@/pages/Bills"));
const BillForm = lazy(() => import("@/pages/BillForm"));
const Recurring = lazy(() => import("@/pages/Recurring"));
const AuthCallback = lazy(() => import("@/pages/AuthCallback"));
const ForgotPassword = lazy(() => import("@/pages/PasswordRecovery").then((module) => ({ default: module.ForgotPassword })));
const ResetPassword = lazy(() => import("@/pages/PasswordRecovery").then((module) => ({ default: module.ResetPassword })));
const PaymentDetailPage = lazy(() => import("@/pages/PaymentDetailPage"));
const PayRedirectPage = lazy(() => import("@/pages/PayRedirectPage"));
// Loading component
const LoadingScreen = () => (
  <div className="flex h-screen w-screen items-center justify-center">
    <Spinner />
  </div>
);

const SuspenseWrapper = ({ children }: { children: React.ReactNode }) => (
  <Suspense fallback={<LoadingScreen />}>{children}</Suspense>
);

const queryClient = new QueryClient();

const Root = () => {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <TooltipProvider>
          <AuthProvider>
            <AppProvider>
              <Outlet />
              <Toaster />
              <Sonner />
            </AppProvider>
          </AuthProvider>
        </TooltipProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
}

const appRoutes: RouteObject[] = [
  { path: "/shared/statement/:token", element: <QueryClientProvider client={queryClient}><SuspenseWrapper><SharedStatementPage /></SuspenseWrapper></QueryClientProvider> },
  { path: "/gst-reminders/unsubscribe/:token", element: <QueryClientProvider client={queryClient}><SuspenseWrapper><GstReminderUnsubscribePage /></SuspenseWrapper></QueryClientProvider> },
  {
    element: <Root />,
    errorElement: <RouteErrorFallback />,
    children: [
      {
        path: "/login",
        element: <SuspenseWrapper><ModernLogin /></SuspenseWrapper>,
      },
      {
        path: "/signup",
        element: <SuspenseWrapper><ModernSignup /></SuspenseWrapper>,
      },
      { path: "/forgot-password", element: <SuspenseWrapper><ForgotPassword /></SuspenseWrapper> },
      { path: "/reset-password", element: <SuspenseWrapper><ResetPassword /></SuspenseWrapper> },
      {
        path: "/login-classic",
        element: <SuspenseWrapper><Login /></SuspenseWrapper>,
      },
      {
        path: "/signup-classic",
        element: <SuspenseWrapper><Signup /></SuspenseWrapper>,
      },
      {
        path: "/confirm-email",
        element: <SuspenseWrapper><EmailConfirmation /></SuspenseWrapper>,
      },
      {
        path: "/terms",
        element: <SuspenseWrapper><TermsPage /></SuspenseWrapper>,
      },
      {
        path: "/privacy",
        element: <SuspenseWrapper><PrivacyPage /></SuspenseWrapper>,
      },
      {
        path: "/support",
        element: <SuspenseWrapper><SupportPage /></SuspenseWrapper>,
      },
      {
        path: "/auth/callback",
        element: <SuspenseWrapper><AuthCallback /></SuspenseWrapper>,
      },
      {
        path: "/onboarding",
        element: (
          <ProtectedRoute requireOnboarding={false}>
            <SuspenseWrapper><Onboarding /></SuspenseWrapper>
          </ProtectedRoute>
        ),
      },
      {
        path: "/",
        errorElement: <RouteErrorFallback />,
        element: (
          <ProtectedRoute>
            <SuspenseWrapper>
              <AppLayout>
                <Outlet />
              </AppLayout>
            </SuspenseWrapper>
          </ProtectedRoute>
        ),
        children: [
          { index: true, element: <Dashboard /> },
          { path: "assistant", element: <AssistantPage /> },
          { path: "invoices", element: <Invoices /> },
          { path: "invoices/new", element: <CreateInvoice /> },
          { path: "invoices/create", element: <CreateInvoice /> },
          { path: "invoices/:id/edit", element: <EditInvoice /> },
          { path: "invoices/:id", element: <InvoiceViewPage /> },
          { path: "invoices/import", element: <InvoiceImportPage /> },
          { path: "quotes", element: <Quotes /> },
          { path: "quotes/requests", element: <QuoteRequests /> },
          { path: "quotes/new", element: <CreateQuote /> },
          { path: "quotes/:id/edit", element: <EditQuote /> },
          { path: "quotes/:id", element: <QuoteViewPage /> },
          { path: "customers", element: <Customers /> },
          { path: "customer-statements", element: <CustomerStatementPage /> },
          { path: "payment-reminders", element: <ReminderSettingsPage /> },
          { path: "items", element: <Items /> },
          { path: "settings", element: <Settings /> },
          { path: "accounts", element: <AccountsPage /> },
          { path: "bank-accounts", element: <BankAccounts /> },
          { path: "transaction-import", element: <TransactionImport /> },
          { path: "reconciliation", element: <ReconciliationPage /> },
          { path: "categories", element: <Categories /> },
          { path: "expenses", element: <Expenses /> },
          { path: "expense-categories", element: <ExpenseCategories /> },
          { path: "vendors", element: <Vendors /> },
          { path: "bills", element: <Bills /> },
          { path: "bills/new", element: <BillForm /> },
          { path: "bills/:id/edit", element: <BillForm /> },
          { path: "recurring", element: <Recurring /> },
          
          // Payment & Accounting Routes
          { 
            path: "payments", 
            element: (
              <PermissionGuard permission="payments:read">
                <PaymentsPage />
              </PermissionGuard>
            )
          },
          { 
            path: "payments/:id", 
            element: (
              <PermissionGuard permission="payments:read">
                <PaymentDetailPage />
              </PermissionGuard>
            )
          },
          { 
            path: "receipts", 
            element: (
              <PermissionGuard permission="receipts:read">
                <ReceiptsPage />
              </PermissionGuard>
            )
          },
          { 
            path: "receipts/:id", 
            element: (
              <PermissionGuard permission="receipts:read">
                <ReceiptViewPage />
              </PermissionGuard>
            )
          },
          { path: "accounting", element: <AccountingDashboardPage /> },
          { 
            path: "tax-config", 
            element: (
              <PermissionGuard permission="reports:view">
                <TaxConfigurationPage />
              </PermissionGuard>
            )
          },
          { 
            path: "tax-overview", 
            element: (
              <PermissionGuard permission="reports:view">
                <TaxOverviewPage />
              </PermissionGuard>
            )
          },
          
          // Reports & Compliance Routes
          { 
            path: "reports", 
            element: (
              <PermissionGuard permission="reports:view">
                <FinancialReportsPage />
              </PermissionGuard>
            )
          },
          { 
            path: "financial-reports", 
            element: (
              <PermissionGuard permission="reports:view">
                <FinancialReportsPage />
              </PermissionGuard>
            )
          },
          { 
            path: "ird-reports", 
            element: (
              <PermissionGuard permission="reports:view">
                <IRDReportingPage />
              </PermissionGuard>
            )
          },
          { path: "journal-entries", element: <JournalEntriesPage /> },
        ],
      },
      {
        path: "/pay/:token",
        element: <SuspenseWrapper><PayRedirectPage /></SuspenseWrapper>,
        errorElement: <RouteErrorFallback />,
      },
      {
        path: "/public/invoice/:invoiceId",
        element: <SuspenseWrapper><PublicInvoice /></SuspenseWrapper>,
        errorElement: <RouteErrorFallback />,
      },
      {
        path: "/shared/invoice/:shareToken",
        element: <SuspenseWrapper><SharedInvoice /></SuspenseWrapper>,
        errorElement: <RouteErrorFallback />,
      },
      {
        path: "/shared/quote/:shareToken",
        element: <SuspenseWrapper><SharedQuote /></SuspenseWrapper>,
        errorElement: <RouteErrorFallback />,
      },
      {
        path: "*",
        element: <SuspenseWrapper><NotFound /></SuspenseWrapper>,
      },
    ]
  }
];

export const router = createSentryBrowserRouter(appRoutes);
