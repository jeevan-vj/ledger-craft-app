import React, { useState } from 'react';
import { Linking, ScrollView, StyleSheet, Text, View } from 'react-native';
import { AppPressable, PillButton } from '@/components/ui';
import { PRIVACY_POLICY_URL } from '@/features/ai/model/aiConsent';
import { useTheme } from '@/theme';

const SENT = [
  'What you type in the chat.',
  'Customer, item and invoice details the assistant looks up to answer you.',
];

export function AiConsentSheet({ onAgree, onDecline }: Readonly<{
  onAgree: () => Promise<void>;
  onDecline: () => void;
}>) {
  const theme = useTheme();
  const [saving, setSaving] = useState(false);

  const agree = async () => {
    setSaving(true);
    try {
      await onAgree();
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScrollView
      style={{ backgroundColor: theme.colors.background }}
      contentContainerStyle={styles.content}
      accessibilityLabel="AI data consent"
    >
      <Text style={theme.type.title} accessibilityRole="header">Before you use the assistant</Text>
      <Text style={theme.type.body}>
        The assistant is run by Cloudflare Workers AI, an outside service from Cloudflare, Inc. To answer you, we send it:
      </Text>
      <View style={styles.list}>
        {SENT.map((line) => (
          <Text key={line} style={theme.type.body}>{`•  ${line}`}</Text>
        ))}
      </View>
      <Text style={theme.type.body}>
        Nothing is sent until you agree. Assistant chats are deleted after 90 days. You can still make invoices with the form without the assistant.
      </Text>
      <AppPressable
        accessibilityRole="link"
        accessibilityLabel="Read the privacy policy"
        onPress={() => { void Linking.openURL(PRIVACY_POLICY_URL); }}
        style={styles.link}
      >
        <Text style={[theme.type.callout, { color: theme.colors.accentText }]}>Read the privacy policy</Text>
      </AppPressable>
      <View style={styles.actions}>
        <PillButton label="Agree and continue" onPress={() => { void agree(); }} loading={saving} disabled={saving} />
        <PillButton label="Use the invoice form instead" variant="ghost" onPress={onDecline} disabled={saving} />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 20, gap: 12, flexGrow: 1, justifyContent: 'center' },
  list: { gap: 6, paddingLeft: 4 },
  link: { alignSelf: 'flex-start', paddingVertical: 8 },
  actions: { gap: 10, marginTop: 8 },
});
