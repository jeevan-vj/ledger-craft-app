import { describe, expect, it } from 'vitest';
import {
  GST_AUDIT_ACTION_LABELS, GST_REMINDER_OFFSETS, GST_REVIEW_STATE_LABELS,
  gstReminderPreferenceRequestSchema, gstReturnAuditActionSchema, gstReturnReviewSchema, gstReviewNoteRequestSchema, gstReviewStateSchema, gstReviewStatusSchema,
  returnGstReviewRequestSchema, taxReturnSchema, updateGstReminderSettingsRequestSchema, updateGstReviewSettingsRequestSchema,
} from './index';

const id = '11111111-1111-4111-8111-111111111111';
const record = { id, periodStart: '2026-09-01', periodEnd: '2026-10-31', returnType: 'GST', totalSales: '0.00', totalPurchases: '0.00', gstOnSales: '0.00', gstOnPurchases: '0.00', netGst: '0.00', status: 'draft', submittedAt: null, irdReference: null, returnData: null, createdAt: 'now', updatedAt: 'now' };

describe('GST review contracts', () => {
  it('keeps the review state apart from the filing status', () => {
    expect(gstReviewStatusSchema.safeParse('filed').success).toBe(false);
    expect(taxReturnSchema.parse({ ...record, reviewStatus: 'approved' })).toMatchObject({ status: 'draft', reviewStatus: 'approved' });
    expect(taxReturnSchema.parse(record).reviewStatus).toBeUndefined();
    expect(taxReturnSchema.safeParse({ ...record, reviewStatus: 'submitted' }).success).toBe(false);
  });

  it('refuses an organisation id or any other extra field in a request', () => {
    for (const [schema, value] of [
      [updateGstReviewSettingsRequestSchema, { requireAccountantReview: true }],
      [updateGstReminderSettingsRequestSchema, { enabled: true }],
      [gstReminderPreferenceRequestSchema, { optOut: true }],
      [gstReviewNoteRequestSchema, { note: 'Fine' }],
      [returnGstReviewRequestSchema, { note: 'Fix' }],
    ] as const) {
      expect(schema.safeParse(value).success).toBe(true);
      expect(schema.safeParse({ ...value, organisationId: id }).success).toBe(false);
    }
  });

  it('needs a reason to return work but not to send or approve it', () => {
    expect(gstReviewNoteRequestSchema.parse({})).toEqual({});
    expect(returnGstReviewRequestSchema.safeParse({}).success).toBe(false);
    expect(returnGstReviewRequestSchema.safeParse({ note: '   ' }).success).toBe(false);
    expect(returnGstReviewRequestSchema.parse({ note: ' Fix it ' })).toEqual({ note: 'Fix it' });
    expect(gstReviewNoteRequestSchema.safeParse({ note: 'x'.repeat(501) }).success).toBe(false);
  });

  it('allows a system event with no actor, and labels every state and action', () => {
    const review = { taxReturnId: id, required: true, state: 'prepared', canSend: true, canApprove: false, canReturn: false, events: [{ id: 'event', action: 'approval_invalidated', actorId: null, actorName: null, note: null, createdAt: '2026-12-23T00:00:00.000Z' }] };
    expect(gstReturnReviewSchema.parse(review)).toEqual(review);
    expect(Object.keys(GST_REVIEW_STATE_LABELS).sort()).toEqual([...gstReviewStateSchema.options].sort());
    expect(Object.keys(GST_AUDIT_ACTION_LABELS).sort()).toEqual([...gstReturnAuditActionSchema.options].sort());
    expect(GST_REMINDER_OFFSETS).toEqual([7, 1]);
  });
});
