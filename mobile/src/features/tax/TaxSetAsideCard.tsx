import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { TAX_SET_ASIDE_LABEL } from '@ledgercraft/contracts';
import { Card, PillButton } from '@/components/ui';
import { useTheme } from '@/theme';
import { formatMoney } from '@/utils/money';
import { useTaxSetAside } from './taxSetAsideApi';

/** Home summary. The Tax to set aside screen shows how each part was worked out. */
export function TaxSetAsideCard({ onOpen }: Readonly<{ onOpen: () => void }>) {
  const theme = useTheme();
  const { data, isError, refetch } = useTaxSetAside();
  if (!data) {
    if (!isError) return null;
    return <Card style={styles.card}><Text style={theme.type.headline}>Tax to set aside</Text><Text style={[theme.type.subhead, styles.gap]}>This estimate could not be loaded.</Text><PillButton label="Try again" variant="secondary" onPress={() => { void refetch(); }} style={styles.button} /></Card>;
  }
  if (data.incomeTax.status === 'unsupported') return null;
  const setupNeeded = data.incomeTax.status === 'entity_type_needed' || data.gst.status === 'settings_needed';
  const missing = [...(data.incomeTax.amount === null ? data.incomeTax.notes : []), ...(data.gst.amount === null ? data.gst.notes : [])].join(' ');
  return (
    <Card style={styles.card}>
      <Text style={theme.type.headline}>Tax to set aside</Text>
      {data.total !== null
        ? <Text selectable style={[theme.type.title, styles.gap, styles.tabular]}>{formatMoney(data.total)}</Text>
        : <Text style={[theme.type.subhead, styles.gap]}>{missing}</Text>}
      {data.gst.amount !== null && data.gst.status !== 'not_registered' ? <View style={styles.row}><Text style={theme.type.footnote}>GST</Text><Text style={[theme.type.callout, styles.tabular]}>{formatMoney(data.gst.amount)}</Text></View> : null}
      {data.incomeTax.amount !== null ? <View style={styles.row}><Text style={theme.type.footnote}>Income tax</Text><Text style={[theme.type.callout, styles.tabular]}>{formatMoney(data.incomeTax.amount)}</Text></View> : null}
      <Text style={[theme.type.footnote, styles.label]}>{TAX_SET_ASIDE_LABEL}</Text>
      <PillButton label={setupNeeded ? 'Finish setup' : 'See how it is worked out'} variant={setupNeeded ? 'primary' : 'secondary'} onPress={onOpen} style={styles.button} />
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { marginBottom: 24 }, gap: { marginTop: 6 }, button: { marginTop: 16 }, label: { marginTop: 12 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, marginTop: 10 },
  tabular: { fontVariant: ['tabular-nums'] },
});
