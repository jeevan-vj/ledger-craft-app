import {
  gstReturnReviewSchema,
  gstReviewSettingsSchema,
  type GstReturnAuditAction,
  type GstReturnReview,
  type GstReviewSettings,
  type GstReviewStatus,
  type TaxReturnDto,
} from '@ledgercraft/contracts';
import { HTTPException } from 'hono/http-exception';
import type { Database } from '../../db/client';
import { apiError } from '../../http-error';
import { withOrganisationTx, type OrganisationContext } from '../auth/bind-organisation';
import { preparationForStoredGst } from './gst-return-validation';
import * as repo from './tax.repository';
import { GST_SYSTEM_ACTOR, gstWorkflowSettingsInTx, listReturnAuditEvents, saveGstWorkflowSettings, transitionReview } from './gst-workflow.repository';

/** Same people who may turn on other organisation-wide accounting controls. An accountant cannot. */
const MANAGERS = ['owner', 'admin'];
const REVIEWERS = ['owner', 'admin', 'accountant'];
/** Everyone with banking.write, the permission that saves and files GST returns. */
const PREPARERS = REVIEWERS;

const STALE_MESSAGE = 'The books changed after this draft was prepared. Prepare a new draft from the current books, then send that one for review.';

export async function gstReviewSettingsForUser(db: Database, userId: string): Promise<GstReviewSettings> {
  return withOrganisationTx(db, userId, async (tx, ctx) => reviewSettings(tx, ctx.organisationId));
}

async function reviewSettings(tx: Database, organisationId: string): Promise<GstReviewSettings> {
  const { requireAccountantReview } = await gstWorkflowSettingsInTx(tx, organisationId);
  return gstReviewSettingsSchema.parse({ requireAccountantReview });
}

export async function updateGstReviewSettingsForUser(db: Database, userId: string, input: GstReviewSettings): Promise<GstReviewSettings> {
  return withOrganisationTx(db, userId, async (tx, ctx) => {
    if (!MANAGERS.includes(ctx.role)) throw apiError(403, 'FORBIDDEN', 'Only an owner or admin can change the GST review setting.');
    await saveGstWorkflowSettings(tx, ctx, { requireAccountantReview: input.requireAccountantReview });
    return reviewSettings(tx, ctx.organisationId);
  });
}

/** Recalculates from the books with the draft's own settings. The saved snapshot is never rewritten. */
async function booksMatchSnapshot(tx: Database, ctx: OrganisationContext, row: TaxReturnDto): Promise<boolean> {
  const recorded = row.returnData?.gstCalculation?.fingerprint;
  if (!recorded) return false;
  try {
    return (await preparationForStoredGst(tx, ctx, row)).calculation?.fingerprint === recorded;
  } catch (error) {
    // A calculation the engine now refuses is no longer the one that was approved.
    if (error instanceof HTTPException) return false;
    throw error;
  }
}

/**
 * An approval covers one set of figures. Checking the source fingerprint whenever a
 * return is read or filed catches every kind of source change (invoice, bill, payment,
 * journal, correction) without a hook in each of those modules.
 */
export async function withCurrentReview(tx: Database, ctx: OrganisationContext, row: TaxReturnDto): Promise<TaxReturnDto> {
  if (row.returnType !== 'GST' || row.status !== 'draft' || row.reviewStatus !== 'approved') return row;
  if (await booksMatchSnapshot(tx, ctx, row)) return row;
  await transitionReview(tx, ctx.organisationId, row.id, { from: ['approved'], to: 'prepared', action: 'approval_invalidated', actorId: GST_SYSTEM_ACTOR, note: 'The books changed after approval.' });
  return await repo.getReturn(tx, ctx.organisationId, row.id) ?? row;
}

/** Runs before the filing transaction, which rolls back on refusal and would lose the invalidation. */
export async function refreshReviewForUser(db: Database, userId: string, id: string): Promise<void> {
  await withOrganisationTx(db, userId, async (tx, ctx) => {
    if (!(await reviewSettings(tx, ctx.organisationId)).requireAccountantReview) return;
    const row = await repo.getReturn(tx, ctx.organisationId, id);
    if (row) await withCurrentReview(tx, ctx, row);
  });
}

export async function assertReviewApproved(tx: Database, organisationId: string, row: TaxReturnDto): Promise<void> {
  if (row.reviewStatus === 'approved' || !(await reviewSettings(tx, organisationId)).requireAccountantReview) return;
  throw apiError(409, 'GST_REVIEW_REQUIRED', 'This company requires a review before filing is recorded. Send this return for review and have an accountant, owner or admin approve it first.');
}

async function requireGstReturn(tx: Database, organisationId: string, id: string): Promise<TaxReturnDto> {
  const row = await repo.getReturn(tx, organisationId, id);
  if (!row) throw new HTTPException(404, { message: 'Tax return not found' });
  if (row.returnType !== 'GST') throw apiError(422, 'GST_RETURN_REQUIRED', 'Only a GST return can be reviewed.');
  return row;
}

async function presentReview(tx: Database, ctx: OrganisationContext, id: string): Promise<GstReturnReview> {
  const row = await withCurrentReview(tx, ctx, await requireGstReturn(tx, ctx.organisationId, id));
  const { requireAccountantReview: required } = await reviewSettings(tx, ctx.organisationId);
  const state = row.status === 'submitted' || row.status === 'approved' ? 'filed' : row.reviewStatus ?? 'prepared';
  const active = required && row.status === 'draft' && Boolean(row.returnData?.gstCalculation);
  const reviewer = active && REVIEWERS.includes(ctx.role);
  const events = await listReturnAuditEvents(tx, ctx.organisationId, id);
  return gstReturnReviewSchema.parse({
    taxReturnId: row.id, required, state,
    canSend: active && state === 'prepared' && PREPARERS.includes(ctx.role),
    canApprove: reviewer && state === 'sent_for_review',
    canReturn: reviewer && (state === 'sent_for_review' || state === 'approved'),
    events: events.map(({ event, actorName }) => ({
      id: event.id, action: event.action,
      actorId: event.actorId === GST_SYSTEM_ACTOR ? null : event.actorId,
      actorName: actorName ?? null, note: event.reason || null, createdAt: event.createdAt.toISOString(),
    })),
  });
}

export async function gstReturnReviewForUser(db: Database, userId: string, id: string): Promise<GstReturnReview> {
  return withOrganisationTx(db, userId, (tx, ctx) => presentReview(tx, ctx, id));
}

type Move = { roles: string[]; denied: string; from: GstReviewStatus[]; to: GstReviewStatus; action: GstReturnAuditAction; conflict: string; needsCurrentBooks: boolean };
const moves = {
  send: { roles: PREPARERS, denied: 'Only an owner, admin or accountant can send a GST return for review.', from: ['prepared'], to: 'sent_for_review', action: 'send_for_review', conflict: 'Only a prepared draft can be sent for review.', needsCurrentBooks: true },
  approve: { roles: REVIEWERS, denied: 'Only an accountant, owner or admin can approve a GST return.', from: ['sent_for_review'], to: 'approved', action: 'approve', conflict: 'Only a return that was sent for review can be approved.', needsCurrentBooks: true },
  return: { roles: REVIEWERS, denied: 'Only an accountant, owner or admin can return a GST return.', from: ['sent_for_review', 'approved'], to: 'prepared', action: 'return_to_prepared', conflict: 'Only a return in review or already approved can be returned.', needsCurrentBooks: false },
} satisfies Record<string, Move>;

export async function moveGstReviewForUser(db: Database, userId: string, id: string, kind: keyof typeof moves, note?: string): Promise<GstReturnReview> {
  const move: Move = moves[kind];
  return withOrganisationTx(db, userId, async (tx, ctx) => {
    if (!move.roles.includes(ctx.role)) throw apiError(403, 'FORBIDDEN', move.denied);
    const row = await requireGstReturn(tx, ctx.organisationId, id);
    if (!(await reviewSettings(tx, ctx.organisationId)).requireAccountantReview) throw apiError(409, 'GST_REVIEW_DISABLED', 'Accountant review is off for this company. An owner or admin can turn it on in GST settings.');
    if (row.status !== 'draft') throw apiError(409, 'GST_REVIEW_STATE_INVALID', 'This GST return is already recorded as filed.');
    if (!row.reviewStatus || !move.from.includes(row.reviewStatus)) throw apiError(409, 'GST_REVIEW_STATE_INVALID', move.conflict);
    if (move.needsCurrentBooks) {
      if (!row.returnData?.gstCalculation) throw apiError(409, 'GST_SNAPSHOT_REQUIRED', 'This legacy GST draft has no source snapshot. Prepare a new draft, then send that one for review.');
      if (!await booksMatchSnapshot(tx, ctx, row)) throw apiError(409, 'GST_CALCULATION_STALE', STALE_MESSAGE);
    }
    const moved = await transitionReview(tx, ctx.organisationId, id, { from: move.from, to: move.to, action: move.action, actorId: ctx.userId, ...(note ? { note } : {}) });
    if (!moved) throw apiError(409, 'GST_REVIEW_STATE_INVALID', move.conflict);
    return presentReview(tx, ctx, id);
  });
}
