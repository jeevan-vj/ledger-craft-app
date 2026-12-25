import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { normaliseSetAsideAmount, type TaxEntityType, type TaxSetAsideResponse } from '@ledgercraft/contracts';
import { ModernButton } from '@/components/ui/ModernButton';
import { ModernInput } from '@/components/ui/ModernInput';
import { space, useTheme } from '@/theme';
import { AppPressable } from '@/components/ui/AppPressable';
import { taxSetAsideApi } from './taxSetAsideApi';

const options: readonly { value: TaxEntityType; label: string }[] = [{ value: 'sole_trader', label: 'Sole trader' }, { value: 'company', label: 'Company' }];

export function TaxDetailsForm({ data, onSaved }: Readonly<{ data: TaxSetAsideResponse; onSaved: (value: TaxSetAsideResponse) => void }>) {
  const theme = useTheme();
  const [entityType, setEntityType] = useState<TaxEntityType | null>(data.entityType);
  const [otherIncome, setOtherIncome] = useState(data.inputs.otherIncome);
  const [lastYear, setLastYear] = useState(data.inputs.lastYearResidualTax ?? '');
  const [paid, setPaid] = useState(data.inputs.provisionalTaxPaid);
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [saved, setSaved] = useState(false);
  const edit = <T,>(set: (value: T) => void) => (value: T) => { set(value); setSaved(false); setError(''); };
  async function save() {
    setError(''); setSaved(false);
    if (!entityType) { setError('Choose sole trader or company.'); return; }
    const other = normaliseSetAsideAmount(otherIncome || '0'); const provisional = normaliseSetAsideAmount(paid || '0');
    const last = lastYear.trim() ? normaliseSetAsideAmount(lastYear) : null;
    if (other === null || provisional === null || (lastYear.trim() && last === null)) { setError('Enter amounts of zero or more, with no more than two decimal places.'); return; }
    setBusy(true);
    try {
      const next = await taxSetAsideApi.save({ taxYear: data.taxYear.year, entityType, otherIncome: other, lastYearResidualTax: last, provisionalTaxPaid: provisional });
      setOtherIncome(next.inputs.otherIncome); setLastYear(next.inputs.lastYearResidualTax ?? ''); setPaid(next.inputs.provisionalTaxPaid); setSaved(true); onSaved(next);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Your tax details could not be saved.'); }
    finally { setBusy(false); }
  }
  return <View style={styles.form}>
    <Text style={theme.type.headline}>Your tax details</Text>
    <Text style={theme.type.subhead}>How is the business set up?</Text>
    <View accessibilityRole="radiogroup" style={styles.options}>{options.map(({ value, label }) => {
      const selected = entityType === value;
      return <AppPressable key={value} accessibilityRole="radio" accessibilityLabel={label} accessibilityState={{ checked: selected, disabled: busy }} disabled={busy} onPress={() => edit(setEntityType)(value)}
        style={[styles.option, { backgroundColor: selected ? theme.colors.accent : theme.colors.fill }]}><Text style={[theme.type.callout, { color: selected ? theme.colors.accentForeground : theme.colors.text }]}>{label}</Text></AppPressable>;
    })}</View>
    {entityType === 'sole_trader' ? <View><ModernInput label="Other income this year" value={otherIncome} onChangeText={edit(setOtherIncome)} editable={!busy} keyboardType="decimal-pad" /><Text style={theme.type.footnote}>Wages or other income before tax, for the whole year.</Text></View> : null}
    <View><ModernInput label="Last year’s residual income tax" value={lastYear} onChangeText={edit(setLastYear)} editable={!busy} keyboardType="decimal-pad" /><Text style={theme.type.footnote}>From your last tax return or myIR. Leave empty if you do not know it.</Text></View>
    <View><ModernInput label="Provisional tax paid this year" value={paid} onChangeText={edit(setPaid)} editable={!busy} keyboardType="decimal-pad" /><Text style={theme.type.footnote}>Total paid to IRD so far for this tax year.</Text></View>
    {error ? <Text accessibilityRole="alert" style={[theme.type.subhead, { color: theme.colors.danger }]}>{error}</Text> : null}
    <ModernButton loading={busy} disabled={busy} onPress={() => { void save(); }}>Save tax details</ModernButton>
    {saved ? <Text accessibilityLiveRegion="polite" style={theme.type.subhead}>Saved</Text> : null}
  </View>;
}

const styles = StyleSheet.create({
  form: { gap: space.md }, options: { flexDirection: 'row', gap: space.sm },
  option: { flex: 1, minHeight: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.md },
});
