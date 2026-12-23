import React, { useContext, useMemo, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { NavigationContext, type NavigationProp } from '@react-navigation/native';
import {
  GST_MYIR_NEEDS_CONFIRMATION, gstMyIrCopyAllText, gstMyIrDisclosureRows, gstMyIrPlainAmount, gstMyIrSheetSummary, gstMyIrSourceTypeLabels,
  type GstMyIrBoxNumber, type GstMyIrDrilldown, type GstMyIrSheet as GstMyIrSheetDto, type GstMyIrSource, type GstMyIrSourceLink, type TaxReturnDto,
} from '@ledgercraft/contracts';
import { AppPressable } from '@/components/ui/AppPressable';
import { ModernButton } from '@/components/ui/ModernButton';
import { gstWorkspaceApi } from '@/features/reports/api/gstWorkspaceApi';
import { shareGstMyIrCsv } from '@/features/reports/model/gstMyIrCsvShare';
import { gstBoxAmountText } from '@/features/reports/model/gstReturnHtml';
import { invoiceTabParams } from '@/navigation/links';
import type { MainTabParamList, MoreStackParamList } from '@/navigation/types';
import { control, space, useTheme } from '@/theme';
import { formatMoney } from '@/utils/money';

/** Null when the app has no screen for the record. A payment opens its invoice. */
function useOpenSource() {
  // Read directly so the sheet also renders where there is no navigator.
  const navigation = useContext(NavigationContext) as unknown as NavigationProp<MoreStackParamList> | undefined;
  return (link: GstMyIrSourceLink | null): (() => void) | null => {
    if (!navigation || !link) return null;
    if (link.type === 'bill') return () => navigation.navigate('BillDetail', { billId: link.id });
    if (link.type === 'expense') return () => navigation.navigate('ExpenseEdit', { expenseId: link.id });
    const invoiceId = link.type === 'invoice' ? link.id : link.type === 'payment' ? link.invoiceId : undefined;
    if (!invoiceId) return null;
    return () => navigation.getParent<NavigationProp<MainTabParamList>>()?.navigate('Invoices', invoiceTabParams({ name: 'InvoiceDetail', params: { invoiceId } }));
  };
}

function SourceRow({ source, onOpen }: { source: GstMyIrSource; onOpen: (() => void) | null }) {
  const theme = useTheme();
  const reference = source.reference ?? 'Reference unavailable';
  const content = <>
    <View style={{ flex: 1, minWidth: 0 }}>
      <Text style={[theme.type.callout, onOpen ? { color: theme.colors.accentText } : null]}>{reference}</Text>
      <Text style={theme.type.footnote}>{[`${gstMyIrSourceTypeLabels[source.type]}${source.reversal ? ' (reversal)' : ''}`, source.counterparty, source.date].filter(Boolean).join(' · ')}</Text>
      {source.description ? <Text style={theme.type.footnote}>{source.description}</Text> : null}
    </View>
    <Text style={[theme.type.callout, { fontVariant: ['tabular-nums'] }]}>{formatMoney(source.amount)}</Text>
  </>;
  const style = { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: control.touchTarget, paddingVertical: space.sm, borderBottomWidth: 1, borderBottomColor: theme.colors.separator } as const;
  if (!onOpen) return <View style={style}>{content}</View>;
  return <AppPressable accessibilityRole="button" accessibilityLabel={`Open ${gstMyIrSourceTypeLabels[source.type].toLowerCase()} ${reference}, ${formatMoney(source.amount)}`} onPress={onOpen} style={({ pressed }) => [style, pressed && { opacity: 0.6 }]}>{content}</AppPressable>;
}

function Drilldown({ box, drilldown }: { box: GstMyIrBoxNumber; drilldown: GstMyIrDrilldown }) {
  const theme = useTheme(); const open = useOpenSource();
  if (drilldown.status === 'unavailable') return <Text style={theme.type.subhead}>{drilldown.reason}</Text>;
  const listed = drilldown.status === 'supporting' ? drilldown.supportsBox : box;
  return <View>
    {drilldown.status === 'supporting' ? <Text style={theme.type.subhead}>Box {box} is worked out from Box {listed}. These are the sources of Box {listed}.</Text> : null}
    {drilldown.note ? <Text style={theme.type.subhead}>{drilldown.note}</Text> : null}
    {drilldown.sources.length === 0 ? <Text style={theme.type.subhead}>No sources. The saved amount is nil.</Text> : drilldown.sources.map((source, position) => <SourceRow key={`${source.type}-${source.id}-${position}`} source={source} onOpen={open(source.link)} />)}
    <Text style={[theme.type.callout, { paddingVertical: space.sm }]}>Total of Box {listed}: {formatMoney(drilldown.total)}</Text>
  </View>;
}

/** The saved snapshot laid out in myIR order. It only formats saved figures; nothing is worked out from current books. */
export function GstMyIrSheet({ record }: { record: TaxReturnDto }) {
  const theme = useTheme();
  const summary = useMemo(() => gstMyIrSheetSummary(record), [record]);
  const [message, setMessage] = useState(''); const [error, setError] = useState(''); const [sharing, setSharing] = useState(false);
  const [open, setOpen] = useState<GstMyIrBoxNumber>();
  const [detail, setDetail] = useState<GstMyIrSheetDto>(); const [loading, setLoading] = useState(false); const [detailError, setDetailError] = useState('');
  if (!summary) return null;
  const sheet = summary;

  async function copy(text: string, confirmation: string) {
    setError(''); setMessage('');
    try { await Clipboard.setStringAsync(text); setMessage(confirmation); }
    catch { setError('The amount could not be copied. Try again.'); }
  }
  async function share() {
    setError(''); setMessage(''); setSharing(true);
    try { await shareGstMyIrCsv(sheet); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'GST CSV could not be shared.'); }
    finally { setSharing(false); }
  }
  async function load() {
    setLoading(true); setDetailError('');
    try { setDetail(await gstWorkspaceApi.myIrSheet(record.id)); }
    catch (caught) { setDetailError(caught instanceof Error ? caught.message : 'Source detail could not be loaded.'); }
    finally { setLoading(false); }
  }
  function toggle(box: GstMyIrBoxNumber) {
    if (open === box) { setOpen(undefined); return; }
    setOpen(box);
    if (!detail && !loading) void load();
  }
  const actionStyle = { minHeight: control.touchTarget, minWidth: control.touchTarget, justifyContent: 'center', paddingRight: space.lg } as const;
  const actionText = [theme.type.callout, { color: theme.colors.accentText }];
  const disclosures = gstMyIrDisclosureRows(sheet).filter((row) => row.box !== null);

  return <View style={{ gap: space.md }}>
    <Text accessibilityRole="header" style={theme.type.headline}>GST return boxes (copy into myIR)</Text>
    <Text style={theme.type.footnote}>{sheet.filed ? 'From the filed snapshot.' : 'From the saved snapshot.'} Later changes to the books do not change these figures.</Text>
    <ModernButton variant="secondary" onPress={() => void copy(gstMyIrCopyAllText(sheet), 'All boxes copied')}>Copy all boxes</ModernButton>
    <ModernButton variant="secondary" loading={sharing} disabled={sharing} onPress={() => void share()}>Share CSV</ModernButton>
    <Text accessibilityLiveRegion="polite" style={theme.type.callout}>{message}</Text>
    {error ? <Text accessibilityRole="alert" style={{ color: theme.colors.danger }}>{error}</Text> : null}
    {sheet.boxes.map((row) => {
      const { amount } = row; const expanded = open === row.box;
      return <View key={row.box} style={{ paddingVertical: space.sm, borderBottomWidth: 1, borderBottomColor: theme.colors.separator }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.md }}>
          <Text style={theme.type.callout}>Box {row.box}</Text>
          <Text style={[theme.type.callout, { flexShrink: 1, textAlign: 'right', fontVariant: ['tabular-nums'] }, amount === null ? { color: theme.colors.warning } : null]}>{gstBoxAmountText(row.box, amount)}</Text>
        </View>
        <Text style={theme.type.footnote}>{row.label}</Text>
        <View style={{ flexDirection: 'row' }}>
          {amount !== null ? <AppPressable accessibilityRole="button" accessibilityLabel={`Copy box ${row.box}`} onPress={() => void copy(gstMyIrPlainAmount(amount), `Box ${row.box} copied: ${gstMyIrPlainAmount(amount)}`)} style={actionStyle}><Text style={actionText}>Copy</Text></AppPressable> : null}
          <AppPressable accessibilityRole="button" accessibilityLabel={`${expanded ? 'Hide' : 'Show'} sources for box ${row.box}`} accessibilityState={{ expanded }} onPress={() => toggle(row.box)} style={actionStyle}><Text style={actionText}>{expanded ? 'Hide sources' : 'Sources'}</Text></AppPressable>
        </View>
        {expanded ? <View style={{ gap: space.sm }}>
          {loading ? <ActivityIndicator accessibilityLabel="Loading sources" color={theme.colors.accentText} /> : null}
          {detailError && !loading ? <><Text accessibilityRole="alert" style={{ color: theme.colors.danger }}>{detailError}</Text><ModernButton size="sm" variant="secondary" onPress={() => void load()}>Try again</ModernButton></> : null}
          {detail ? <Drilldown box={row.box} drilldown={detail.boxes.find((item) => item.box === row.box)!.drilldown} /> : null}
        </View> : null}
      </View>;
    })}
    {sheet.boxes.some((row) => row.amount === null) ? <Text style={{ color: theme.colors.warning }}>A box marked “{GST_MYIR_NEEDS_CONFIRMATION}” could not be worked out from the books. It is not zero; check the source records before filing.</Text> : null}
    {sheet.rounding ? <Text style={theme.type.body}>Rounding difference (ledger minus myIR form): output {sheet.rounding.output}, input {sheet.rounding.input}. This line is not included in Box 9 or Box 13.</Text> : null}
    {disclosures.length ? <View style={{ gap: space.sm }}>
      <Text style={theme.type.callout}>Adjustments and corrections in Box 9 and Box 13</Text>
      {disclosures.map((row, position) => <Text key={position} style={theme.type.subhead}>Box {row.box}: {row.label}: {formatMoney(row.amount)}</Text>)}
    </View> : null}
  </View>;
}
