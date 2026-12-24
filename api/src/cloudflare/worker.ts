import { runStripeVerification, nextStripeVerificationTime } from '../modules/stripe/stripe.verification';
import type { RecurringKind } from '@ledgercraft/contracts';
import { isRecurringActorAuthorised } from '../modules/recurring/recurring.generate';
import { DurableObject } from 'cloudflare:workers';
import * as Sentry from '@sentry/cloudflare';
import type { CloudflareOptions } from '@sentry/cloudflare';
import { and, eq, isNull, inArray } from 'drizzle-orm';
import { createApp } from '../app';
import { activeOrganisationSelections, organisationMemberships, organisations, users } from '../db/schema/identity';
import { syncAppleAuthEnv, syncGoogleAuthEnv } from '../env';
import { createAuth, type Auth } from '../modules/auth/auth';
import { createAuthEmailSender } from '../modules/auth/auth-email';
import { createBrowserRunPdfRenderer, type PdfBrowserBinding } from '../modules/documents/pdf-renderer';
import { createInvoiceMailerFromEnv } from '../modules/invoices/resend';
import { bindRequestId, failureResponse, resolveRequestId } from '../observability/request-id';
import { reportUnhandledError, setErrorReporter, type ErrorReport } from '../observability/report';
import { toRouteTemplate } from '../observability/scrub';
import { isSentryDebugRouteEnabled, SENTRY_DEBUG_PATH, sentrySdkOptions } from '../observability/sentry-options';
import { createSentryReporter, tagActiveRequest } from '../observability/sentry-reporter';
import { publicLedgerOrganisationId } from './public-routes';
import { durableDatabase, durableFileStorage, durableObjectStore, migrateStorage } from './storage';
import { createR2FileStorage } from '../modules/storage/r2-file-storage';
import { runOperationalJobs } from './operational-alarm';
import { runPaymentReminders } from '../modules/payment-reminders/payment-reminders.service';
import { nextGstReminderRunAt, runGstReminders } from '../modules/tax/gst-reminders';
import { gstReminderRecipients, type GstReminderRecipient } from '../modules/tax/gst-reminders.repository';
import { gstReminderSecretFromEnv } from '../modules/tax/gst-reminder-token';
import { bankFeedConfigFromEnv, bankFeedPreDeleteHook, runDueBankFeeds } from '../modules/bank-feeds/bank-feeds.service';
import { runDue } from '../modules/recurring/recurring.service';
import { aiCapabilities, createAiRuntime } from '../modules/ai/provider-registry';
import type { WorkersAiBinding } from '../modules/ai/workers-ai';
import { stripePaymentsCapability, stripeRuntimeFromEnv } from '../modules/stripe/stripe.real-gateway';
import { processVerifiedWebhook } from '../modules/stripe/stripe.service';
import type { StripeWebhookEvent } from '../modules/stripe/stripe.gateway';
import { AccountPurgeGate, purgeLedgerAccountData, runRecurringAlarm } from './account-purge';

setErrorReporter(createSentryReporter());

export interface Env {
  IDENTITY: DurableObjectNamespace<IdentityBase>;
  LEDGERS: DurableObjectNamespace<LedgerBase>;
  BETTER_AUTH_SECRET: string;
  OPENAI_API_KEY?: string;
  XAI_API_KEY?: string;
  RESEND_API_KEY?: string;
  RESEND_FROM?: string;
  BETTER_AUTH_URL?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  /** Sign in with Apple (native identity token). Defaults to the iOS bundle id; set "false" to disable. */
  APPLE_SIGN_IN_ENABLED?: string;
  APPLE_BUNDLE_ID?: string;
  /** Optional web Services ID, accepted as an extra token audience. */
  APPLE_CLIENT_ID?: string;
  NODE_ENV?: string;
  APP_ENV?: string;
  INVOICE_IMPORT_AI_PROVIDER?: string;
  WORKERS_AI_MODEL?: string;
  ASSISTANT_ENABLED?: string;
  /** Provider registry (modules/ai/provider-registry.ts). Unset keeps the existing providers. */
  AI_CHAT_PROVIDER?: string;
  AI_DOCUMENT_PROVIDER?: string;
  AZURE_FOUNDRY_ENDPOINT?: string;
  AZURE_FOUNDRY_API_KEY?: string;
  AZURE_FOUNDRY_CHAT_DEPLOYMENT?: string;
  AZURE_FOUNDRY_API_VERSION?: string;
  AZURE_DOC_INTEL_ENDPOINT?: string;
  AZURE_DOC_INTEL_API_KEY?: string;
  AZURE_DOC_INTEL_API_VERSION?: string;
  AI?: WorkersAiBinding;
  /** Browser Run. Makes the PDF attached to quote emails; without it they carry the link alone. */
  BROWSER?: PdfBrowserBinding;
  SENTRY_DSN?: string;
  SENTRY_TRACES_SAMPLE_RATE?: string;
  SENTRY_ENVIRONMENT?: string;
  SENTRY_RELEASE?: string;
  SENTRY_DEBUG_ROUTE?: string;
  STRIPE_APPROVED_ORGANISATION_IDS?: string;
  STRIPE_PAYMENTS_ENABLED?: string;
  STRIPE_MOCK_MODE?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  STRIPE_CONNECT_WEBHOOK_SECRET?: string;
  STRIPE_PLATFORM_FEE_BPS?: string;
  STRIPE_PLATFORM_FEE_FIXED_CENTS?: string;
  AKAHU_APP_ID?: string;
  AKAHU_USER_TOKEN?: string;
  AKAHU_ORGANISATION_ID?: string;
  AKAHU_USER_ID?: string;
  APP_URL?: string;
  CF_VERSION_METADATA?: WorkerVersionMetadata;
  /** Optional Phase 1 binding. Wrangler keeps it disabled until the bucket exists. */
  DOCUMENTS?: R2Bucket;
}
function publishGoogleAuthEnv(env: Pick<Env, 'GOOGLE_CLIENT_ID' | 'GOOGLE_CLIENT_SECRET' | 'APPLE_SIGN_IN_ENABLED' | 'APPLE_BUNDLE_ID' | 'APPLE_CLIENT_ID'>): void {
  syncGoogleAuthEnv(env);
  syncAppleAuthEnv(env);
}

type IdentityContext = {
  user: { id: string; name: string; email: string; emailVerified: boolean };
  organisation: { id: string; name: string };
  membership: { id: string; role: string };
};

const unavailable = 'Service temporarily unavailable. Please try again later.';

function sentryOptions(env: Env): CloudflareOptions {
  return sentrySdkOptions(env) as CloudflareOptions;
}

function reportFailure(error: unknown, report: ErrorReport): Response {
  reportUnhandledError(error, report);
  return failureResponse(503, 'SERVICE_UNAVAILABLE', unavailable, report.requestId);
}

function isIdentityHealthPath(path: string): boolean {
  return path === '/api/healthz' || path === '/api/readyz';
}

function identityHealthResponse(storage: DurableObjectState['storage'], env: Env, path: string): Response {
  storage.sql.exec('SELECT 1').toArray();
  const applied = storage.sql.exec<{name:string}>('SELECT name FROM _migrations ORDER BY name DESC LIMIT 1').toArray()[0];
  const ai = aiCapabilities(env);
  const capabilities = {
    email: createInvoiceMailerFromEnv(env).availability ?? 'unavailable',
    ai: ai.ai,
    stripe: stripePaymentsCapability(env as unknown as Record<string, string | undefined>),
    assistant: ai.assistant,
  };
  const body = path === '/api/healthz' ? { status: 'ok', capabilities } : { status: 'ok' };
  return Response.json(body, { headers: { 'X-Ledgercraft-Migration': applied?.name ?? 'none' } });
}

function isIdentityApplicationPath(path: string): boolean {
  return path === '/api/me'
    || path.startsWith('/api/me/')
    || path.startsWith('/api/organisations')
    || path.startsWith('/api/invitations');
}

/** Identity coordinates unique emails and sessions; business data lives in separate organisation objects. */
class IdentityBase extends DurableObject<Env> {
  private db;
  private auth: Auth;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => migrateStorage(ctx.storage));
    this.db = durableDatabase(ctx.storage);
    publishGoogleAuthEnv(env);
    this.auth = createAuth(this.db, { sendAuthEmail: createAuthEmailSender(env) });
  }
  async canManageBankFeeds(organisationId: string, userId: string): Promise<boolean> {
    return isRecurringActorAuthorised(this.db, organisationId, userId, 'income');
  }
  async reminderActor(organisationId: string): Promise<string | null> {
    const [actor] = await this.db.select({ userId: organisationMemberships.userId })
      .from(organisationMemberships).innerJoin(organisations, eq(organisations.id, organisationMemberships.organisationId))
      .where(and(eq(organisations.id, organisationId), isNull(organisations.archivedAt), isNull(organisationMemberships.removedAt), inArray(organisationMemberships.role, ['owner', 'admin', 'accountant']))).limit(1);
    return actor?.userId ?? null;
  }
  /** Current owner and accountants. A ledger only knows members who have opened it. */
  async gstReminderRecipients(organisationId: string): Promise<GstReminderRecipient[]> {
    return gstReminderRecipients(this.db, organisationId);
  }
  async canRunRecurring(organisationId: string, userId: string, kind: RecurringKind): Promise<boolean> {
    return isRecurringActorAuthorised(this.db, organisationId, userId, kind);
  }
  async dispatch(request: Request): Promise<Response> {
    const requestId = resolveRequestId(request.headers.get('x-request-id'));
    const path = new URL(request.url).pathname;
    const route = toRouteTemplate(path);
    const report = { source: 'identity' as const, requestId, route };
    try {
      tagActiveRequest(report);
      if (path.startsWith('/api/auth/')) {
        try {
          return await this.auth.handler(request);
        } catch (error) {
          return reportFailure(error, { ...report, source: 'better-auth', route: toRouteTemplate(path) });
        }
      }
      if (isIdentityHealthPath(path)) {
        return identityHealthResponse(this.ctx.storage, this.env, path);
      }
      const session = await this.auth.api.getSession({headers:request.headers});
      if (!session) return failureResponse(401, 'UNAUTHORIZED', 'Unauthorized', requestId);
      if (isIdentityApplicationPath(path)) {
        return createApp({
          db: this.db,
          auth: this.auth,
          accountPreDeleteHooks: [{ name: 'Akahu', required: true, onBeforeAccountDelete: async context => {
            const config = bankFeedConfigFromEnv(this.env);
            if (config && config.userId === context.userId) await this.env.LEDGERS.getByName(config.organisationId).revokeBankFeedAccess(context.userId, context.deletionKey);
          } }],
          purgeOrganisation: async (organisationId) => this.env.LEDGERS.getByName(organisationId).purgeAccountData(organisationId),
          removeOrganisationMembership: async (organisationId, userId) => this.env.LEDGERS.getByName(organisationId).removeAccountMembership(userId),
        }).fetch(request);
      }
      const memberships = await this.db.select({ membership: organisationMemberships, organisation: organisations })
        .from(organisationMemberships)
        .innerJoin(organisations, eq(organisations.id, organisationMemberships.organisationId))
        .where(and(eq(organisationMemberships.userId, session.user.id), isNull(organisationMemberships.removedAt), isNull(organisations.archivedAt)));
      const [selection] = await this.db.select().from(activeOrganisationSelections).where(eq(activeOrganisationSelections.userId, session.user.id));
      const member = memberships.find((row) => row.membership.organisationId === selection?.organisationId)?.membership ?? memberships[0]?.membership;
      if (!member) return failureResponse(403, 'FORBIDDEN', 'No organisation membership', requestId);
      const org = memberships.find((row) => row.organisation.id === member.organisationId)?.organisation;
      if (!org) return failureResponse(403, 'FORBIDDEN', 'Organisation not found', requestId);
      return this.env.LEDGERS.getByName(org.id).dispatch(request, {
        user:session.user, organisation:org, membership:member,
      });
    } catch (error) {
      return reportFailure(error, report);
    }
  }
}

class LedgerBase extends DurableObject<Env> {
  private db;
  private readonly accountPurgeGate = new AccountPurgeGate();
  private alarmScheduling: Promise<void> = Promise.resolve();
  private gstReminderAlarmChecked = false;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => migrateStorage(ctx.storage));
    this.db = durableDatabase(ctx.storage);
  }
  /** Keeps the earliest requested alarm. */
  private scheduleAlarm(timestamp: number): Promise<void> {
    return this.accountPurgeGate.scheduleAlarm(() => {
      const write = this.alarmScheduling.then(async () => {
        const current = await this.ctx.storage.getAlarm();
        if (current === null || timestamp < current) await this.ctx.storage.setAlarm(timestamp);
      });
      this.alarmScheduling = write.catch(() => undefined);
      return write;
    });
  }
  /** GST reminders are on by default, so a company that never saved a schedule still needs its
   * first alarm. Checked once per instance; saving GST settings schedules one directly. */
  private async ensureGstReminderAlarm(organisationId: string): Promise<void> {
    if (this.gstReminderAlarmChecked || this.accountPurgeGate.isPurged) return;
    this.gstReminderAlarmChecked = true;
    try {
      const next = await nextGstReminderRunAt(this.db, organisationId);
      if (next !== null) await this.scheduleAlarm(next);
    } catch (error) {
      this.gstReminderAlarmChecked = false;
      reportUnhandledError(error, { source: 'ledger', requestId: 'gst-reminder-alarm', route: 'gst-reminder-alarm' });
    }
  }
  async dispatch(request: Request, identity?: IdentityContext): Promise<Response> {
    const requestId = resolveRequestId(request.headers.get('x-request-id'));
    const path = new URL(request.url).pathname;
    const route = toRouteTemplate(path);
    const userId = identity?.user.id;
    const report = { source: 'ledger' as const, requestId, route, userId };
    try {
      tagActiveRequest(report);
      // deleteAll removes the live SQLite database. Keep a warm, already-purged
      // instance from querying those deleted tables before Cloudflare evicts it.
      if (this.accountPurgeGate.isPurged) return failureResponse(404, 'NOT_FOUND', 'Not found', requestId);
      // RPC arguments originate only in this Worker. Public HTTP headers cannot select a user or organisation.
      if (identity) {
        await this.db.transaction(async (db) => {
          await db.insert(users).values(identity.user).onConflictDoNothing();
          await db.insert(organisations).values(identity.organisation).onConflictDoNothing();
          await db.insert(organisationMemberships).values({id:identity.membership.id, userId:identity.user.id, organisationId:identity.organisation.id, role:identity.membership.role})
            .onConflictDoUpdate({ target: [organisationMemberships.organisationId, organisationMemberships.userId], set: { role: identity.membership.role, removedAt: null } });
        });
      } else if (!publicLedgerOrganisationId(path)) {
        return failureResponse(401, 'UNAUTHORIZED', 'Unauthorized', requestId);
      }
      const sessionAuth = identity ? { api: {getSession: async () => ({user:identity.user})} } as unknown as Auth : undefined;
      const stripe = stripeRuntimeFromEnv(this.env as unknown as Record<string, string | undefined>);
      const invoiceMailer = createInvoiceMailerFromEnv(this.env);
      const ai = createAiRuntime(this.env);
      const app = createApp({
        db:this.db,
        auth:sessionAuth,
        appUrl: this.env.APP_URL,
        bankFeedConfig: bankFeedConfigFromEnv(this.env),
        objectStore:durableObjectStore(this.ctx.storage),
        fileStorage:this.env.DOCUMENTS
          ? createR2FileStorage(this.env.DOCUMENTS)
          : durableFileStorage(this.ctx.storage),
        invoiceMailer,
        ...(this.env.BROWSER ? { pdfRenderer: createBrowserRunPdfRenderer(this.env.BROWSER) } : {}),
        receiptScanner: ai.receiptScanner,
        workersAi: this.env.AI,
        ...(ai.assistantModel ? { assistant: { model: ai.assistantModel } } : {}),
        capabilities: {
          email: invoiceMailer.availability ?? 'unavailable',
          ai: ai.capabilities.ai,
          stripe: stripePaymentsCapability(this.env as unknown as Record<string, string | undefined>),
          assistant: ai.capabilities.assistant,
        },
        chatCompleter: ai.chatCompleter,
        invoiceImportExtractor: ai.invoiceImportExtractor,
        actorUserId: userId,
        recurringExecutionAuthorizer: (organisationId, actorId, kind) => this.env.IDENTITY.getByName('identity-v1').canRunRecurring(organisationId, actorId, kind),
        scheduleRecurringAlarm: (timestamp) => this.scheduleAlarm(timestamp),
        gstReminderSecret: this.env.BETTER_AUTH_SECRET ?? '',
        stripeGateway: stripe?.gateway,
        stripeConfig: stripe?.config,
      });
      const response = await app.fetch(request, this.env, {
        waitUntil: (promise) => { this.ctx.waitUntil(promise); },
        passThroughOnException() { /* Durable Object fetches do not use this hook. */ },
        props: {},
      });
      if (identity) this.ctx.waitUntil(this.ensureGstReminderAlarm(identity.organisation.id));
      return response;
    } catch (error) {
      return reportFailure(error, report);
    }
  }

  async stripeWebhook(event: StripeWebhookEvent): Promise<{ received: true }> {
    const stripe = stripeRuntimeFromEnv(this.env as unknown as Record<string, string | undefined>);
    if (!stripe) throw new Error('Stripe payments are not enabled');
    return processVerifiedWebhook(this.db, event, stripe.gateway, stripe.config);
  }

  async revokeBankFeedAccess(userId: string, deletionKey: string): Promise<void> {
    await bankFeedPreDeleteHook(this.db, bankFeedConfigFromEnv(this.env)).onBeforeAccountDelete({ userId, deletionKey });
  }

  async purgeAccountData(organisationId: string): Promise<void> {
    await purgeLedgerAccountData(this.ctx.storage, this.env.DOCUMENTS, organisationId, this.accountPurgeGate);
  }

  async removeAccountMembership(userId: string): Promise<void> {
    await this.db.delete(organisationMemberships).where(eq(organisationMemberships.userId, userId));
  }

  async alarm(): Promise<void> {
    await runRecurringAlarm(
      this.accountPurgeGate,
      async () => {
        const now = new Date();
        const mailer = createInvoiceMailerFromEnv(this.env);
        const companies = await this.db.select({ id: organisations.id }).from(organisations).where(isNull(organisations.archivedAt));
        const feeds = bankFeedConfigFromEnv(this.env);
        const stripe = stripeRuntimeFromEnv(this.env as unknown as Record<string, string | undefined>);
        return runOperationalJobs([
          async () => { const result = await runDue(this.db, now, 100, undefined, mailer, (organisationId, userId, kind) => this.env.IDENTITY.getByName('identity-v1').canRunRecurring(organisationId, userId, kind)); return result.nextAlarmAt ? new Date(result.nextAlarmAt).getTime() : null; },
          ...companies.map(company => async () => {
            const actor = await this.env.IDENTITY.getByName('identity-v1').reminderActor(company.id);
            return (await runPaymentReminders(this.db, company.id, mailer, now, this.env.APP_URL, actor ? { userId: actor } : null)).nextRunAt;
          }),
          ...companies.map(company => async () => (await runGstReminders(this.db, company.id, {
            mailer, now,
            // BETTER_AUTH_URL is the public web origin and is always set in wrangler.jsonc; APP_URL is optional.
            appUrl: this.env.APP_URL ?? this.env.BETTER_AUTH_URL ?? 'http://localhost:8080',
            secret: gstReminderSecretFromEnv(this.env),
            recipients: () => this.env.IDENTITY.getByName('identity-v1').gstReminderRecipients(company.id),
          })).nextRunAt),
          async () => {
            if (!feeds || !companies.some(company => company.id === feeds.organisationId)) return null;
            const authorizer = (actor: { organisationId: string; userId: string }) => this.env.IDENTITY.getByName('identity-v1').canManageBankFeeds(actor.organisationId, actor.userId);
            if (!await authorizer(feeds)) return null;
            await runDueBankFeeds(this.db, feeds, now, authorizer);
            return now.getTime() + 86_400_000;
          },
          async () => {
            if (!stripe?.gateway.listRecentPayments || !stripe.gateway.retrievePayment || !stripe.gateway.retrieveBalance) return null;
            await runStripeVerification(this.db, stripe.gateway, stripe.config, now);
            return await nextStripeVerificationTime(this.db, now) ?? null;
          },
        ], now.getTime());
      },
      (timestamp) => this.ctx.storage.setAlarm(timestamp),
    );
  }
}

export const Identity = Sentry.instrumentDurableObjectWithSentry(sentryOptions, IdentityBase);
export const Ledger = Sentry.instrumentDurableObjectWithSentry(sentryOptions, LedgerBase);

async function dispatchStripeWebhook(request: Request, env: Env, path: string, requestId: string): Promise<Response> {
  const stripe = stripeRuntimeFromEnv(env as unknown as Record<string, string | undefined>);
  if (!stripe) return failureResponse(404, 'NOT_FOUND', 'Not found', requestId);
  const signature = request.headers.get('stripe-signature');
  if (!signature) return failureResponse(400, 'VALIDATION_ERROR', 'Missing Stripe signature', requestId);
  let event: StripeWebhookEvent;
  try {
    const secret = path.endsWith('/connect') ? stripe.config.connectWebhookSecret : stripe.config.webhookSecret;
    event = await stripe.gateway.constructWebhookEvent(new Uint8Array(await request.arrayBuffer()), signature, secret);
  } catch {
    return failureResponse(400, 'VALIDATION_ERROR', 'Invalid Stripe webhook signature', requestId);
  }
  const rawMetadata = event.data.object.metadata;
  const metadata = rawMetadata && typeof rawMetadata === 'object' ? rawMetadata as Record<string, unknown> : undefined;
  const organisationId = typeof metadata?.organisation_id === 'string' ? metadata.organisation_id : undefined;
  if (!organisationId) return failureResponse(400, 'VALIDATION_ERROR', 'Stripe event is missing organisation routing metadata', requestId);
  return Response.json(await env.LEDGERS.getByName(organisationId).stripeWebhook(event));
}

const worker = {
  async fetch(request: Request, env: Env): Promise<Response> {
    const bound = bindRequestId(request);
    const path = new URL(bound.request.url).pathname;
    const route = toRouteTemplate(path);
    const report = { source: 'worker' as const, requestId: bound.requestId, route };
    try {
      tagActiveRequest(report);
      if (isSentryDebugRouteEnabled(env) && path === SENTRY_DEBUG_PATH) {
        throw new Error('Sentry verification error');
      }
      if (path === '/api/stripe/webhooks/platform' || path === '/api/stripe/webhooks/connect') {
        return dispatchStripeWebhook(bound.request, env, path, bound.requestId);
      }
      const publicOrganisationId = publicLedgerOrganisationId(path);
      if (publicOrganisationId) return await env.LEDGERS.getByName(publicOrganisationId).dispatch(bound.request);
      if (path.startsWith('/api/')) return await env.IDENTITY.getByName('identity-v1').dispatch(bound.request);
      return failureResponse(404, 'NOT_FOUND', 'Not found', bound.requestId);
    } catch (error) {
      return reportFailure(error, report);
    }
  },
} satisfies ExportedHandler<Env>;

export default Sentry.withSentry(sentryOptions, worker);
