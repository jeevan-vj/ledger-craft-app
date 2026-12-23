import { describe, expect, it, vi } from 'vitest';
import type { GstPeriodsResponse } from '@ledgercraft/contracts';
import { runOperationalJobs } from '../../cloudflare/operational-alarm';
import { publicLedgerOrganisationId } from '../../cloudflare/public-routes';
import { gstReminderLogs } from '../../db/schema/tax';
import { apiError } from '../../http-error';
import { withTestDb } from '../../test/harness';
import { createUnavailableInvoiceMailer, type GstReminderMail, type InvoiceMailer } from '../invoices/mailer';
import { gstReminderSecretFromEnv, signGstReminderToken, verifyGstReminderToken } from './gst-reminder-token';
import { nextGstReminderRunAt, runGstReminders } from './gst-reminders';
import { gstCompany, PERIOD } from './gst-workflow.test-helper';

const SECRET = process.env.BETTER_AUTH_SECRET!;
// Sep-Oct 2026 is due on Monday 30 November (the 28th is a Saturday). 09:00 NZDT is 20:00 UTC the day before.
const SEVEN_DAYS = new Date('2026-11-22T20:05:00Z');
const ONE_DAY = new Date('2026-11-28T20:05:00Z');
const minutesAfter = (date: Date, minutes: number) => new Date(date.getTime() + minutes * 60_000);

type Company = Awaited<ReturnType<typeof gstCompany>>;
function recorder(send?: (mail: GstReminderMail) => void) {
  const mails: GstReminderMail[] = [];
  const mailer: InvoiceMailer = { availability: 'available', sendInvoice: async () => undefined, sendGstReminder: async (mail) => { send?.(mail); mails.push(mail); } };
  return { mails, mailer };
}
async function withCompany(run: (company: Company) => Promise<void>, options?: Parameters<typeof gstCompany>[0]) {
  await withTestDb(async () => {
    const company = await gstCompany(options);
    try { await run(company); } finally { await company.sql.end(); }
  });
}
const remind = (company: Company, mailer: InvoiceMailer, now: Date, secret: string | null = SECRET) => runGstReminders(company.db, company.organisationId, { mailer, now, secret, appUrl: 'https://books.example.test/' });

describe('GST due-date reminders', () => {
  it('sends once at seven days and once at one day, however often the alarm runs', () => withCompany(async (company) => {
    const { mails, mailer } = recorder();
    const { periods } = await company.owner.request<GstPeriodsResponse>('/api/tax/gst-periods?asOf=2026-11-22');
    expect(periods.find((row) => row.periodStart === PERIOD.from)?.dueDate).toBe('2026-11-30');
    await remind(company, mailer, minutesAfter(SEVEN_DAYS, -10));
    expect(mails).toHaveLength(0);
    await Promise.all([remind(company, mailer, SEVEN_DAYS), remind(company, mailer, SEVEN_DAYS)]);
    await remind(company, mailer, minutesAfter(SEVEN_DAYS, 60));
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({ to: company.owner.email, periodStart: PERIOD.from, periodEnd: PERIOD.to, dueDate: '2026-11-30', daysBefore: 7, dueDateRequiresConfirmation: false, settingsUrl: 'https://books.example.test/tax-config' });
    for (const day of [2, 3, 4, 5]) await remind(company, mailer, minutesAfter(SEVEN_DAYS, day * 1440));
    expect(mails).toHaveLength(1);
    await remind(company, mailer, ONE_DAY);
    await remind(company, mailer, minutesAfter(ONE_DAY, 15));
    await remind(company, mailer, minutesAfter(ONE_DAY, 1440));
    expect(mails.map((mail) => mail.daysBefore)).toEqual([7, 1]);
    expect(new Set(mails.map((mail) => mail.deliveryKey)).size).toBe(2);
    expect((await company.db.select().from(gstReminderLogs)).map((row) => row.status)).toEqual(['sent', 'sent']);
  }));

  it('uses the organisation time zone for the calendar day', () => withCompany(async (company) => {
    const { mails, mailer } = recorder();
    const settings = await company.owner.request<{ settings: { baseCurrency: string }; localization: Record<string, unknown> }>('/api/currency-settings');
    const { organisationLocalizationSettings } = await import('../../db/schema/currency');
    await company.db.insert(organisationLocalizationSettings).values({ ...settings.localization, organisationId: company.organisationId, timezone: 'Europe/London' } as never)
      .onConflictDoUpdate({ target: organisationLocalizationSettings.organisationId, set: { timezone: 'Europe/London' } });
    await remind(company, mailer, SEVEN_DAYS);
    expect(mails).toHaveLength(0);
    await remind(company, mailer, new Date('2026-11-23T09:01:00Z'));
    expect(mails).toHaveLength(1);
  }));

  it('emails the owner and accountants who are still members, and nobody else', () => withCompany(async (company) => {
    const accountant = await company.join('accountant');
    const former = await company.join('accountant');
    await company.leave(former.id);
    for (const role of ['admin', 'member', 'read_only'] as const) await company.join(role);
    const { mails, mailer } = recorder();
    await remind(company, mailer, SEVEN_DAYS);
    expect(mails.map((mail) => mail.to).sort()).toEqual([company.owner.email, accountant.email].sort());
    expect(new Set(mails.map((mail) => mail.unsubscribeUrl)).size).toBe(2);
  }));

  it('accepts recipients the ledger has never seen, as production does', () => withCompany(async (company) => {
    const { mails, mailer } = recorder();
    const userId = crypto.randomUUID();
    const recipients = vi.fn(async () => [{ userId, email: 'new-accountant@example.test' }]);
    const base = { mailer, secret: SECRET, appUrl: 'https://books.example.test', recipients };
    await runGstReminders(company.db, company.organisationId, { ...base, now: minutesAfter(SEVEN_DAYS, -1440) });
    expect(recipients).not.toHaveBeenCalled();
    await runGstReminders(company.db, company.organisationId, { ...base, now: SEVEN_DAYS });
    expect(mails.map((mail) => mail.to)).toEqual(['new-accountant@example.test']);
  }));

  it('sends nothing for a period recorded as filed, even between the two reminders', () => withCompany(async (company) => {
    const { mails, mailer } = recorder();
    await remind(company, mailer, SEVEN_DAYS);
    await company.invoice('2026-10-15');
    const draft = await company.draft();
    await company.owner.request(`/api/tax-returns/${draft.id}/file`, 'POST', { irdReference: 'MYIR-1' });
    await remind(company, mailer, ONE_DAY);
    expect(mails.map((mail) => mail.daysBefore)).toEqual([7]);
  }));

  it('still reminds when the period only has an unfiled draft', () => withCompany(async (company) => {
    await company.invoice('2026-10-15');
    await company.draft();
    const { mails, mailer } = recorder();
    await remind(company, mailer, ONE_DAY);
    expect(mails).toHaveLength(1);
  }));

  it('respects each person\'s opt-out and the company switch', () => withCompany(async (company) => {
    const accountant = await company.join('accountant');
    const { mails, mailer } = recorder();
    expect(await accountant.request('/api/tax/gst-reminders/preference', 'PUT', { optOut: true })).toEqual({ optOut: true, receivesReminders: true });
    expect(await company.owner.request('/api/tax/gst-reminders/preference')).toEqual({ optOut: false, receivesReminders: true });
    await remind(company, mailer, SEVEN_DAYS);
    expect(mails.map((mail) => mail.to)).toEqual([company.owner.email]);

    await accountant.request('/api/tax/gst-settings/reminders', 'PUT', { enabled: false }, 403);
    await company.owner.request('/api/tax/gst-settings/reminders', 'PUT', { enabled: false });
    expect(await remind(company, mailer, ONE_DAY)).toEqual({ sent: 0, failed: 0, nextRunAt: null });
    expect(mails).toHaveLength(1);
  }));

  it('records a failed attempt while email is unavailable and retries on the same day', () => withCompany(async (company) => {
    const run = await remind(company, createUnavailableInvoiceMailer(), SEVEN_DAYS);
    expect(run).toMatchObject({ sent: 0, failed: 1, nextRunAt: minutesAfter(SEVEN_DAYS, 15).getTime() });
    expect(await company.db.select().from(gstReminderLogs)).toMatchObject([{ status: 'failed', reason: 'email_unavailable', attempts: 1, sentAt: null }]);
    const { mails, mailer } = recorder();
    expect(await remind(company, mailer, minutesAfter(SEVEN_DAYS, 15))).toMatchObject({ sent: 1, failed: 0 });
    await remind(company, mailer, minutesAfter(SEVEN_DAYS, 30));
    expect(mails).toHaveLength(1);
    expect(await company.db.select().from(gstReminderLogs)).toMatchObject([{ status: 'sent', reason: null, attempts: 2 }]);
  }));

  it('does not send a late seven-day email after its day has passed', () => withCompany(async (company) => {
    await remind(company, createUnavailableInvoiceMailer(), SEVEN_DAYS);
    const { mails, mailer } = recorder();
    await remind(company, mailer, minutesAfter(SEVEN_DAYS, 1440));
    expect(mails).toHaveLength(0);
  }));

  it('backs off a provider failure, reuses the delivery key, and keeps other recipients going', () => withCompany(async (company) => {
    const accountant = await company.join('accountant');
    let broken = true; const keys: string[] = [];
    const { mails, mailer } = recorder((mail) => {
      if (mail.to !== accountant.email) return;
      keys.push(mail.deliveryKey);
      if (broken) throw apiError(502, 'email_failed', 'Failed to send email');
    });
    expect(await remind(company, mailer, SEVEN_DAYS)).toMatchObject({ sent: 1, failed: 1 });
    broken = false;
    await remind(company, mailer, minutesAfter(SEVEN_DAYS, 1));
    expect(keys).toHaveLength(1);
    await remind(company, mailer, minutesAfter(SEVEN_DAYS, 15));
    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(1);
    expect(mails.map((mail) => mail.to).sort()).toEqual([company.owner.email, accountant.email].sort());
  }));

  it('asks people to confirm a due date outside the published holiday calendar', () => withCompany(async (company) => {
    const { mails, mailer } = recorder();
    const { periods } = await company.owner.request<GstPeriodsResponse>('/api/tax/gst-periods?asOf=2053-03-01');
    const period = periods.find((row) => row.periodEnd === '2053-02-28')!;
    expect(period.dueDateRequiresConfirmation).toBe(true);
    await remind(company, mailer, new Date(Date.parse(`${period.dueDate}T00:00:00Z`) - 7 * 86_400_000));
    expect(mails).toHaveLength(1);
    expect(mails[0]?.dueDateRequiresConfirmation).toBe(true);
  }, { registeredFrom: '2053-01-01' }));

  it('sends nothing and warns when unsubscribe links cannot be signed', () => withCompany(async (company) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const { mails, mailer } = recorder();
      expect(await remind(company, mailer, SEVEN_DAYS, null)).toMatchObject({ sent: 0, nextRunAt: minutesAfter(SEVEN_DAYS, 15).getTime() });
      expect(mails).toHaveLength(0);
      expect(await company.db.select().from(gstReminderLogs)).toHaveLength(0);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('gst_reminders_not_sent'));
    } finally { warn.mockRestore(); }
  }));
});

describe('GST reminder scheduling', () => {
  it('wakes at 9am local time on the next reminder day, and at least daily', () => withCompany(async (company) => {
    expect(await nextGstReminderRunAt(company.db, company.organisationId, new Date('2026-11-22T12:00:00Z'))).toBe(Date.parse('2026-11-22T20:00:00Z'));
    const quiet = new Date('2026-11-24T00:00:00Z');
    expect(await nextGstReminderRunAt(company.db, company.organisationId, quiet)).toBe(quiet.getTime() + 86_400_000);
    await company.owner.request('/api/tax/gst-settings/reminders', 'PUT', { enabled: false });
    expect(await nextGstReminderRunAt(company.db, company.organisationId, quiet)).toBeNull();
  }));

  it('schedules the alarm when GST settings are confirmed or reminders are turned on', async () => {
    const scheduleRecurringAlarm = vi.fn(async () => undefined);
    await withCompany(async (company) => {
      expect(scheduleRecurringAlarm).toHaveBeenCalledTimes(1);
      await company.owner.request('/api/tax/gst-settings/reminders', 'PUT', { enabled: false });
      expect(scheduleRecurringAlarm).toHaveBeenCalledTimes(1);
      await company.owner.request('/api/tax/gst-settings/reminders', 'PUT', { enabled: true });
      expect(scheduleRecurringAlarm).toHaveBeenCalledTimes(2);
    }, { deps: { scheduleRecurringAlarm } });
  });

  it('does not stop the other alarm jobs when the reminder job throws', () => withCompany(async (company) => {
    const other = vi.fn(async () => null);
    const result = await runOperationalJobs([
      other,
      async () => (await runGstReminders(company.db, company.organisationId, { mailer: recorder().mailer, secret: SECRET, appUrl: 'https://books.example.test', now: SEVEN_DAYS, recipients: async () => { throw new Error('identity unavailable'); } })).nextRunAt,
      other,
    ], SEVEN_DAYS.getTime());
    expect(other).toHaveBeenCalledTimes(2);
    expect(result.nextAlarmAt).toBe(minutesAfter(SEVEN_DAYS, 15).toISOString());
  }));
});

describe('GST reminder unsubscribe link', () => {
  const ref = { organisationId: '11111111-1111-4111-8111-111111111111', userId: '22222222-2222-4222-8222-222222222222' };

  it('accepts only an untouched token signed with the server secret', () => {
    const token = signGstReminderToken(SECRET, ref);
    expect(verifyGstReminderToken(SECRET, token)).toEqual(ref);
    expect(publicLedgerOrganisationId(`/api/public/gst-reminders/unsubscribe/${token}`)).toBe(ref.organisationId);
    const other = '33333333-3333-4333-8333-333333333333';
    const flipped = token.slice(0, -1) + (token.endsWith('0') ? '1' : '0');
    for (const bad of [token.replace(ref.userId, other), token.replace(ref.organisationId, other), token.replace('gst-reminder', 'invoice-reminder'), flipped, token.slice(0, -2), `${token}00`, '', 'nonsense']) {
      expect(verifyGstReminderToken(SECRET, bad), bad).toBeNull();
    }
    expect(verifyGstReminderToken('a different secret', token)).toBeNull();
    expect(gstReminderSecretFromEnv({})).toBeNull();
    expect(gstReminderSecretFromEnv({ BETTER_AUTH_SECRET: '  ' })).toBeNull();
  });

  it('opts one person out without a session, and only when they confirm', () => withCompany(async (company) => {
    const accountant = await company.join('accountant');
    const first = recorder();
    await remind(company, first.mailer, SEVEN_DAYS);
    const link = first.mails.find((mail) => mail.to === accountant.email)!.unsubscribeUrl;
    expect(link.startsWith('https://books.example.test/gst-reminders/unsubscribe/')).toBe(true);
    const path = `/api/public/gst-reminders/unsubscribe/${link.split('/').at(-1)}`;

    const looked = await company.app.request(path);
    expect(looked.status).toBe(200);
    expect(await looked.json()).toMatchObject({ optOut: false });
    expect(await accountant.request('/api/tax/gst-reminders/preference')).toMatchObject({ optOut: false });

    const confirmed = await company.app.request(path, { method: 'POST' });
    expect(await confirmed.json()).toMatchObject({ optOut: true });
    expect((await company.app.request(path, { method: 'POST' })).status).toBe(200);
    expect(await accountant.request('/api/tax/gst-reminders/preference')).toMatchObject({ optOut: true });

    const second = recorder();
    await remind(company, second.mailer, ONE_DAY);
    expect(second.mails.map((mail) => mail.to)).toEqual([company.owner.email]);

    const tampered = path.replace(accountant.id, company.owner.id);
    expect((await company.app.request(tampered, { method: 'POST' })).status).toBe(404);
    expect(await company.owner.request('/api/tax/gst-reminders/preference')).toMatchObject({ optOut: false });
  }));

  it('rejects every link when the server has no secret', () => withCompany(async (company) => {
    const token = signGstReminderToken(SECRET, { organisationId: company.organisationId, userId: company.owner.id });
    expect((await company.app.request(`/api/public/gst-reminders/unsubscribe/${token}`, { method: 'POST' })).status).toBe(404);
    expect(await company.owner.request('/api/tax/gst-settings/reminders')).toMatchObject({ enabled: true, emailAvailable: false });
  }, { deps: { gstReminderSecret: '' } }));
});
