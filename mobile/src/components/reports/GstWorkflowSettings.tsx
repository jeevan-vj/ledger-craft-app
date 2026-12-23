import React, { useEffect, useState } from 'react';
import { Switch, Text, View } from 'react-native';
import type { GstReminderPreference, GstReminderSettings, GstReviewSettings } from '@ledgercraft/contracts';
import { gstReviewApi } from '@/features/reports/api/gstReviewApi';
import { ModernButton } from '@/components/ui/ModernButton';
import { space, useTheme } from '@/theme';

type Loaded = { review: GstReviewSettings; reminders: GstReminderSettings; preference: GstReminderPreference };

function SettingSwitch({ label, value, disabled, onChange }: { label: string; value: boolean; disabled: boolean; onChange: (value: boolean) => void }) {
  const theme = useTheme();
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 44 }}><Text style={[theme.type.body, { flex: 1 }]}>{label}</Text><Switch accessibilityLabel={label} value={value} disabled={disabled} onValueChange={onChange} /></View>;
}

/** Company switches need settings.write. The personal choice belongs to whoever is signed in. */
export function GstWorkflowSettings({ canWrite }: { canWrite: boolean }) {
  const theme = useTheme();
  const [value, setValue] = useState<Loaded>(); const [failed, setFailed] = useState(false); const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    Promise.all([gstReviewApi.settings(), gstReviewApi.reminders(), gstReviewApi.preference()])
      .then(([review, reminders, preference]) => { if (!cancelled) setValue({ review, reminders, preference }); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [attempt]);
  async function save(run: () => Promise<Partial<Loaded>>) {
    setBusy(true); setError('');
    try { const next = await run(); setValue((current) => current && { ...current, ...next }); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'The setting could not be saved.'); }
    finally { setBusy(false); }
  }
  if (!value) return failed ? <View style={{ gap: space.sm }}><Text style={theme.type.caption}>Review and reminder settings could not be loaded.</Text><ModernButton size="sm" variant="secondary" onPress={() => setAttempt((current) => current + 1)}>Retry review and reminder settings</ModernButton></View> : null;
  const { review, reminders, preference } = value;
  return <View style={{ gap: space.md }}>
    <Text style={theme.type.headline}>Accountant review</Text>
    <SettingSwitch label="Require approval before a myIR filing is recorded" value={review.requireAccountantReview} disabled={busy || !canWrite} onChange={(next) => void save(async () => ({ review: await gstReviewApi.saveSettings(next) }))} />
    <Text style={theme.type.caption}>An accountant, owner or admin approves each GST return first. Applies to everyone in this company.</Text>
    <Text style={theme.type.headline}>GST due-date reminders</Text>
    <SettingSwitch label="Email reminders 7 days and 1 day before each GST due date" value={reminders.enabled} disabled={busy || !canWrite} onChange={(next) => void save(async () => ({ reminders: await gstReviewApi.saveReminders(next) }))} />
    <Text style={theme.type.caption}>Sent to the owner and any accountant in this company, for periods not yet recorded as filed.</Text>
    {reminders.enabled ? reminders.warnings.map((warning) => <Text key={warning} style={{ color: theme.colors.warning }}>{warning}</Text>) : null}
    {!canWrite ? <Text style={theme.type.caption}>An owner or administrator can change these company settings.</Text> : null}
    {preference.receivesReminders ? <SettingSwitch label="Send GST reminders to me" value={!preference.optOut} disabled={busy} onChange={(next) => void save(async () => ({ preference: await gstReviewApi.savePreference(!next) }))} /> : null}
    {error ? <Text accessibilityRole="alert" style={{ color: theme.colors.danger }}>{error}</Text> : null}
  </View>;
}
