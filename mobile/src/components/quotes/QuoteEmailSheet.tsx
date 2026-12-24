import React, { useRef, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { onlineManager } from '@tanstack/react-query';
import { ModernButton } from '@/components/ui/ModernButton';
import { quotesApi } from '@/features/quotes/api/quotesApi';
import { createSingleFlight, mutationFailureMessage, parseEmailRecipients, quoteKindLabel } from '@/features/quotes/quoteModel';
import { useTheme } from '@/theme';
import { space } from '@/theme/tokens';
import type { Quote } from '@/types/quote';

interface QuoteEmailSheetProps {
  quote: Quote;
  onClose: () => void;
  onSent: (to: string[]) => void;
}

/** Mount only while open, so each opening starts from the saved customer email. */
export function QuoteEmailSheet({ quote, onClose, onSent }: QuoteEmailSheetProps) {
  const theme = useTheme();
  const styles = createStyles(theme);
  const label = quoteKindLabel(quote.kind).toLowerCase();
  const [to, setTo] = useState(quote.customerDetails?.email ?? '');
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  // Keeps one key per opening, so a retry after a lost response is not delivered twice.
  const flight = useRef(createSingleFlight());

  const send = async () => {
    const recipients = parseEmailRecipients(to);
    if (recipients.error) {
      setError(recipients.error);
      return;
    }
    const key = flight.current.claim();
    if (!key) return;
    setError(null);
    setSending(true);
    try {
      await quotesApi.send(quote.id, { to: recipients.to, message: message.trim() || undefined }, key);
      onSent(recipients.to);
    } catch (failure) {
      flight.current.release();
      setSending(false);
      setError(mutationFailureMessage(failure, onlineManager.isOnline()));
    }
  };

  const close = () => { if (!sending) onClose(); };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={close}>
      <KeyboardAvoidingView style={styles.backdrop} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView style={styles.sheet} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Text style={theme.type.headline}>Email {label} {quote.quoteNumber}</Text>
          <Text style={styles.meta}>Your customer gets the total and a link to view, download, accept, or decline. Replies go to your business email.</Text>
          <TextInput
            value={to}
            onChangeText={setTo}
            placeholder="Email address"
            placeholderTextColor={theme.colors.textTertiary}
            style={styles.input}
            accessibilityLabel="Send to"
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            editable={!sending}
          />
          <TextInput
            value={message}
            onChangeText={setMessage}
            placeholder="Message (optional)"
            placeholderTextColor={theme.colors.textTertiary}
            style={[styles.input, styles.message]}
            accessibilityLabel="Message"
            maxLength={2000}
            multiline
            editable={!sending}
          />
          {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
          <View style={styles.actions}>
            <ModernButton fullWidth loading={sending} disabled={sending} onPress={() => { void send(); }}>{`Send ${label}`}</ModernButton>
            <ModernButton fullWidth variant="ghost" disabled={sending} onPress={close}>Cancel</ModernButton>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const createStyles = ({ colors: palette, type }: ReturnType<typeof useTheme>) => StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: { flexGrow: 0, backgroundColor: palette.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20 },
  content: { padding: space.screen, gap: space.sm },
  meta: { ...type.footnote },
  input: { ...type.body, minHeight: 48, borderRadius: 12, backgroundColor: palette.fill, paddingHorizontal: space.lg, color: palette.text },
  message: { minHeight: 110, paddingTop: 12, textAlignVertical: 'top' },
  error: { ...type.footnote, color: palette.danger },
  actions: { gap: space.sm },
});
