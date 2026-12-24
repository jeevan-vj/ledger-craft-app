import type { RecurringExecutionAuthorizer } from './modules/recurring/recurring.generate';
import type { BankFeedConfig } from './modules/bank-feeds/bank-feeds.service';
import type { Database } from './db/client';
import type { Auth } from './modules/auth/auth';
import type { ChatCompleter } from './modules/ai/chat';
import type { AssistantRuntime } from './modules/ai/assistant.config';
import type { ReceiptScanner } from './modules/ai/scanner';
import type { PdfRenderer } from './modules/documents/pdf-renderer';
import type { InvoiceMailer } from './modules/invoices/mailer';
import type { ObjectStore } from './modules/storage/object-store';
import type { FileStorage } from './modules/storage/file-storage';
import type { InvoiceImportExtractionProvider } from './modules/invoice-imports/extraction';
import type { WorkersAiBinding } from './modules/ai/workers-ai';
import type { StripeConfig, StripeGateway } from './modules/stripe/stripe.gateway';
import type { AccountPreDeleteHook } from './modules/auth/account-deletion.service';

export type AppCapabilities = {
  email: 'available' | 'unavailable';
  ai: 'available' | 'unavailable';
  stripe: 'available' | 'unavailable';
  assistant?: 'available' | 'unavailable';
};

export type AppEnv = {
  Variables: {
    requestId: string;
    actorUserId?: string;
    checkDatabase?: () => Promise<boolean>;
    auth?: Auth;
    db?: Database;
    invoiceMailer?: InvoiceMailer;
    pdfRenderer?: PdfRenderer;
    objectStore?: ObjectStore;
    fileStorage?: FileStorage;
    receiptScanner?: ReceiptScanner;
    chatCompleter?: ChatCompleter;
    assistant?: AssistantRuntime;
    recurringExecutionAuthorizer?: RecurringExecutionAuthorizer;
    scheduleRecurringAlarm?: (timestamp: number) => Promise<void>;
    invoiceImportExtractor?: InvoiceImportExtractionProvider;
    workersAi?: WorkersAiBinding;
    capabilities?: AppCapabilities;
    stripeGateway?: StripeGateway;
    stripeConfig?: StripeConfig;
    accountPreDeleteHooks?: readonly AccountPreDeleteHook[];
    purgeOrganisation?: (organisationId: string) => Promise<void>;
    removeOrganisationMembership?: (organisationId: string, userId: string) => Promise<void>;
  };
};

export type AppDependencies = {
  appUrl?: string;
  /** Signs GST reminder unsubscribe links. Defaults to BETTER_AUTH_SECRET from the process. */
  gstReminderSecret?: string;
  bankFeedConfig?: BankFeedConfig;
  actorUserId?: string;
  checkDatabase?: () => Promise<boolean>;
  auth?: Auth;
  db?: Database;
  invoiceMailer?: InvoiceMailer;
  /** Makes the PDF attached to quote emails. Without it, emails carry the link alone. */
  pdfRenderer?: PdfRenderer;
  objectStore?: ObjectStore;
  fileStorage?: FileStorage;
  receiptScanner?: ReceiptScanner;
  chatCompleter?: ChatCompleter;
  assistant?: AssistantRuntime;
  recurringExecutionAuthorizer?: RecurringExecutionAuthorizer;
  scheduleRecurringAlarm?: (timestamp: number) => Promise<void>;
  invoiceImportExtractor?: InvoiceImportExtractionProvider;
  workersAi?: WorkersAiBinding;
  capabilities?: AppCapabilities;
  stripeGateway?: StripeGateway;
  stripeConfig?: StripeConfig;
  accountPreDeleteHooks?: readonly AccountPreDeleteHook[];
  purgeOrganisation?: (organisationId: string) => Promise<void>;
  removeOrganisationMembership?: (organisationId: string, userId: string) => Promise<void>;
};
