import React, { useMemo, useState } from 'react';
import { Share, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Feather } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AppPressable, PillButton } from '@/components/ui';
import { customersApi } from '@/features/customers/api/customersApi';
import { invoicesApi } from '@/features/invoices/api/invoicesApi';
import { buildPublicInvoiceUrl } from '@/features/invoices/invoiceSharing';
import { dueDateChoices, type GuidedQuestion } from '@/features/assistant/model/guidedQuestion';
import type { ProposalDraft } from '@/features/assistant/model/proposalDraft';
import { isShareSheetDismissal } from '@/utils/shareSheet';
import { useTheme } from '@/theme';
import { control, radius, space } from '@/theme/tokens';

/** 2027-01-02 → 2 Jan 2027; anything else is shown as given. */
const dayText = (value: string) => {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : null;
  return date && !Number.isNaN(date.getTime())
    ? date.toLocaleDateString('en-NZ', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
    : value;
};

const EMAIL = /^\S+@\S+\.\S+$/;

function Chip({ label, onPress, selected }: { label: string; onPress: () => void; selected?: boolean }) {
  const theme = useTheme();
  return (
    <AppPressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={[styles.chip, { minHeight: control.touchTarget, backgroundColor: selected ? theme.colors.accent : theme.colors.accentFill }]}
    >
      <Text style={[theme.type.callout, { color: selected ? theme.colors.accentForeground : theme.colors.accentText }]}>{label}</Text>
    </AppPressable>
  );
}

function Field(props: React.ComponentProps<typeof TextInput> & { label: string }) {
  const theme = useTheme();
  const { label, style, ...rest } = props;
  return (
    <View style={styles.field}>
      <Text style={theme.type.footnote}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={theme.colors.textTertiary}
        style={[theme.type.body, styles.input, { color: theme.colors.text, backgroundColor: theme.colors.fill, minHeight: control.default }, style]}
        {...rest}
      />
    </View>
  );
}

function Card({ label, children }: { label: string; children: React.ReactNode }) {
  const theme = useTheme();
  return (
    <View accessibilityLabel={label} style={[styles.card, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }]}>
      {children}
    </View>
  );
}

/** 'Create customer "Acme Plumbing"?' for a named offer, 'Add a new customer' otherwise. */
export function newCustomerHeading(name: string): string {
  const trimmed = name.trim();
  return trimmed ? `Create customer “${trimmed}”?` : 'Add a new customer';
}

/** Adds a customer from the chat. Nothing is created until the owner taps Add customer. */
export function NewCustomerCard({ name, intro, hidden, onCreated, onCancel }: {
  name: string;
  intro?: string;
  hidden?: boolean;
  onCreated: (customer: { id: string; name: string }) => void;
  /** Shown as "Not now" when the card was opened from a picker, so the owner can go back to it. */
  onCancel?: () => void;
}) {
  const theme = useTheme();
  const [form, setForm] = useState({ name, email: '', phone: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const emailInvalid = form.email.trim() !== '' && !EMAIL.test(form.email.trim());
  if (added) return <Text style={theme.type.subhead}>Added {added} as a customer.</Text>;
  if (hidden) return null;
  const submit = async () => {
    if (!form.name.trim() || emailInvalid || saving) return;
    setSaving(true);
    setError(null);
    try {
      const customer = await customersApi.create({ name: form.name.trim(), email: form.email.trim(), phone: form.phone.trim() || null });
      setAdded(customer.name);
      onCreated({ id: customer.id, name: customer.name });
    } catch (caught) {
      setError(caught instanceof Error && caught.message ? caught.message : 'The customer was not added.');
    } finally {
      setSaving(false);
    }
  };
  return (
    <Card label="New customer">
      <View style={styles.cardHeading}>
        <View style={[styles.cardIcon, { backgroundColor: theme.colors.accentFill }]}>
          <Feather name="user-plus" size={16} color={theme.colors.accentText} />
        </View>
        <Text accessibilityRole="header" style={[theme.type.headline, styles.grow]}>{intro ?? newCustomerHeading(name)}</Text>
      </View>
      <Text style={theme.type.subhead}>
        {name.trim() ? `${name.trim()} isn't a customer yet. ` : ''}Add their details. The email is where the invoice will be sent. Nothing is saved until you tap Add customer.
      </Text>
      <Field label="Customer name" value={form.name} onChangeText={(value) => setForm({ ...form, name: value })} autoCorrect={false} autoFocus={!name.trim() && Boolean(onCancel)} />
      <Field
        label="Customer email"
        value={form.email}
        onChangeText={(value) => setForm({ ...form, email: value })}
        keyboardType="email-address"
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="email"
        textContentType="emailAddress"
      />
      <Field label="Phone (optional)" value={form.phone} onChangeText={(value) => setForm({ ...form, phone: value })} keyboardType="phone-pad" />
      {emailInvalid ? <Text style={[theme.type.footnote, { color: theme.colors.danger }]}>Enter an email like name@example.co.nz</Text> : null}
      {error ? <Text accessibilityRole="alert" style={[theme.type.footnote, { color: theme.colors.danger }]}>{error}</Text> : null}
      <PillButton label={saving ? 'Adding…' : 'Add customer'} disabled={!form.name.trim() || emailInvalid || saving} onPress={() => { void submit(); }} />
      {onCancel ? <PillButton label="Not now" variant="ghost" disabled={saving} onPress={onCancel} /> : null}
    </Card>
  );
}

function CustomerQuestion({ draft, onAnswer }: { draft: ProposalDraft; onAnswer: (draft: ProposalDraft) => void }) {
  const theme = useTheme();
  const [query, setQuery] = useState(draft.customerName ?? '');
  const [adding, setAdding] = useState(false);
  const customers = useQuery({ queryKey: ['customers', 'assistant-picker'], queryFn: () => customersApi.list(), staleTime: 30_000 });
  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (customers.data ?? []).filter((customer) => !needle || customer.name.toLowerCase().includes(needle)).slice(0, 6);
  }, [customers.data, query]);
  const choose = (customer: { id: string; name: string }) => onAnswer({ ...draft, customerId: customer.id, customerName: customer.name });
  if (adding) return <NewCustomerCard name={query.trim()} intro="Add a new customer" onCreated={choose} />;
  return (
    <View style={styles.question}>
      <Text style={theme.type.headline}>Who is this invoice for?</Text>
      <Field label="Find a customer" placeholder="Search customers" value={query} onChangeText={setQuery} autoCorrect={false} />
      <View style={styles.chips}>
        {matches.map((customer) => <Chip key={customer.id} label={customer.name} onPress={() => choose(customer)} />)}
        <Chip label="+ New customer" onPress={() => setAdding(true)} />
      </View>
    </View>
  );
}

function RateQuestion({ index, description, draft, onAnswer }: { index: number; description: string; draft: ProposalDraft; onAnswer: (draft: ProposalDraft) => void }) {
  const theme = useTheme();
  const [rate, setRate] = useState('');
  const valid = /^\d+(\.\d{1,2})?$/.test(rate.trim());
  return (
    <View style={styles.question}>
      <Text style={theme.type.headline}>What do you charge for {description}?</Text>
      <View style={styles.row}>
        <View style={styles.grow}>
          <Field label={`Price for ${description}`} placeholder="0.00" keyboardType="decimal-pad" value={rate} onChangeText={setRate} />
        </View>
        <PillButton
          label="Set price"
          disabled={!valid}
          onPress={() => onAnswer({ ...draft, lines: draft.lines.map((line, lineIndex) => (lineIndex === index ? { ...line, rate: rate.trim() } : line)) })}
        />
      </View>
    </View>
  );
}

/** One question at a time, answered by tapping. Answers edit the draft, and the server reprices it. */
export function GuidedQuestionCard({ question, draft, onAnswer }: { question: GuidedQuestion; draft: ProposalDraft; onAnswer: (draft: ProposalDraft) => void }) {
  const theme = useTheme();
  return (
    <View accessibilityLabel="Next question" style={[styles.card, { backgroundColor: theme.colors.fill, borderColor: 'transparent' }]}>
      {question.kind === 'customer' ? <CustomerQuestion draft={draft} onAnswer={onAnswer} /> : null}
      {question.kind === 'rate' ? <RateQuestion key={question.index} index={question.index} description={question.description} draft={draft} onAnswer={onAnswer} /> : null}
      {question.kind === 'tax' ? (
        <View style={styles.question}>
          <Text style={theme.type.headline}>Are your prices plus GST or including GST?</Text>
          <View style={styles.chips}>
            <Chip label="Plus GST" onPress={() => onAnswer({ ...draft, taxInclusive: false })} />
            <Chip label="Including GST" onPress={() => onAnswer({ ...draft, taxInclusive: true })} />
          </View>
        </View>
      ) : null}
      {question.kind === 'dueDate' ? (
        <View style={styles.question}>
          <Text style={theme.type.headline}>When should it be paid?</Text>
          <View style={styles.chips}>
            {dueDateChoices(draft.issueDate).map((choice) => (
              <Chip key={choice.label} label={choice.label} onPress={() => onAnswer({ ...draft, dueDate: choice.value })} />
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}

function money(amount: number, currency: string) {
  try {
    return new Intl.NumberFormat('en-NZ', { style: 'currency', currency }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

/** Shown after Save draft. Sending happens only from the confirmation step, which names the recipient and amount. */
export function SavedInvoiceCard({ invoiceId, onOpen }: { invoiceId: string; onOpen: () => void }) {
  const theme = useTheme();
  const queryClient = useQueryClient();
  const invoice = useQuery({ queryKey: ['invoice', invoiceId], queryFn: () => invoicesApi.get(invoiceId), retry: false });
  const [confirming, setConfirming] = useState(false);
  const [email, setEmail] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const data = invoice.data ?? null;
  const customerName = data?.customer?.name ?? 'the customer';
  const recipient = (email ?? data?.customer?.email ?? '').trim();
  const recipientValid = EMAIL.test(recipient);

  const send = async () => {
    if (!recipientValid || sending) return;
    setSending(true);
    setError(null);
    try {
      await invoicesApi.send(invoiceId, [recipient]);
      setSentTo(recipient);
      setConfirming(false);
      void queryClient.invalidateQueries({ queryKey: ['invoice', invoiceId] });
    } catch (caught) {
      setError(caught instanceof Error && caught.message ? caught.message : 'The invoice was not sent.');
    } finally {
      setSending(false);
    }
  };

  const link = async (mode: 'copy' | 'share') => {
    setError(null);
    try {
      const share = await invoicesApi.share(invoiceId);
      const url = buildPublicInvoiceUrl(share.shareToken);
      if (mode === 'share') {
        await Share.share({ message: data ? `Invoice ${data.invoiceNumber}: ${url}` : url, url });
        return;
      }
      await Clipboard.setStringAsync(url);
      setNote('Link copied. Anyone with the link can view this invoice.');
    } catch (caught) {
      if (isShareSheetDismissal(caught)) return;
      setError(caught instanceof Error && caught.message ? caught.message : 'Could not create a link.');
    }
  };

  return (
    <Card label="Saved invoice">
      <Text style={theme.type.headline}>{!data ? 'Invoice saved as a draft' : data.status !== 'draft' || sentTo ? `Invoice ${data.invoiceNumber} sent` : `Invoice ${data.invoiceNumber} saved as a draft`}</Text>
      {data ? <Text style={theme.type.subhead}>{customerName} · {money(data.total, data.currency)} · due {dayText(data.dueDate)}</Text> : null}
      {sentTo ? <Text accessibilityRole="text" style={theme.type.callout}>Sent to {sentTo}.</Text> : null}
      {confirming && data && !sentTo ? (
        <View accessibilityLabel="Confirm sending" style={[styles.confirm, { backgroundColor: theme.colors.fill }]}>
          <Text style={theme.type.body}>To: {customerName}</Text>
          <Text style={theme.type.body}>Amount: {money(data.total, data.currency)}</Text>
          <Text style={theme.type.body}>Due: {dayText(data.dueDate)}</Text>
          <Field
            label="Send to email"
            value={email ?? data.customer?.email ?? ''}
            onChangeText={setEmail}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
          />
          <PillButton label={sending ? 'Sending…' : `Send to ${customerName}`} disabled={!recipientValid || sending} onPress={() => { void send(); }} />
          <PillButton label="Not now" variant="ghost" onPress={() => setConfirming(false)} />
        </View>
      ) : (
        <View style={styles.chips}>
          {data && data.status === 'draft' && !sentTo ? <PillButton label="Review and send" onPress={() => setConfirming(true)} /> : null}
          <PillButton label="Copy link" variant="secondary" onPress={() => { void link('copy'); }} />
          <PillButton label="Share" variant="secondary" onPress={() => { void link('share'); }} />
          <PillButton label="Open invoice" variant="ghost" onPress={onOpen} />
        </View>
      )}
      {note ? <Text style={theme.type.footnote}>{note}</Text> : null}
      {error ? <Text accessibilityRole="alert" style={[theme.type.footnote, { color: theme.colors.danger }]}>{error}</Text> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { alignSelf: 'stretch', borderRadius: 22, borderWidth: StyleSheet.hairlineWidth, padding: space.lg, gap: space.md },
  cardHeading: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  cardIcon: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  question: { gap: space.md },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  chip: { borderRadius: radius.pill, paddingHorizontal: space.lg, justifyContent: 'center' },
  field: { gap: space.xs },
  input: { borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 10 },
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: space.sm },
  grow: { flex: 1 },
  confirm: { borderRadius: radius.md, padding: space.md, gap: space.sm },
});
