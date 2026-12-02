import { describe, expect, it } from 'vitest';
import { friendlyApiText, isSchemaDiagnostic } from './apiErrorCopy';

describe('friendly API copy', () => {
  it('hides schema diagnostics from validation failures', () => {
    expect(isSchemaDiagnostic('theme.background: Required')).toBe(true);
    expect(friendlyApiText({
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'theme.background: Required',
      requestId: 'req_abc123',
    })).toBe(
      "Something in your details didn't save. Please try again, and contact support if it keeps happening. Ref: req_abc123",
    );
  });

  it('uses a plain server message for 5xx responses', () => {
    expect(friendlyApiText({
      status: 503,
      code: 'SERVICE_UNAVAILABLE',
      message: 'Service temporarily unavailable. Please try again later.',
      requestId: 'req_down',
    })).toBe('Something went wrong on our side. Ref: req_down');
  });

  it('keeps a product message for a known user-facing code', () => {
    expect(friendlyApiText({
      status: 400,
      code: 'customer_email_required',
      message: 'Add an email to this customer',
      requestId: 'req_mail',
    })).toBe('Add an email to this customer. Ref: req_mail');
    expect(friendlyApiText({
      status: 409,
      code: 'HTTP_ERROR',
      message: 'Only draft bills can be edited',
    })).toBe('Only draft bills can be edited.');
  });

  it('replaces a written validation error with the same plain message', () => {
    expect(friendlyApiText({
      status: 400,
      code: 'VALIDATION_ERROR',
      message: "Discount can't exceed the subtotal",
    })).toBe("Something in your details didn't save. Please try again, and contact support if it keeps happening.");
  });

  it('keeps the inactive share-link message', () => {
    expect(friendlyApiText({
      status: 410,
      code: 'SHARE_INACTIVE',
      message: 'This link is no longer active',
      requestId: 'req_share',
    })).toBe('This link is no longer active. Ref: req_share');
  });

  it('keeps the GST filing-settings message so the sender can open settings', () => {
    expect(friendlyApiText({
      status: 422,
      code: 'GST_FILING_SETTINGS_REQUIRED',
      message: 'Save the IRD accounting basis, filing frequency and period-ending month in GST settings before sending this tax invoice. Drafts can still be edited.',
      requestId: 'req_gst',
    })).toBe('Save the IRD accounting basis, filing frequency and period-ending month in GST settings before sending this tax invoice. Drafts can still be edited. Ref: req_gst');
  });

  it('keeps the filed GST period message so the person can correct or reopen it', () => {
    expect(friendlyApiText({
      status: 409,
      code: 'GST_PERIOD_FILED',
      message: 'This date falls in the filed GST period 2026-09-01 to 2026-10-31. Record a correction in the next open period, or ask an owner or admin to reopen the period.',
      requestId: 'req_gst_lock',
    })).toBe('This date falls in the filed GST period 2026-09-01 to 2026-10-31. Record a correction in the next open period, or ask an owner or admin to reopen the period. Ref: req_gst_lock');
  });

  it('keeps the server sentence when an open GST period cannot be recorded as filed', () => {
    expect(friendlyApiText({
      status: 422,
      code: 'GST_PERIOD_NOT_ENDED',
      message: 'Only a completed taxable period can be recorded as filed. Save this calculation as a draft until the period has ended.',
      requestId: 'req_1be2459d-ca2e-4664-aff2-bf0becdeb445',
    })).toBe('Only a completed taxable period can be recorded as filed. Save this calculation as a draft until the period has ended. Ref: req_1be2459d-ca2e-4664-aff2-bf0becdeb445');
  });

  it('keeps the myIR amendment guidance for an over-limit GST correction', () => {
    expect(friendlyApiText({
      status: 422,
      code: 'GST_CORRECTION_OVER_LIMIT',
      message: 'Amend the original return in myIR instead of carrying this correction forward.',
      requestId: 'req_gst_correction',
    })).toBe('Amend the original return in myIR instead of carrying this correction forward. Ref: req_gst_correction');
  });

  it('keeps the actionable email-unavailable message', () => {
    expect(friendlyApiText({
      status: 503,
      code: 'EMAIL_UNAVAILABLE',
      message: 'Email delivery is unavailable. Download or share the invoice instead.',
    })).toBe('Email delivery is unavailable. Download or share the invoice instead.');
  });
});
