import { z } from 'zod';

/** Stored review state of a draft GST return. Separate from the filing `status`. */
export const gstReviewStatusSchema = z.enum(['prepared', 'sent_for_review', 'approved']);
/** What a person sees: a recorded filing ends the review flow. */
export const gstReviewStateSchema = z.enum(['prepared', 'sent_for_review', 'approved', 'filed']);

export const gstReviewSettingsSchema = z.object({ requireAccountantReview: z.boolean() }).strict();
export const updateGstReviewSettingsRequestSchema = gstReviewSettingsSchema;

const note = z.string().trim().max(500);
export const gstReviewNoteRequestSchema = z.object({ note: note.optional() }).strict();
/** Returning work needs an explanation for the person who prepared it. */
export const returnGstReviewRequestSchema = z.object({ note: note.min(1, 'Say what needs to change.') }).strict();

export const gstReturnAuditActionSchema = z.enum(['reopen', 'send_for_review', 'approve', 'return_to_prepared', 'approval_invalidated']);
export const gstReturnAuditEventSchema = z.object({
  id: z.string().min(1),
  action: gstReturnAuditActionSchema,
  /** Null when the system made the change, for example after the books moved. */
  actorId: z.string().nullable(),
  actorName: z.string().nullable(),
  note: z.string().nullable(),
  createdAt: z.string().datetime(),
}).strict();

export const gstReturnReviewSchema = z.object({
  taxReturnId: z.string().uuid(),
  required: z.boolean(),
  state: gstReviewStateSchema,
  canSend: z.boolean(),
  canApprove: z.boolean(),
  canReturn: z.boolean(),
  events: z.array(gstReturnAuditEventSchema),
}).strict();

export type GstReviewStatus = z.infer<typeof gstReviewStatusSchema>;
export type GstReviewState = z.infer<typeof gstReviewStateSchema>;
export type GstReviewSettings = z.infer<typeof gstReviewSettingsSchema>;
export type GstReviewNoteRequest = z.infer<typeof gstReviewNoteRequestSchema>;
export type ReturnGstReviewRequest = z.infer<typeof returnGstReviewRequestSchema>;
export type GstReturnAuditAction = z.infer<typeof gstReturnAuditActionSchema>;
export type GstReturnAuditEvent = z.infer<typeof gstReturnAuditEventSchema>;
export type GstReturnReview = z.infer<typeof gstReturnReviewSchema>;

export const GST_REVIEW_STATE_LABELS: Record<GstReviewState, string> = {
  prepared: 'Prepared',
  sent_for_review: 'Sent for review',
  approved: 'Approved',
  filed: 'Filed',
};
export const GST_AUDIT_ACTION_LABELS: Record<GstReturnAuditAction, string> = {
  reopen: 'Filed period reopened',
  send_for_review: 'Sent for review',
  approve: 'Approved',
  return_to_prepared: 'Returned to prepared',
  approval_invalidated: 'Approval removed because the books changed',
};
