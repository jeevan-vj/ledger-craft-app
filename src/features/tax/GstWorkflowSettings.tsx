import { useEffect, useState } from 'react';
import type { GstReminderPreference, GstReminderSettings, GstReviewSettings } from '@ledgercraft/contracts';
import { Button } from '@/components/ui/button';
import { ContentPanel } from '@/components/ui/ContentPanel';
import { PreparationCheck } from '@/components/accounting/PreparationFields';
import { gstReminderApi, gstReviewApi } from './gstReviewApi';

type Loaded = { review: GstReviewSettings; reminders: GstReminderSettings; preference: GstReminderPreference };

/** Company switches need settings.write. The personal choice belongs to whoever is signed in. */
export function GstWorkflowSettings({ canWrite }: { canWrite: boolean }) {
  const [value, setValue] = useState<Loaded>(); const [busy, setBusy] = useState(false); const [failed, setFailed] = useState(false);
  const [message, setMessage] = useState(''); const [error, setError] = useState('');
  async function load() {
    setFailed(false);
    try { const [review, reminders, preference] = await Promise.all([gstReviewApi.settings(), gstReminderApi.settings(), gstReminderApi.preference()]); setValue({ review, reminders, preference }); }
    catch { setFailed(true); }
  }
  useEffect(() => { void load(); }, []);
  async function save(run: () => Promise<Partial<Loaded>>, done: string) {
    setBusy(true); setError(''); setMessage('');
    try { const next = await run(); setValue((current) => current && { ...current, ...next }); setMessage(done); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'The setting could not be saved.'); }
    finally { setBusy(false); }
  }
  if (!value) return failed ? <ContentPanel><p className="text-sm text-muted-foreground">Review and reminder settings could not be loaded.</p><Button className="mt-3" variant="outline" onClick={() => void load()}>Retry review and reminder settings</Button></ContentPanel> : null;
  const { review, reminders, preference } = value;
  return <ContentPanel><section aria-label="GST review and reminders" className="space-y-5">
    <div className="space-y-2"><h2 className="text-xl font-semibold">Accountant review</h2>
      <PreparationCheck checked={review.requireAccountantReview} disabled={busy || !canWrite} onChange={(checked) => void save(async () => ({ review: await gstReviewApi.saveSettings(checked) }), checked ? 'Review is now required before a filing is recorded' : 'Review is no longer required')}>Require approval before a myIR filing is recorded</PreparationCheck>
      <p className="max-w-prose text-sm text-muted-foreground">An accountant, owner or admin approves each GST return first. Applies to everyone in this company.</p></div>
    <div className="space-y-2"><h2 className="text-xl font-semibold">GST due-date reminders</h2>
      <PreparationCheck checked={reminders.enabled} disabled={busy || !canWrite} onChange={(checked) => void save(async () => ({ reminders: await gstReminderApi.saveSettings(checked) }), checked ? 'GST reminders are on' : 'GST reminders are off')}>Email reminders 7 days and 1 day before each GST due date</PreparationCheck>
      <p className="max-w-prose text-sm text-muted-foreground">Sent to the owner and any accountant in this company, for periods not yet recorded as filed.</p>
      {reminders.enabled && reminders.warnings.map((warning) => <p key={warning} className="text-sm text-muted-foreground">{warning}</p>)}
      {!canWrite && <p className="text-sm text-muted-foreground">An owner or administrator can change these company settings.</p>}
      {preference.receivesReminders && <PreparationCheck checked={!preference.optOut} disabled={busy} onChange={(checked) => void save(async () => ({ preference: await gstReminderApi.savePreference(!checked) }), checked ? 'You will receive GST reminders for this company' : 'You will not receive GST reminders for this company')}>Send GST reminders to me</PreparationCheck>}</div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {message && <p role="status" className="text-sm">{message}</p>}
  </section></ContentPanel>;
}
