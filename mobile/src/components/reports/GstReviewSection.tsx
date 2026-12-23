import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { GST_AUDIT_ACTION_LABELS, GST_REVIEW_STATE_LABELS, type GstReturnReview, type GstReviewState } from '@ledgercraft/contracts';
import { gstReviewApi } from '@/features/reports/api/gstReviewApi';
import { ModernButton } from '@/components/ui/ModernButton';
import { ModernInput } from '@/components/ui/ModernInput';
import { space, useTheme } from '@/theme';

const guidance: Record<GstReviewState, string> = {
  prepared: 'Send this return for review. Your myIR filing can be recorded after it is approved.',
  sent_for_review: 'Waiting for an accountant, owner or admin to approve these figures.',
  approved: 'Approved. If the books change in this period, the approval is removed and the return needs review again.',
  filed: 'This return is recorded as filed.',
};

/** Shows nothing while review is off and the return has no history, so filing looks as it always has. */
export function GstReviewSection({ taxReturnId, version, onReview }: { taxReturnId: string; version?: string | number; onReview?: (review: GstReturnReview | undefined) => void }) {
  const theme = useTheme();
  const [review, setReview] = useState<GstReturnReview>(); const [failed, setFailed] = useState(false); const [attempt, setAttempt] = useState(0);
  const [note, setNote] = useState(''); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    gstReviewApi.review(taxReturnId)
      .then((value) => { if (!cancelled) { setReview(value); onReview?.(value); } })
      .catch(() => { if (!cancelled) { setReview(undefined); onReview?.(undefined); setFailed(true); } });
    return () => { cancelled = true; };
  }, [taxReturnId, version, attempt, onReview]);
  async function act(run: (id: string, note: string) => Promise<GstReturnReview>) {
    setBusy(true); setError('');
    try { const next = await run(taxReturnId, note); setReview(next); setNote(''); onReview?.(next); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'The review could not be updated.'); }
    finally { setBusy(false); }
  }
  if (failed) return <View style={{ gap: space.sm }}><Text style={theme.type.caption}>Review status could not be loaded.</Text><ModernButton size="sm" variant="secondary" onPress={() => setAttempt((value) => value + 1)}>Retry review status</ModernButton></View>;
  if (!review || (!review.required && !review.events.length)) return null;
  const canAct = review.canSend || review.canApprove || review.canReturn;
  return <View style={{ gap: space.md }}>
    {review.required ? <>
      <Text style={theme.type.headline}>Accountant review: {GST_REVIEW_STATE_LABELS[review.state]}</Text>
      <Text style={theme.type.body}>{guidance[review.state]}</Text>
    </> : null}
    {canAct ? <ModernInput label={review.canReturn ? 'Review note (required to return it)' : 'Review note (optional)'} value={note} onChangeText={setNote} editable={!busy} autoCapitalize="sentences" /> : null}
    {review.canSend ? <ModernButton disabled={busy} loading={busy} onPress={() => void act(gstReviewApi.send)}>Send for review</ModernButton> : null}
    {review.canApprove ? <ModernButton disabled={busy} loading={busy} onPress={() => void act(gstReviewApi.approve)}>Approve return</ModernButton> : null}
    {review.canReturn ? <ModernButton variant="secondary" disabled={busy || !note.trim()} onPress={() => { if (note.trim()) void act(gstReviewApi.returnToPrepared); }}>Return to prepared</ModernButton> : null}
    {error ? <Text accessibilityRole="alert" style={{ color: theme.colors.danger }}>{error}</Text> : null}
    {review.events.length ? <View style={{ gap: space.sm }}><Text style={theme.type.subhead}>Review history</Text>{review.events.map((event) => <Text key={event.id} style={theme.type.caption}>{GST_AUDIT_ACTION_LABELS[event.action]}{event.actorName ? ` by ${event.actorName}` : ''} · {new Date(event.createdAt).toLocaleString('en-NZ')}{event.note ? `\n${event.note}` : ''}</Text>)}</View> : null}
  </View>;
}
