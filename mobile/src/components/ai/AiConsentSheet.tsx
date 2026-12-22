import React, { useState } from 'react';
import { Linking, ScrollView, StyleSheet, Text, View } from 'react-native';
import { AppPressable, PillButton } from '@/components/ui';
import { AI_PROVIDER_COMPANY, ASSISTANT_AI_PROVIDER, DOCUMENT_AI_PROVIDERS, PRIVACY_POLICY_URL } from '@/features/ai/model/aiConsent';
import { useTheme } from '@/theme';

export type AiConsentCopy = {
  title: string;
  intro: string;
  sent: readonly string[];
  closing: string;
  agreeLabel: string;
  declineLabel: string;
};

export const ASSISTANT_CONSENT: AiConsentCopy = {
  title: 'Before you use the assistant',
  intro: `The assistant is run by ${ASSISTANT_AI_PROVIDER}, part of ${AI_PROVIDER_COMPANY}, an outside service from Microsoft Corporation. To answer you, we send it:`,
  sent: [
    'What you type in the chat.',
    'Customer, item and invoice details the assistant looks up to answer you.',
  ],
  closing: 'Nothing is sent until you agree. Assistant chats are deleted after 90 days. You can still make invoices with the form without the assistant.',
  agreeLabel: 'Agree and continue',
  declineLabel: 'Use the invoice form instead',
};

const DOCUMENT_INTRO = `Reading documents uses ${DOCUMENT_AI_PROVIDERS}, part of ${AI_PROVIDER_COMPANY}, an outside service from Microsoft Corporation. We send it:`;

export const IMPORT_CONSENT: AiConsentCopy = {
  title: 'Before you import a document',
  intro: DOCUMENT_INTRO,
  sent: [
    'The photo or file you choose, including the names, addresses, GST numbers and amounts on it.',
    'Your business name, GST number and your name, so it can tell sales from purchases.',
  ],
  closing: 'Nothing is sent until you agree. Your answer also covers reading receipts. An import never pays, posts or sends anything.',
  agreeLabel: 'Agree and continue',
  declineLabel: 'Not now',
};

export const RECEIPT_CONSENT: AiConsentCopy = {
  title: 'Read this receipt with AI?',
  intro: DOCUMENT_INTRO,
  sent: ['The receipt photo, including everything printed on it.'],
  closing: 'Nothing is sent until you agree. Your answer also covers importing invoices and bills. You can always enter the details yourself.',
  agreeLabel: 'Agree and read receipt',
  declineLabel: 'Not now',
};

// Inline consent, for use inside a screen that already scrolls.
export function AiConsentNotice({ copy, onAgree, onDecline }: Readonly<{
  copy: AiConsentCopy;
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
    <View style={styles.notice} accessibilityLabel="AI data consent">
      <Text style={theme.type.title} accessibilityRole="header">{copy.title}</Text>
      <Text style={theme.type.body}>{copy.intro}</Text>
      <View style={styles.list}>
        {copy.sent.map((line) => (
          <Text key={line} style={theme.type.body}>{`•  ${line}`}</Text>
        ))}
      </View>
      <Text style={theme.type.body}>{copy.closing}</Text>
      <AppPressable
        accessibilityRole="link"
        accessibilityLabel="Read the privacy policy"
        onPress={() => { void Linking.openURL(PRIVACY_POLICY_URL); }}
        style={styles.link}
      >
        <Text style={[theme.type.callout, { color: theme.colors.accentText }]}>Read the privacy policy</Text>
      </AppPressable>
      <View style={styles.actions}>
        <PillButton label={copy.agreeLabel} onPress={() => { void agree(); }} loading={saving} disabled={saving} />
        <PillButton label={copy.declineLabel} variant="ghost" onPress={onDecline} disabled={saving} />
      </View>
    </View>
  );
}

// Full-screen consent, shown in place of a feature until the person answers.
export function AiConsentSheet(props: Readonly<{
  copy: AiConsentCopy;
  onAgree: () => Promise<void>;
  onDecline: () => void;
}>) {
  const theme = useTheme();
  return (
    <ScrollView style={{ backgroundColor: theme.colors.background }} contentContainerStyle={styles.content}>
      <AiConsentNotice {...props} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 20, flexGrow: 1, justifyContent: 'center' },
  notice: { gap: 12 },
  list: { gap: 6, paddingLeft: 4 },
  link: { alignSelf: 'flex-start', paddingVertical: 8 },
  actions: { gap: 10, marginTop: 8 },
});
