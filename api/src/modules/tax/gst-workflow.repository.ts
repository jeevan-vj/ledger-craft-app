import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import type { GstReturnAuditAction, GstReviewStatus } from '@ledgercraft/contracts';
import type { Database } from '../../db/client';
import { users } from '../../db/schema/identity';
import { gstReturnAuditEvents, gstWorkflowSettings, taxReturns } from '../../db/schema/tax';

/** Audit actor for changes nobody asked for, such as an approval removed because the books moved. */
export const GST_SYSTEM_ACTOR = 'system';

export type GstWorkflowSettings = { requireAccountantReview: boolean; remindersEnabled: boolean };
/** Review is opt-in. Reminders are on until an owner or admin turns them off. */
export const DEFAULT_GST_WORKFLOW: GstWorkflowSettings = { requireAccountantReview: false, remindersEnabled: true };

export async function gstWorkflowSettingsInTx(tx: Database, organisationId: string): Promise<GstWorkflowSettings> {
  const [row] = await tx.select({ requireAccountantReview: gstWorkflowSettings.requireAccountantReview, remindersEnabled: gstWorkflowSettings.remindersEnabled })
    .from(gstWorkflowSettings).where(eq(gstWorkflowSettings.organisationId, organisationId));
  return row ?? DEFAULT_GST_WORKFLOW;
}

export async function saveGstWorkflowSettings(tx: Database, ctx: { organisationId: string; userId: string }, patch: Partial<GstWorkflowSettings>): Promise<GstWorkflowSettings> {
  const audit = { updatedBy: ctx.userId, updatedAt: new Date() };
  await tx.insert(gstWorkflowSettings).values({ organisationId: ctx.organisationId, ...DEFAULT_GST_WORKFLOW, ...patch, ...audit })
    .onConflictDoUpdate({ target: gstWorkflowSettings.organisationId, set: { ...patch, ...audit } });
  return gstWorkflowSettingsInTx(tx, ctx.organisationId);
}

/** Moves a draft GST return only from one of the expected states, and records who did it. */
export async function transitionReview(
  tx: Database,
  organisationId: string,
  id: string,
  change: { from: GstReviewStatus[]; to: GstReviewStatus; action: GstReturnAuditAction; actorId: string; note?: string },
): Promise<boolean> {
  // updatedAt stays as it is. The periods view opens the most recently updated draft, and a
  // review of an old draft must not push it ahead of the replacement someone has since prepared.
  const moved = await tx.update(taxReturns).set({ reviewStatus: change.to }).where(and(
    eq(taxReturns.id, id),
    eq(taxReturns.organisationId, organisationId),
    eq(taxReturns.returnType, 'GST'),
    eq(taxReturns.status, 'draft'),
    isNull(taxReturns.supersededAt),
    inArray(taxReturns.reviewStatus, change.from),
  )).returning({ id: taxReturns.id });
  if (!moved.length) return false;
  await tx.insert(gstReturnAuditEvents).values({ organisationId, taxReturnId: id, actorId: change.actorId, action: change.action, reason: change.note ?? '', createdAt: new Date() });
  return true;
}

export async function listReturnAuditEvents(tx: Database, organisationId: string, taxReturnId: string) {
  return tx.select({ event: gstReturnAuditEvents, actorName: users.name }).from(gstReturnAuditEvents)
    .leftJoin(users, eq(users.id, gstReturnAuditEvents.actorId))
    .where(and(eq(gstReturnAuditEvents.organisationId, organisationId), eq(gstReturnAuditEvents.taxReturnId, taxReturnId)))
    .orderBy(asc(gstReturnAuditEvents.createdAt));
}
