import { useEffect } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { ContentPanel } from '@/components/ui/ContentPanel';
import { applyNoReferrerPolicy } from '@/lib/referrerPolicy';
import { gstReminderApi } from './gstReviewApi';

/** Public page. Opening it changes nothing, because mail scanners follow links. */
export default function GstReminderUnsubscribePage() {
  const { token = '' } = useParams();
  useEffect(() => applyNoReferrerPolicy(), []);
  const query = useQuery({ queryKey: ['gst-reminder-unsubscribe', token], queryFn: () => gstReminderApi.unsubscribeStatus(token), retry: false });
  const unsubscribe = useMutation({ mutationFn: () => gstReminderApi.unsubscribe(token) });
  const value = unsubscribe.data ?? query.data;
  return <main className="mx-auto max-w-xl p-4 sm:p-8"><ContentPanel><div className="space-y-4">
    <h1 className="text-2xl font-bold tracking-tight">GST reminder emails</h1>
    {query.isPending && <p role="status">Checking your link…</p>}
    {query.error && <><p role="alert">This unsubscribe link could not be used.</p><p className="text-sm text-muted-foreground">Sign in and change GST reminders in <Link className="font-medium text-primary underline" to="/tax-config">GST settings</Link>, or try the link again.</p><Button variant="outline" onClick={() => void query.refetch()}>Try again</Button></>}
    {value?.optOut && <><p role="status">You will not receive GST reminder emails for {value.organisationName}.</p><p className="text-sm text-muted-foreground">GST due dates still apply. You can turn reminders back on in <Link className="font-medium text-primary underline" to="/tax-config">GST settings</Link>.</p></>}
    {value && !value.optOut && <><p>Stop GST due-date reminder emails to you for {value.organisationName}?</p><p className="text-sm text-muted-foreground">Other people in the company keep their own reminders.</p><Button disabled={unsubscribe.isPending} onClick={() => unsubscribe.mutate()}>{unsubscribe.isPending ? 'Unsubscribing…' : 'Unsubscribe'}</Button></>}
    {unsubscribe.error && <p role="alert" className="text-sm text-destructive">You are still subscribed. Try again.</p>}
  </div></ContentPanel></main>;
}
