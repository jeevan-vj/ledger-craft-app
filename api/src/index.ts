import 'dotenv/config';
import { serve } from '@hono/node-server';
import { createApp } from './app';
import { createAppDb } from './db/local';
import { apiHost, apiPort } from './env';
import { createAiRuntime } from './modules/ai/provider-registry';
import { createAuth } from './modules/auth/auth';
import { createAuthEmailSender } from './modules/auth/auth-email';
import { purgeLocalOrganisationData } from './modules/auth/local-organisation-purge';
import { createRuntimeInvoiceMailer } from './modules/invoices/resend';
import { localDevRuntime } from './modules/ai/assistant.local';
import { createFilesystemObjectStore } from './modules/storage/filesystem';
import { createFilesystemFileStorage } from './modules/storage/filesystem-file-storage';
import { bankFeedConfigFromEnv, bankFeedPreDeleteHook } from './modules/bank-feeds/bank-feeds.service';
import { stripePaymentsCapability, stripeRuntimeFromEnv } from './modules/stripe/stripe.real-gateway';

function createRuntimeApp() {
  const { db, sql } = createAppDb();
  const auth = createAuth(db, { sendAuthEmail: createAuthEmailSender({
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    RESEND_FROM: process.env.RESEND_FROM,
  }) });
  const stripe = stripeRuntimeFromEnv(process.env);
  // Local harness only (ASSISTANT_LOCAL_MODEL=scripted, INVOICE_MAILER=dev-outbox); refused in production.
  const local = localDevRuntime(process.env);
  const invoiceMailer = local.invoiceMailer ?? createRuntimeInvoiceMailer();
  const ai = createAiRuntime(process.env);
  for (const message of ai.configErrors) console.warn(JSON.stringify({ msg: 'ai_provider_config', message }));
  // An explicit AI_CHAT_PROVIDER supplies the assistant model; the local scripted harness still wins.
  const assistant = local.assistant ?? (ai.assistantModel ? { model: ai.assistantModel } : undefined);
  const chatSelected = Boolean(process.env.AI_CHAT_PROVIDER?.trim());
  const objectStore = createFilesystemObjectStore();
  const fileStorage = createFilesystemFileStorage();
  return createApp({
    auth,
    db,
    appUrl: process.env.APP_URL,
    bankFeedConfig: bankFeedConfigFromEnv(process.env),
    accountPreDeleteHooks: [bankFeedPreDeleteHook(db, bankFeedConfigFromEnv(process.env))],
    invoiceMailer,
    ...(assistant ? { assistant } : {}),
    objectStore,
    fileStorage,
    purgeOrganisation: (organisationId) => purgeLocalOrganisationData(db, { objectStore, fileStorage }, organisationId),
    receiptScanner: ai.receiptScanner,
    chatCompleter: ai.chatCompleter,
    invoiceImportExtractor: ai.invoiceImportExtractor,
    stripeGateway: stripe?.gateway,
    stripeConfig: stripe?.config,
    capabilities: {
      email: invoiceMailer.availability ?? 'unavailable',
      ai: ai.capabilities.ai,
      stripe: stripePaymentsCapability(process.env),
      // Without an explicit chat provider, keep the existing flag-only behaviour for the local harness.
      assistant: process.env.ASSISTANT_ENABLED === '1' && (!chatSelected || local.assistant || ai.assistantModel) ? 'available' : 'unavailable',
    },
    checkDatabase: async () => {
      try {
        await sql`SELECT 1`;
        return true;
      } catch {
        return false;
      }
    },
  });
}

serve({ fetch: createRuntimeApp().fetch, port: apiPort, hostname: apiHost }, (info) => {
  console.log(JSON.stringify({ msg: 'api_listen', host: info.address, port: info.port }));
});
