import React, { useMemo, useRef, useState } from 'react';
import { Share, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Feather } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AppPressable, PillButton, SmartDatePicker } from '@/components/ui';
import { customersApi } from '@/features/customers/api/customersApi';
import { invoicesApi } from '@/features/invoices/api/invoicesApi';
import { buildPublicInvoiceUrl } from '@/features/invoices/invoiceSharing';
import { itemsApi } from '@/features/items/api/itemsApi';
import { quotesApi } from '@/features/quotes/api/quotesApi';
import { buildPublicQuoteUrl } from '@/features/quotes/quoteSharing';
import { dueDateChoices, type GuidedQuestion } from '@/features/assistant/model/guidedQuestion';
import type { DraftLine, ProposalDraft } from '@/features/assistant/model/proposalDraft';
import { randomId } from '@/utils/id';
import { isShareSheetDismissal } from '@/utils/shareSheet';
import { useTheme } from '@/theme';
import { control, radius, space } from '@/theme/tokens';

/** 2027-01-02 → 2 Jan 2027; anything else is shown as given. */
export const dayText = (value: string) => {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : null;
  return date && !Number.isNaN(date.getTime())
    ? date.toLocaleDateString('en-NZ', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
    : value;
};

export const EMAIL = /^\S+@\S+\.\S+$/;

export function errorText(caught: unknown, fallback: string): string {
  return caught instanceof Error && caught.message ? caught.message : fallback;
}

export function Chip({ label, onPress, selected }: { label: string; onPress: () => void; selected?: boolean }) {
  const theme = useTheme();
  return (
    <AppPressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={selected === undefined ? undefined : { selected }}
      onPress={onPress}
      style={[styles.chip, { minHeight: control.touchTarget, backgroundColor: selected ? theme.colors.accent : theme.colors.accentFill }]}
    >
      <Text style={[theme.type.callout, { color: selected ? theme.colors.accentForeground : theme.colors.accentText }]}>{label}</Text>
    </AppPressable>
  );
}

export function Field(props: React.ComponentProps<typeof TextInput> & { label: string }) {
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

export function Card({ label, children }: { label: string; children: React.ReactNode }) {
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
export function NewCustomerCard({ name, intro, purpose = 'invoice', hidden, onCreated, onCancel }: {
  name: string;
  intro?: string;
  purpose?: 'invoice' | 'quote';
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
      setError(errorText(caught, 'The customer was not added.'));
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
        {name.trim() ? `${name.trim()} isn't a customer yet. ` : ''}Add their details. The email is where the {purpose} will be sent. Nothing is saved until you tap Add customer.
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

function CustomerQuestion({ kind, draft, onAnswer }: { kind: 'invoice' | 'quote'; draft: ProposalDraft; onAnswer: (draft: ProposalDraft) => void }) {
  const theme = useTheme();
  const [query, setQuery] = useState(draft.customerName ?? '');
  const [adding, setAdding] = useState(false);
  const customers = useQuery({ queryKey: ['customers', 'assistant-picker'], queryFn: () => customersApi.list(), staleTime: 30_000 });
  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (customers.data ?? []).filter((customer) => !needle || customer.name.toLowerCase().includes(needle)).slice(0, 6);
  }, [customers.data, query]);
  const choose = (customer: { id: string; name: string }) => onAnswer({ ...draft, customerId: customer.id, customerName: customer.name });
  if (adding) return <NewCustomerCard name={query.trim()} intro="Add a new customer" purpose={kind} onCreated={choose} />;
  return (
    <View style={styles.question}>
      <Text style={theme.type.headline}>Who is this {kind} for?</Text>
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
export function GuidedQuestionCard({ question, kind = 'invoice', draft, onAnswer }: { question: GuidedQuestion; kind?: 'invoice' | 'quote'; draft: ProposalDraft; onAnswer: (draft: ProposalDraft) => void }) {
  const theme = useTheme();
  const [pickedDate, setPickedDate] = useState<string | null>(null);
  return (
    <View accessibilityLabel="Next question" style={[styles.card, { backgroundColor: theme.colors.fill, borderColor: 'transparent' }]}>
      {question.kind === 'customer' ? <CustomerQuestion kind={kind} draft={draft} onAnswer={onAnswer} /> : null}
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
          <Text style={theme.type.headline}>{kind === 'quote' ? 'How long is this quote good for?' : 'When should it be paid?'}</Text>
          <View style={styles.chips}>
            {dueDateChoices(draft.issueDate, kind).map((choice) => (
              <Chip key={choice.label} label={choice.label} onPress={() => onAnswer({ ...draft, dueDate: choice.value })} />
            ))}
            <Chip label="Pick a date" onPress={() => setPickedDate((open) => open ?? dueDateChoices(draft.issueDate, kind)[0]?.value ?? draft.issueDate)} />
          </View>
          {pickedDate ? (
            <>
              <SmartDatePicker label={kind === 'quote' ? 'Valid until' : 'Due date'} value={pickedDate} showPresets={false} minimumDate={new Date(`${draft.issueDate}T00:00:00`)} onChangeDate={setPickedDate} />
              <PillButton label="Set date" onPress={() => onAnswer({ ...draft, dueDate: pickedDate })} />
            </>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/** Adds a line by tapping a saved item, or by naming new work. Its price is asked next if there is none. */
export function AddLine({ onAdd }: { onAdd: (line: DraftLine) => void }) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const items = useQuery({ queryKey: ['items', 'assistant-picker'], queryFn: () => itemsApi.list(), staleTime: 30_000, enabled: open, retry: false });
  if (!open) return <PillButton label="Add a line" variant="ghost" icon={<Feather name="plus" size={16} color={theme.colors.text} />} onPress={() => setOpen(true)} />;
  const add = (line: DraftLine) => {
    onAdd(line);
    setOpen(false);
    setQuery('');
  };
  const typed = query.trim();
  const needle = typed.toLowerCase();
  const found = (items.data?.items ?? []).filter((item) => item.isActive !== false && (!needle || item.name.toLowerCase().includes(needle))).slice(0, 8);
  return (
    <View accessibilityLabel="Add a line" style={[styles.confirm, { backgroundColor: theme.colors.fill }]}>
      <Field label="Find an item or type new work" maxLength={200} value={query} onChangeText={setQuery} autoCorrect={false} style={{ backgroundColor: theme.colors.surface }} />
      <View style={styles.chips}>
        {found.map((item) => {
          const price = item.salePrice == null ? '' : Number(item.salePrice).toFixed(2);
          return <Chip key={item.id} label={price ? `${item.name} · $${price}` : item.name} onPress={() => add({ description: item.name.slice(0, 200), quantity: '1', rate: price, unit: item.unit?.slice(0, 20) || null, itemId: item.id })} />;
        })}
        {typed && !found.some((item) => item.name.toLowerCase() === needle)
          ? <Chip label={`Add “${typed}”`} onPress={() => add({ description: typed, quantity: '1', rate: '', unit: null, itemId: null })} />
          : null}
      </View>
      <PillButton label="Not now" variant="ghost" onPress={() => setOpen(false)} />
    </View>
  );
}

export function money(amount: number, currency: string) {
  try {
    return new Intl.NumberFormat('en-NZ', { style: 'currency', currency }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

type SavedDocument = { number: string; status: string; customerName: string; email: string; total: number; currency: string; dueDate: string };

const DOCUMENTS = {
  invoice: {
    noun: 'Invoice',
    due: 'Due',
    queryKey: (id: string) => ['invoice', id],
    load: async (id: string): Promise<SavedDocument | null> => {
      const invoice = await invoicesApi.get(id);
      return invoice && {
        number: invoice.invoiceNumber, status: invoice.status, customerName: invoice.customer?.name ?? 'the customer',
        email: invoice.customer?.email ?? '', total: invoice.total, currency: invoice.currency, dueDate: invoice.dueDate,
      };
    },
    send: (id: string, to: string, _key: string): Promise<unknown> => invoicesApi.send(id, [to]),
    link: async (id: string) => buildPublicInvoiceUrl((await invoicesApi.share(id)).shareToken),
  },
  quote: {
    noun: 'Quote',
    due: 'Valid until',
    queryKey: (id: string) => ['quotes', 'assistant', id],
    load: async (id: string): Promise<SavedDocument | null> => {
      const quote = await quotesApi.get(id);
      return {
        number: quote.quoteNumber, status: quote.status, customerName: quote.customerName ?? 'the customer',
        email: quote.customerDetails?.email ?? '', total: Number(quote.total), currency: quote.currency, dueDate: quote.expiryDate,
      };
    },
    send: (id: string, to: string, key: string): Promise<unknown> => quotesApi.send(id, { to: [to] }, key),
    link: async (id: string) => buildPublicQuoteUrl((await quotesApi.share(id)).shareToken),
  },
};

function headline(noun: string, data: SavedDocument | null, sent: boolean, opened: boolean) {
  if (!data) return opened ? noun : `${noun} saved as a draft`;
  if (opened && !sent) return `${noun} ${data.number} · ${data.status.replace(/_/g, ' ')}`;
  return sent || data.status !== 'draft' ? `${noun} ${data.number} sent` : `${noun} ${data.number} saved as a draft`;
}

/**
 * Shown after Save draft, or when the owner asks to see one. Sending happens only from the
 * confirmation step, which names the recipient and amount.
 */
export function SavedDocumentCard({ kind, id, opened = false, onOpen }: { kind: 'invoice' | 'quote'; id: string; opened?: boolean; onOpen: (href: string) => void }) {
  const theme = useTheme();
  const queryClient = useQueryClient();
  const document = DOCUMENTS[kind];
  const lower = document.noun.toLowerCase();
  const query = useQuery({ queryKey: document.queryKey(id), queryFn: () => document.load(id), retry: false });
  const [confirming, setConfirming] = useState(false);
  const [email, setEmail] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // One key per card: a retry after a lost response must not deliver twice.
  const attemptKey = useRef(randomId());
  const data = query.data ?? null;
  const customerName = data?.customerName ?? 'the customer';
  const recipient = (email ?? data?.email ?? '').trim();
  const recipientValid = EMAIL.test(recipient);

  const send = async () => {
    if (!recipientValid || sending) return;
    setSending(true);
    setError(null);
    try {
      await document.send(id, recipient, attemptKey.current);
      setSentTo(recipient);
      setConfirming(false);
      void queryClient.invalidateQueries({ queryKey: document.queryKey(id) });
    } catch (caught) {
      setError(errorText(caught, `The ${lower} was not sent.`));
    } finally {
      setSending(false);
    }
  };

  const link = async (mode: 'copy' | 'share') => {
    setError(null);
    try {
      const url = await document.link(id);
      if (mode === 'share') {
        await Share.share({ message: data ? `${document.noun} ${data.number}: ${url}` : url, url });
        return;
      }
      await Clipboard.setStringAsync(url);
      setNote(`Link copied. Anyone with the link can view this ${lower}.`);
    } catch (caught) {
      if (isShareSheetDismissal(caught)) return;
      setError(errorText(caught, 'Could not create a link.'));
    }
  };

  return (
    <Card label={opened ? document.noun : `Saved ${lower}`}>
      <Text style={theme.type.headline}>{headline(document.noun, data, sentTo !== null, opened)}</Text>
      {data ? <Text style={theme.type.subhead}>{customerName} · {money(data.total, data.currency)} · {document.due.toLowerCase()} {dayText(data.dueDate)}</Text> : null}
      {query.isError && !data ? <Text style={theme.type.footnote}>{`Couldn't load this ${lower}. You can find it under ${document.noun}s.`}</Text> : null}
      {sentTo ? <Text accessibilityRole="text" style={theme.type.callout}>Sent to {sentTo}.</Text> : null}
      {confirming && data && !sentTo ? (
        <View accessibilityLabel="Confirm sending" style={[styles.confirm, { backgroundColor: theme.colors.fill }]}>
          <Text style={theme.type.body}>To: {customerName}</Text>
          <Text style={theme.type.body}>Amount: {money(data.total, data.currency)}</Text>
          <Text style={theme.type.body}>{document.due}: {dayText(data.dueDate)}</Text>
          <Field
            label="Send to email"
            value={email ?? data.email}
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
          <PillButton label={`Open ${lower}`} variant="ghost" onPress={() => onOpen(`/${kind}s/${id.toLowerCase()}`)} />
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
