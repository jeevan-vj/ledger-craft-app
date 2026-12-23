import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Database } from '../../db/client';
import { organisationMemberships, organisations, users } from '../../db/schema/identity';
import { organisationLocalizationSettings } from '../../db/schema/currency';
import { gstReminderLogs, gstReminderOptOuts } from '../../db/schema/tax';
import { DEFAULT_ORGANISATION_TIMEZONE } from '../accounting/organisation-date';

/** The owner, plus any accountant who accepted an invitation. */
export const GST_REMINDER_ROLES = ['owner', 'accountant'];

export type GstReminderRecipient = { userId: string; email: string };

/** Production asks the Identity object, which holds current memberships and email addresses. */
export async function gstReminderRecipients(db: Database, organisationId: string): Promise<GstReminderRecipient[]> {
  return db.select({ userId: users.id, email: users.email }).from(organisationMemberships)
    .innerJoin(users, eq(users.id, organisationMemberships.userId))
    .innerJoin(organisations, eq(organisations.id, organisationMemberships.organisationId))
    .where(and(eq(organisations.id, organisationId), isNull(organisations.archivedAt), isNull(organisationMemberships.removedAt), inArray(organisationMemberships.role, GST_REMINDER_ROLES)))
    .orderBy(users.id);
}

export async function organisationTimeZone(tx: Database, organisationId: string): Promise<string> {
  const [row] = await tx.select({ timezone: organisationLocalizationSettings.timezone }).from(organisationLocalizationSettings)
    .where(eq(organisationLocalizationSettings.organisationId, organisationId)).limit(1);
  return row?.timezone ?? DEFAULT_ORGANISATION_TIMEZONE;
}

export async function organisationName(tx: Database, organisationId: string): Promise<string | undefined> {
  const [row] = await tx.select({ name: organisations.name }).from(organisations).where(and(eq(organisations.id, organisationId), isNull(organisations.archivedAt)));
  return row?.name;
}

export async function hasOptedOut(tx: Database, organisationId: string, userId: string): Promise<boolean> {
  const [row] = await tx.select({ optOut: gstReminderOptOuts.optOut }).from(gstReminderOptOuts)
    .where(and(eq(gstReminderOptOuts.organisationId, organisationId), eq(gstReminderOptOuts.userId, userId)));
  return row?.optOut ?? false;
}

export async function saveOptOut(tx: Database, organisationId: string, userId: string, optOut: boolean): Promise<void> {
  const updatedAt = new Date();
  await tx.insert(gstReminderOptOuts).values({ organisationId, userId, optOut, updatedAt })
    .onConflictDoUpdate({ target: [gstReminderOptOuts.organisationId, gstReminderOptOuts.userId], set: { optOut, updatedAt } });
}

export type GstReminderKey = { organisationId: string; periodStart: string; periodEnd: string; offsetDays: number; recipientUserId: string };

/** Provider failures wait before another call. A missing mailer costs nothing to check again. */
const PROVIDER_RETRY_MS = 10 * 60_000;

/**
 * Claims one delivery before any I/O. A new row or a failed row can be claimed; a sent,
 * skipped or in-flight row cannot. An uncertain 'sending' row is left for a person,
 * as in reminder_logs, rather than risking a second email.
 */
export async function claimReminder(tx: Database, key: GstReminderKey, dueDate: string, now: Date): Promise<string | undefined> {
  const [inserted] = await tx.insert(gstReminderLogs).values({ ...key, dueDate, status: 'sending', attempts: 1, lastAttemptAt: now, createdAt: now }).onConflictDoNothing().returning({ id: gstReminderLogs.id });
  if (inserted) return inserted.id;
  const [existing] = await tx.select().from(gstReminderLogs).where(and(
    eq(gstReminderLogs.organisationId, key.organisationId),
    eq(gstReminderLogs.periodStart, key.periodStart),
    eq(gstReminderLogs.periodEnd, key.periodEnd),
    eq(gstReminderLogs.offsetDays, key.offsetDays),
    eq(gstReminderLogs.recipientUserId, key.recipientUserId),
  ));
  if (existing?.status !== 'failed') return undefined;
  if (existing.reason === 'email_delivery_failed' && now.getTime() - existing.lastAttemptAt.getTime() < PROVIDER_RETRY_MS) return undefined;
  const [retried] = await tx.update(gstReminderLogs)
    .set({ status: 'sending', reason: null, attempts: sql`${gstReminderLogs.attempts} + 1`, lastAttemptAt: now })
    .where(and(eq(gstReminderLogs.id, existing.id), eq(gstReminderLogs.status, 'failed'))).returning({ id: gstReminderLogs.id });
  return retried?.id;
}

export async function finishReminder(db: Database, organisationId: string, id: string, status: 'sent' | 'skipped' | 'failed', reason: string | null, now: Date): Promise<void> {
  await db.update(gstReminderLogs).set({ status, reason, sentAt: status === 'sent' ? now : null })
    .where(and(eq(gstReminderLogs.organisationId, organisationId), eq(gstReminderLogs.id, id)));
}
