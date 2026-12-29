import React from 'react';
import type { QuoteRequestDto } from '@ledgercraft/contracts';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { AppPressable } from '@/components/ui/AppPressable';
import { useTheme } from '@/theme';
import { control, space } from '@/theme/tokens';

/** What the requester sent. All of it is outside input, so it is only ever shown as text. */
export function QuoteRequestDetails({ request }: { request: QuoteRequestDto }) {
  const styles = createStyles(useTheme());
  // Simulators and tablets may have no mail or phone app.
  const open = (url: string) => { void Linking.openURL(url).catch(() => undefined); };
  const phone = request.phone;
  return (
    <View>
      <AppPressable
        accessibilityRole="link"
        accessibilityLabel={`Email ${request.email}`}
        onPress={() => open(`mailto:${encodeURIComponent(request.email)}`)}
        style={({ pressed }) => [styles.contact, pressed && styles.pressed]}
      >
        <Text style={styles.contactText}>{request.email}</Text>
      </AppPressable>
      {phone ? (
        <AppPressable
          accessibilityRole="link"
          accessibilityLabel={`Call ${phone}`}
          onPress={() => open(`tel:${phone.replace(/[^\d+]/g, '')}`)}
          style={({ pressed }) => [styles.contact, pressed && styles.pressed]}
        >
          <Text style={styles.contactText}>{phone}</Text>
        </AppPressable>
      ) : null}
      <Text style={styles.message} selectable>{request.message}</Text>
      {request.items.map((item, index) => (
        <Text key={index} style={styles.item}>
          <Text style={styles.quantity}>{item.quantity} ×</Text> {item.description}
        </Text>
      ))}
    </View>
  );
}

const createStyles = ({ colors: palette, type }: ReturnType<typeof useTheme>) => StyleSheet.create({
  contact: { minHeight: control.touchTarget, justifyContent: 'center' },
  contactText: { ...type.subhead, color: palette.accentText },
  pressed: { opacity: 0.7 },
  message: { ...type.body, marginTop: space.xs, marginBottom: space.sm },
  item: { ...type.subhead, color: palette.text, marginTop: space.xs },
  quantity: { fontWeight: '700', fontVariant: ['tabular-nums'] },
});
