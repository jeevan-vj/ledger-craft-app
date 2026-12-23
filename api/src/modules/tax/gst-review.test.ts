import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { GstPeriodsResponse, GstReturnReview, TaxReturnDto, TaxReturnListResponse } from '@ledgercraft/contracts';
import { taxReturns } from '../../db/schema/tax';
import { withTestDb } from '../../test/harness';
import { gstCompany, PERIOD } from './gst-workflow.test-helper';

type Company = Awaited<ReturnType<typeof gstCompany>>;
type Failure = { error: { code: string; message: string } };
const filing = { irdReference: 'MYIR-SEP-OCT-2026' };

async function withCompany(run: (company: Company) => Promise<void>) {
  await withTestDb(async () => {
    const company = await gstCompany();
    try { await run(company); } finally { await company.sql.end(); }
  });
}
const turnOn = (company: Company) => company.owner.request('/api/tax/gst-settings/review', 'PUT', { requireAccountantReview: true });

describe('GST review setting', () => {
  it('is off by default and leaves filing exactly as it was', () => withCompany(async (company) => {
    expect(await company.owner.request('/api/tax/gst-settings/review')).toEqual({ requireAccountantReview: false });
    await company.invoice('2026-10-15');
    const draft = await company.draft();
    expect(draft.reviewStatus).toBe('prepared');
    const review = await company.owner.request<GstReturnReview>(`/api/tax-returns/${draft.id}/review`);
    expect(review).toMatchObject({ required: false, state: 'prepared', canSend: false, canApprove: false, canReturn: false, events: [] });
    expect((await company.owner.request<Failure>(`/api/tax-returns/${draft.id}/review/send`, 'POST', {}, 409)).error.code).toBe('GST_REVIEW_DISABLED');
    const filed = await company.owner.request<TaxReturnDto>(`/api/tax-returns/${draft.id}/file`, 'POST', filing);
    expect(filed).toMatchObject({ status: 'submitted', irdReference: filing.irdReference, netGst: draft.netGst });
  }));

  it('can be changed by an owner or admin only', () => withCompany(async (company) => {
    const admin = await company.join('admin');
    for (const role of ['accountant', 'member', 'read_only'] as const) {
      const person = await company.join(role);
      await person.request('/api/tax/gst-settings/review', 'PUT', { requireAccountantReview: true }, 403);
      expect(await person.request('/api/tax/gst-settings/review')).toEqual({ requireAccountantReview: false });
    }
    expect(await admin.request('/api/tax/gst-settings/review', 'PUT', { requireAccountantReview: true })).toEqual({ requireAccountantReview: true });
    expect(await company.owner.request('/api/tax/gst-settings/review')).toEqual({ requireAccountantReview: true });
  }));

  it('does not reset the reminder switch, and an organisation id in the body is refused', () => withCompany(async (company) => {
    await company.owner.request('/api/tax/gst-settings/reminders', 'PUT', { enabled: false });
    await turnOn(company);
    expect(await company.owner.request('/api/tax/gst-settings/reminders')).toMatchObject({ enabled: false });
    const outsider = await company.person('Other owner');
    await outsider.request('/api/tax/gst-settings/review', 'PUT', { requireAccountantReview: false, organisationId: company.organisationId }, 400);
    expect(await outsider.request('/api/tax/gst-settings/review')).toEqual({ requireAccountantReview: false });
    expect(await company.owner.request('/api/tax/gst-settings/review')).toEqual({ requireAccountantReview: true });
  }));
});

describe('GST review flow', () => {
  it('refuses filing until an accountant approves, and records who did what', () => withCompany(async (company) => {
    const accountant = await company.join('accountant');
    await turnOn(company);
    await company.invoice('2026-10-15');
    const draft = await company.draft();
    const path = `/api/tax-returns/${draft.id}`;
    expect((await company.owner.request<Failure>(`${path}/file`, 'POST', filing, 409)).error.code).toBe('GST_REVIEW_REQUIRED');
    expect((await accountant.request<Failure>(`${path}/review/approve`, 'POST', {}, 409)).error.code).toBe('GST_REVIEW_STATE_INVALID');

    const sent = await company.owner.request<GstReturnReview>(`${path}/review/send`, 'POST', { note: 'Please check the October sale' });
    expect(sent).toMatchObject({ required: true, state: 'sent_for_review', canSend: false, canApprove: true });
    expect((await company.owner.request<Failure>(`${path}/file`, 'POST', filing, 409)).error.code).toBe('GST_REVIEW_REQUIRED');

    const approved = await accountant.request<GstReturnReview>(`${path}/review/approve`, 'POST', { note: 'Agrees to the ledger' });
    expect(approved.state).toBe('approved');
    expect(approved.events.map(({ action, actorId, actorName, note }) => ({ action, actorId, actorName, note }))).toEqual([
      { action: 'send_for_review', actorId: company.owner.id, actorName: 'Olive Owner', note: 'Please check the October sale' },
      { action: 'approve', actorId: accountant.id, actorName: 'accountant person', note: 'Agrees to the ledger' },
    ]);
    expect(Math.abs(Date.now() - Date.parse(approved.events[1]!.createdAt))).toBeLessThan(60_000);

    // Approval is not a filing: the period stays open until the myIR reference is recorded.
    expect(await company.owner.request<TaxReturnDto>(path)).toMatchObject({ status: 'draft', reviewStatus: 'approved' });
    const filed = await company.owner.request<TaxReturnDto>(`${path}/file`, 'POST', filing);
    expect(filed).toMatchObject({ status: 'submitted', netGst: draft.netGst, returnData: { gstCalculation: { fingerprint: draft.returnData!.gstCalculation!.fingerprint } } });
    expect(await company.owner.request<GstReturnReview>(`${path}/review`)).toMatchObject({ state: 'filed', canSend: false, canApprove: false, canReturn: false });
    await accountant.request(`${path}/review/return`, 'POST', { note: 'Too late' }, 409);
  }));

  it('lets an owner and an admin approve, and gives member and read-only 403', () => withCompany(async (company) => {
    const admin = await company.join('admin');
    const blocked = [await company.join('member'), await company.join('read_only')];
    await turnOn(company);
    await company.invoice('2026-10-15');
    for (const approver of [company.owner, admin]) {
      const draft = await company.draft();
      const path = `/api/tax-returns/${draft.id}/review`;
      for (const person of blocked) await person.request(`${path}/send`, 'POST', {}, 403);
      await company.owner.request(`${path}/send`, 'POST', {});
      for (const person of blocked) {
        await person.request(`${path}/approve`, 'POST', {}, 403);
        await person.request(`${path}/return`, 'POST', { note: 'No' }, 403);
        expect(await person.request<GstReturnReview>(path)).toMatchObject({ state: 'sent_for_review', canApprove: false, canReturn: false });
      }
      expect((await approver.request<GstReturnReview>(`${path}/approve`, 'POST', {})).state).toBe('approved');
    }
  }));

  it('returns work with a required note, after which it can be sent again', () => withCompany(async (company) => {
    const accountant = await company.join('accountant');
    await turnOn(company);
    await company.invoice('2026-10-15');
    const path = `/api/tax-returns/${(await company.draft()).id}/review`;
    await company.owner.request(`${path}/send`, 'POST', {});
    await accountant.request(`${path}/return`, 'POST', {}, 400);
    await accountant.request(`${path}/return`, 'POST', { note: '   ' }, 400);
    const returned = await accountant.request<GstReturnReview>(`${path}/return`, 'POST', { note: 'Add the fuel receipts' });
    expect(returned).toMatchObject({ state: 'prepared', canSend: true });
    expect(returned.events.at(-1)).toMatchObject({ action: 'return_to_prepared', note: 'Add the fuel receipts' });
    await company.owner.request(`${path}/send`, 'POST', {});
    await accountant.request(`${path}/approve`, 'POST', {});
    expect((await accountant.request<GstReturnReview>(`${path}/return`, 'POST', { note: 'Found another bill' })).state).toBe('prepared');
  }));

  it('removes approval when the books change in the open period', () => withCompany(async (company) => {
    await turnOn(company);
    await company.invoice('2026-10-15');
    const draft = await company.draft();
    // Row timestamps have one-second precision, so make this draft clearly the older one.
    await company.db.update(taxReturns).set({ updatedAt: new Date(Date.now() - 60_000) }).where(eq(taxReturns.id, draft.id));
    const path = `/api/tax-returns/${draft.id}`;
    await company.owner.request(`${path}/review/send`, 'POST', {});
    await company.owner.request(`${path}/review/approve`, 'POST', {});

    // Activity outside the period does not disturb the approval.
    await company.invoice('2026-11-05');
    expect((await company.owner.request<TaxReturnDto>(path)).reviewStatus).toBe('approved');

    await company.invoice('2026-10-20');
    const replacement = await company.draft();
    // Filing is the first read of the old draft after the change, so it must catch it alone.
    expect((await company.owner.request<Failure>(`${path}/file`, 'POST', filing, 409)).error.code).toBe('GST_REVIEW_REQUIRED');
    const list = await company.owner.request<TaxReturnListResponse>('/api/tax-returns');
    const current = list.taxReturns.find((row) => row.id === draft.id)!;
    expect(current).toMatchObject({ status: 'draft', reviewStatus: 'prepared', netGst: draft.netGst });
    const review = await company.owner.request<GstReturnReview>(`${path}/review`);
    expect(review.events.filter((event) => event.action === 'approval_invalidated')).toHaveLength(1);
    expect(review.events.at(-1)).toMatchObject({ action: 'approval_invalidated', actorId: null, actorName: null });
    expect((await company.owner.request<Failure>(`${path}/review/send`, 'POST', {}, 409)).error.code).toBe('GST_CALCULATION_STALE');

    // The replacement stays the period's draft, and needs its own review.
    const periods = await company.owner.request<GstPeriodsResponse>('/api/tax/gst-periods');
    expect(periods.periods.find((row) => row.periodStart === PERIOD.from)?.taxReturnId).toBe(replacement.id);
    expect((await company.owner.request<Failure>(`/api/tax-returns/${replacement.id}/file`, 'POST', filing, 409)).error.code).toBe('GST_REVIEW_REQUIRED');
  }));

  it('invalidates on read, and refuses to approve figures that moved while in review', () => withCompany(async (company) => {
    await turnOn(company);
    await company.invoice('2026-10-15');
    const approved = await company.draft();
    const waiting = await company.draft();
    for (const row of [approved, waiting]) await company.owner.request(`/api/tax-returns/${row.id}/review/send`, 'POST', {});
    await company.owner.request(`/api/tax-returns/${approved.id}/review/approve`, 'POST', {});
    await company.invoice('2026-10-21');
    expect((await company.owner.request<TaxReturnDto>(`/api/tax-returns/${approved.id}`)).reviewStatus).toBe('prepared');
    expect((await company.owner.request<Failure>(`/api/tax-returns/${waiting.id}/review/approve`, 'POST', {}, 409)).error.code).toBe('GST_CALCULATION_STALE');
  }));

  it('keeps one company out of another company\'s review', () => withCompany(async (company) => {
    await turnOn(company);
    await company.invoice('2026-10-15');
    const path = `/api/tax-returns/${(await company.draft()).id}/review`;
    await company.owner.request(`${path}/send`, 'POST', {});
    const outsider = await company.person('Other owner');
    await outsider.request('/api/tax/gst-settings/review', 'PUT', { requireAccountantReview: true });
    await outsider.request(path, 'GET', undefined, 404);
    await outsider.request(`${path}/approve`, 'POST', {}, 404);
    await outsider.request(`${path}/return`, 'POST', { note: 'Not mine' }, 404);
    expect((await company.owner.request<GstReturnReview>(path)).state).toBe('sent_for_review');
  }));
});
