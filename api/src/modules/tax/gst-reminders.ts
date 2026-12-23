import {
  GST_REMINDER_OFFSETS,
  generateGstPeriods,
  gstReminderPreferenceSchema,
  gstReminderSettingsSchema,
  gstReminderUnsubscribeSchema,
  type GstPeriodDto,
  type GstReminderPreference,
  type GstReminderSettings,
  type GstReminderUnsubscribe,
} from '@ledgercraft/contracts';
import { HTTPException } from 'hono/http-exception';
import type { Database } from '../../db/client';
import { apiError, errorCodeFromCause } from '../../http-error';
import { runSequentially } from '../../lib/run-sequentially';
import { DEFAULT_ORGANISATION_TIMEZONE } from '../accounting/organisation-date';
import { withOrganisationTx } from '../auth/bind-organisation';
import type { InvoiceMailer } from '../invoices/mailer';
import { signGstReminderToken, verifyGstReminderToken } from './gst-reminder-token';
import * as repo from './gst-reminders.repository';
import { gstPeriodsInTx } from './gst-settings';
import { gstWorkflowSettingsInTx, saveGstWorkflowSettings } from './gst-workflow.repository';

/** Same local send time as the payment reminder default. */
const SEND_AT = '09:00';
const RETRY_MS = 15 * 60_000;
/** Look again at least daily, so a reopened period or a changed time zone is noticed. */
const RECHECK_MS = 24 * 60 * 60_000;

type DueReminder = { period: GstPeriodDto; offsetDays: number };

function localClock(now: Date, timeZone: string): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const part = (type: string) => parts.find((value) => value.type === type)?.value ?? '';
  return { date: `${part('year')}-${part('month')}-${part('day')}`, time: `${part('hour')}:${part('minute')}` };
}

function validTimeZone(timeZone: string): string {
  try { localClock(new Date(0), timeZone); return timeZone; } catch { return DEFAULT_ORGANISATION_TIMEZONE; }
}

/** The instant a local wall time happens. Two passes settle a daylight-saving change between them. */
function instantOf(date: string, time: string, timeZone: string): number {
  const wanted = Date.parse(`${date}T${time}:00Z`);
  const offset = (instant: number) => {
    const clock = localClock(new Date(instant), timeZone);
    return Date.parse(`${clock.date}T${clock.time}:00Z`) - instant;
  };
  const first = wanted - offset(wanted);
  return wanted - offset(first);
}

function daysBefore(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() - days);
  return value.toISOString().slice(0, 10);
}

/** Unfiled periods on the registered IRD calendar. A stray draft with other dates is not a period IRD expects. */
async function unfiledPeriods(tx: Database, organisationId: string, today: string): Promise<GstPeriodDto[]> {
  const { settings, periods } = await gstPeriodsInTx(tx, organisationId, today);
  if (!periods.length) return [];
  const calendar = new Set(generateGstPeriods(settings, today).map((period) => `${period.periodStart}/${period.periodEnd}`));
  return periods.filter((period) => period.status !== 'filed' && calendar.has(`${period.periodStart}/${period.periodEnd}`));
}

async function schedule(db: Database, organisationId: string, now: Date) {
  return db.transaction(async (tx) => {
    const { remindersEnabled } = await gstWorkflowSettingsInTx(tx, organisationId);
    if (!remindersEnabled) return null;
    const timeZone = validTimeZone(await repo.organisationTimeZone(tx, organisationId));
    const clock = localClock(now, timeZone);
    const periods = await unfiledPeriods(tx, organisationId, clock.date);
    if (!periods.length) return null;
    const due: DueReminder[] = [];
    const upcoming: number[] = [];
    for (const period of periods) for (const offsetDays of GST_REMINDER_OFFSETS) {
      const date = daysBefore(period.dueDate, offsetDays);
      if (date === clock.date && clock.time >= SEND_AT) due.push({ period, offsetDays });
      else if (date >= clock.date) upcoming.push(instantOf(date, SEND_AT, timeZone));
    }
    return { clock, due, nextRunAt: Math.min(now.getTime() + RECHECK_MS, ...upcoming) };
  });
}

/** When the ledger alarm must next look at GST reminders. Null when reminders are off or GST is not set up. */
export async function nextGstReminderRunAt(db: Database, organisationId: string, now = new Date()): Promise<number | null> {
  const plan = await schedule(db, organisationId, now);
  if (!plan) return null;
  return plan.due.length ? now.getTime() + 60_000 : plan.nextRunAt;
}

export type GstReminderRun = {
  mailer: InvoiceMailer;
  appUrl: string;
  /** Signs unsubscribe links. Null sends nothing: an email without a working unsubscribe link must not go out. */
  secret: string | null;
  now?: Date;
  /** Only called when something is due. */
  recipients?: () => Promise<repo.GstReminderRecipient[]>;
};

/**
 * Sends each reminder on one local day: seven days, then one day, before the due date.
 * That day is the retry window. A run after it does not send a late "in 7 days" email.
 */
export async function runGstReminders(db: Database, organisationId: string, options: GstReminderRun): Promise<{ sent: number; failed: number; nextRunAt: number | null }> {
  const { mailer, secret } = options;
  const now = options.now ?? new Date();
  const plan = await schedule(db, organisationId, now);
  if (!plan) return { sent: 0, failed: 0, nextRunAt: null };
  if (!plan.due.length) return { sent: 0, failed: 0, nextRunAt: plan.nextRunAt };
  const today = plan.clock.date;
  const retryAt = Math.min(plan.nextRunAt, now.getTime() + RETRY_MS);
  if (!secret) {
    console.warn(JSON.stringify({ msg: 'gst_reminders_not_sent', reason: 'BETTER_AUTH_SECRET is missing, so unsubscribe links cannot be signed' }));
    return { sent: 0, failed: 0, nextRunAt: retryAt };
  }
  const recipients = await (options.recipients ?? (() => repo.gstReminderRecipients(db, organisationId)))();
  const appUrl = options.appUrl.replace(/\/$/, '');
  let sent = 0, failed = 0;

  async function remind({ period, offsetDays }: DueReminder, recipient: repo.GstReminderRecipient, signingSecret: string) {
    const claim = await db.transaction(async (tx) => {
      // Settings, opt-outs and filings can change while an earlier email is being sent.
      if (!(await gstWorkflowSettingsInTx(tx, organisationId)).remindersEnabled || await repo.hasOptedOut(tx, organisationId, recipient.userId)) return undefined;
      const stillUnfiled = (await unfiledPeriods(tx, organisationId, today)).some((row) => row.periodStart === period.periodStart && row.periodEnd === period.periodEnd);
      const businessName = await repo.organisationName(tx, organisationId);
      if (!stillUnfiled || !businessName) return undefined;
      const id = await repo.claimReminder(tx, { organisationId, periodStart: period.periodStart, periodEnd: period.periodEnd, offsetDays, recipientUserId: recipient.userId }, period.dueDate, now);
      return id ? { id, businessName } : undefined;
    });
    if (!claim) return;
    if (!recipient.email.trim()) {
      await repo.finishReminder(db, organisationId, claim.id, 'skipped', 'recipient_email_missing', now);
      return;
    }
    try {
      if (!mailer.sendGstReminder) throw apiError(503, 'EMAIL_UNAVAILABLE', 'Email delivery is unavailable.');
      await mailer.sendGstReminder({
        to: recipient.email, businessName: claim.businessName,
        periodStart: period.periodStart, periodEnd: period.periodEnd, dueDate: period.dueDate, daysBefore: offsetDays,
        dueDateRequiresConfirmation: period.dueDateRequiresConfirmation === true,
        returnsUrl: `${appUrl}/ird-reports`,
        settingsUrl: `${appUrl}/tax-config`,
        unsubscribeUrl: `${appUrl}/gst-reminders/unsubscribe/${signGstReminderToken(signingSecret, { organisationId, userId: recipient.userId })}`,
        deliveryKey: `gst-reminder/${organisationId}/${period.periodStart}/${period.periodEnd}/${offsetDays}/${recipient.userId}`,
      });
    } catch (error) {
      failed++;
      const unavailable = error instanceof HTTPException && errorCodeFromCause(error.cause, '') === 'EMAIL_UNAVAILABLE';
      await repo.finishReminder(db, organisationId, claim.id, 'failed', unavailable ? 'email_unavailable' : 'email_delivery_failed', now);
      return;
    }
    // Outside the try: a failure to record an accepted email must not make it retryable.
    await repo.finishReminder(db, organisationId, claim.id, 'sent', null, now);
    sent++;
  }

  await runSequentially(plan.due, (reminder) => runSequentially(recipients, (recipient) => remind(reminder, recipient, secret)));
  return { sent, failed, nextRunAt: failed ? retryAt : plan.nextRunAt };
}

function presentSettings(enabled: boolean, mailer: InvoiceMailer | undefined, secret: string | null): GstReminderSettings {
  const emailAvailable = mailer?.availability === 'available' && secret !== null;
  return gstReminderSettingsSchema.parse({ enabled, emailAvailable, warnings: emailAvailable ? [] : ['Email delivery is unavailable, so GST reminders are not being sent. Check due dates in myIR.'] });
}

export async function gstReminderSettingsForUser(db: Database, userId: string, mailer: InvoiceMailer | undefined, secret: string | null): Promise<GstReminderSettings> {
  return withOrganisationTx(db, userId, async (tx, ctx) => presentSettings((await gstWorkflowSettingsInTx(tx, ctx.organisationId)).remindersEnabled, mailer, secret));
}

export async function updateGstReminderSettingsForUser(db: Database, userId: string, enabled: boolean, mailer: InvoiceMailer | undefined, secret: string | null): Promise<GstReminderSettings> {
  return withOrganisationTx(db, userId, async (tx, ctx) => {
    if (!['owner', 'admin'].includes(ctx.role)) throw apiError(403, 'FORBIDDEN', 'Only an owner or admin can change GST reminder settings.');
    return presentSettings((await saveGstWorkflowSettings(tx, ctx, { remindersEnabled: enabled })).remindersEnabled, mailer, secret);
  });
}

export async function gstReminderPreferenceForUser(db: Database, userId: string): Promise<GstReminderPreference> {
  return withOrganisationTx(db, userId, async (tx, ctx) => gstReminderPreferenceSchema.parse({ optOut: await repo.hasOptedOut(tx, ctx.organisationId, ctx.userId), receivesReminders: repo.GST_REMINDER_ROLES.includes(ctx.role) }));
}

export async function setGstReminderPreferenceForUser(db: Database, userId: string, optOut: boolean): Promise<GstReminderPreference> {
  return withOrganisationTx(db, userId, async (tx, ctx) => {
    await repo.saveOptOut(tx, ctx.organisationId, ctx.userId, optOut);
    return gstReminderPreferenceSchema.parse({ optOut, receivesReminders: repo.GST_REMINDER_ROLES.includes(ctx.role) });
  });
}

/** Reading the link changes nothing, because mail scanners open links. Only the confirmed POST opts out. */
export async function gstReminderUnsubscribe(db: Database, secret: string | null, token: string, confirm: boolean): Promise<GstReminderUnsubscribe> {
  const ref = secret ? verifyGstReminderToken(secret, token) : null;
  if (!ref) throw apiError(404, 'GST_UNSUBSCRIBE_INVALID', 'This unsubscribe link is not valid. Sign in and change GST reminders in GST settings.');
  return db.transaction(async (tx) => {
    const name = await repo.organisationName(tx, ref.organisationId);
    if (name === undefined) throw apiError(404, 'GST_UNSUBSCRIBE_INVALID', 'This unsubscribe link is not valid. Sign in and change GST reminders in GST settings.');
    if (confirm) await repo.saveOptOut(tx, ref.organisationId, ref.userId, true);
    return gstReminderUnsubscribeSchema.parse({ organisationName: name, optOut: await repo.hasOptedOut(tx, ref.organisationId, ref.userId) });
  });
}
