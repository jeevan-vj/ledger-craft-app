import React from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQueryClient } from '@tanstack/react-query';
import { TAX_SET_ASIDE_LABEL, formatSetAsideDate as day, type TaxSetAsideResponse } from '@ledgercraft/contracts';
import { EmptyState } from '@/components/ui';
import { GroupedSection } from '@/components/ui/GroupedSection';
import { ModernButton } from '@/components/ui/ModernButton';
import { TaxDetailsForm } from '@/features/tax/TaxDetailsForm';
import { taxSetAsideQueryKey, useTaxSetAside } from '@/features/tax/taxSetAsideApi';
import { useTabScreenInsets } from '@/hooks/useTabScreenInsets';
import type { MoreStackParamList } from '@/navigation/types';
import { useStore } from '@/store';
import { space, useTheme } from '@/theme';
import { formatMoney } from '@/utils/money';

function Row({ label, detail, value, strong = false }: Readonly<{ label: string; detail?: string; value: string; strong?: boolean }>) {
  const theme = useTheme();
  return <View accessible style={styles.row}><View style={styles.copy}><Text style={strong ? theme.type.headline : theme.type.body}>{label}</Text>{detail ? <Text style={theme.type.footnote}>{detail}</Text> : null}</View><Text style={[strong ? theme.type.headline : theme.type.callout, styles.amount]}>{value}</Text></View>;
}

function Gst({ gst }: Readonly<{ gst: TaxSetAsideResponse['gst'] }>) {
  if (gst.status === 'not_registered') return <GroupedSection title="GST" footer="This business is not GST registered, so no GST is included."><Row label="GST to set aside" value={formatMoney('0.00')} /></GroupedSection>;
  if (gst.amount === null) return null;
  return <GroupedSection title="GST" footer={gst.notes.join(' ') || undefined}>
    {gst.periods.map((period) => <Row key={period.periodStart} label={`${day(period.periodStart)} to ${day(period.periodEnd)}`} value={formatMoney(period.amount)}
      detail={`${period.kind === 'current' ? 'Current period' : 'Finished, not filed'} · due ${day(period.dueDate)}${period.netGst.startsWith('-') ? ` · refund of ${formatMoney(period.netGst.slice(1))} counted as zero` : ''}`} />)}
    <Row strong label="GST to set aside" value={formatMoney(gst.amount)} />
  </GroupedSection>;
}

function IncomeTax({ data }: Readonly<{ data: TaxSetAsideResponse }>) {
  const { incomeTax, inputs, entityType } = data;
  if (incomeTax.profit === null || incomeTax.tax === null || incomeTax.amount === null) return null;
  return <GroupedSection title="Income tax" footer={incomeTax.notes.join(' ')}>
    <Row label="Profit so far this year" detail={`${day(data.taxYear.from)} to ${day(data.asOf)}`} value={formatMoney(incomeTax.profit)} />
    {entityType === 'sole_trader' && inputs.otherIncome !== '0.00' ? <Row label="Other income" detail="Uses the lower tax bands first" value={formatMoney(inputs.otherIncome)} /> : null}
    {incomeTax.bands.map((band) => <Row key={band.rate} label={`${formatMoney(band.taxable)} at ${band.rate}%`} value={formatMoney(band.tax)} />)}
    <Row label="Estimated income tax" value={formatMoney(incomeTax.tax)} />
    {inputs.provisionalTaxPaid !== '0.00' ? <Row label="Provisional tax already paid" value={`-${formatMoney(inputs.provisionalTaxPaid)}`} /> : null}
    <Row strong label="Income tax to set aside" value={formatMoney(incomeTax.amount)} />
  </GroupedSection>;
}

function Provisional({ provisional }: Readonly<{ provisional: TaxSetAsideResponse['provisional'] }>) {
  const theme = useTheme();
  if (provisional.status === 'unavailable') return null;
  if (provisional.total === null) return <View style={styles.block}><Text style={theme.type.headline}>Provisional tax this year</Text>
    <Text style={theme.type.subhead}>{provisional.status === 'last_year_tax_needed' ? 'Enter last year’s residual income tax to see whether you may need to pay in instalments.' : provisional.notes.join(' ')}</Text>
    <Text style={theme.type.footnote}>{TAX_SET_ASIDE_LABEL}</Text></View>;
  return <GroupedSection title="Provisional tax this year" footer={[...provisional.notes, 'These instalments pay the same income tax shown above, so they are not added to the total.', `${TAX_SET_ASIDE_LABEL}.`].join(' ')}>
    {provisional.instalments.map((row) => <Row key={row.number} label={`Instalment ${row.number}`} detail={row.dueDate ? `Due ${day(row.dueDate)}` : undefined} value={formatMoney(row.amount)} />)}
    <Row strong label="Provisional tax for the year" value={formatMoney(provisional.total)} />
  </GroupedSection>;
}

export default function TaxSetAsideScreen() {
  const theme = useTheme(); const { bottomPadding } = useTabScreenInsets();
  const navigation = useNavigation<NativeStackNavigationProp<MoreStackParamList>>();
  const queryClient = useQueryClient();
  const canWrite = useStore((state) => state.permissions.includes('banking.write'));
  const { data, isError, error, isRefetching, refetch } = useTaxSetAside();
  if (!data) return <View style={[styles.center, { backgroundColor: theme.colors.background }]}>{isError
    ? <EmptyState title="Couldn't load your tax estimate" description={error instanceof Error ? error.message : 'Try again.'} actionLabel="Try again" onAction={() => { void refetch(); }} />
    : <ActivityIndicator size="large" color={theme.colors.accent} accessibilityLabel="Working out your tax estimate" />}</View>;
  const missing = [...new Set([...(data.incomeTax.amount === null ? data.incomeTax.notes : []), ...(data.gst.amount === null ? data.gst.notes : [])])].join(' ');
  const supported = data.incomeTax.status !== 'unsupported';
  const details = canWrite
    ? <TaxDetailsForm key={data.taxYear.year} data={data} onSaved={(value) => { queryClient.setQueryData(taxSetAsideQueryKey, value); }} />
    : <Text style={theme.type.subhead}>An owner, admin or accountant can change the tax details behind this estimate.</Text>;
  return <ScrollView contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" style={{ backgroundColor: theme.colors.background }} contentContainerStyle={{ padding: space.screen, paddingBottom: bottomPadding }}
    refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={() => { void refetch(); }} tintColor={theme.colors.accent} />}>
    <View style={styles.block}>
      {data.total !== null ? <Text selectable style={[theme.type.money, styles.tabular]}>{formatMoney(data.total)}</Text> : <Text style={theme.type.headline}>{missing}</Text>}
      <Text style={theme.type.callout}>{TAX_SET_ASIDE_LABEL}</Text>
      <Text style={theme.type.footnote}>As of {day(data.asOf)} · Financial year {day(data.taxYear.from)} to {day(data.taxYear.to)}</Text>
      {data.gst.status === 'settings_needed' ? <ModernButton variant="secondary" onPress={() => navigation.navigate('Reports')}>Open GST settings</ModernButton> : null}
    </View>
    {supported && data.entityType === null ? <View style={styles.block}>{details}</View> : null}
    {supported ? <><Gst gst={data.gst} /><IncomeTax data={data} /><Provisional provisional={data.provisional} /></> : null}
    {supported && data.entityType !== null ? details : null}
  </ScrollView>;
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' }, block: { gap: space.sm, marginBottom: space.xl },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md, minHeight: 52 },
  copy: { flex: 1 }, amount: { fontVariant: ['tabular-nums'], textAlign: 'right' }, tabular: { fontVariant: ['tabular-nums'] },
});
