import { useState } from 'react';
import { GST_AUDIT_ACTION_LABELS, GST_REVIEW_STATE_LABELS, type GstReturnReview, type GstReviewState } from '@ledgercraft/contracts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PreparationField } from '@/components/accounting/PreparationFields';
import { gstReviewApi } from './gstReviewApi';

const badge = { prepared: 'secondary', sent_for_review: 'info', approved: 'success', filed: 'secondary' } as const satisfies Record<GstReviewState, string>;
const guidance: Record<GstReviewState, string> = {
  prepared: 'Send this return for review. Your myIR filing can be recorded after it is approved.',
  sent_for_review: 'Waiting for an accountant, owner or admin to approve these figures.',
  approved: 'Approved. If the books change in this period, the approval is removed and the return needs review again.',
  filed: 'This return is recorded as filed.',
};

export function GstReviewPanel({ review, timeZone, onChanged }: { review: GstReturnReview; timeZone: string; onChanged: (review: GstReturnReview) => void }) {
  const [note, setNote] = useState(''); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  async function act(run: (id: string, note: string) => Promise<GstReturnReview>) {
    setBusy(true); setError('');
    try { const next = await run(review.taxReturnId, note); setNote(''); onChanged(next); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'The review could not be updated.'); }
    finally { setBusy(false); }
  }
  const canAct = review.canSend || review.canApprove || review.canReturn;
  if (!review.required && !review.events.length) return null;
  return <section aria-label="Accountant review" className="space-y-4 border-t border-border pt-4">
    {review.required && <>
      <div className="flex flex-wrap items-center gap-3"><h3 className="font-semibold">Accountant review</h3><Badge variant={badge[review.state]}>{GST_REVIEW_STATE_LABELS[review.state]}</Badge></div>
      <p className="text-sm text-muted-foreground">{guidance[review.state]}</p>
    </>}
    {canAct && <>
      <PreparationField label={review.canReturn ? 'Review note (required to return it)' : 'Review note (optional)'} value={note} disabled={busy} onChange={setNote} />
      <div className="flex flex-wrap gap-3">
        {review.canSend && <Button disabled={busy} onClick={() => void act(gstReviewApi.send)}>Send for review</Button>}
        {review.canApprove && <Button disabled={busy} onClick={() => void act(gstReviewApi.approve)}>Approve return</Button>}
        {review.canReturn && <Button variant="outline" disabled={busy || !note.trim()} onClick={() => void act(gstReviewApi.returnToPrepared)}>Return to prepared</Button>}
      </div>
    </>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {review.events.length > 0 && <details className="rounded-xl border border-border p-4"><summary className="cursor-pointer font-medium">Review history</summary><ol className="mt-4 space-y-3 text-sm">{review.events.map((event) => <li key={event.id}><p>{GST_AUDIT_ACTION_LABELS[event.action]}{event.actorName ? ` by ${event.actorName}` : ''} · <time dateTime={event.createdAt}>{new Date(event.createdAt).toLocaleString('en-NZ', { timeZone, dateStyle: 'medium', timeStyle: 'short' })}</time></p>{event.note && <p className="break-words text-muted-foreground">{event.note}</p>}</li>)}</ol></details>}
  </section>;
}
