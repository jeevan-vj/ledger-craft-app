import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { assistantCardKey, assistantReminderHtml, type AssistantCardOf, type AssistantCardPart } from '@ledgercraft/contracts';
import { PillButton, SmartDatePicker } from '@/components/ui';
import { saveAssistantExpense } from '@/features/assistant/api/assistantApi';
import { PAYMENT_METHODS, amountValue, expenseFormOf, expenseMissing, expenseRequest, paymentProblem, type PaymentMethod } from '@/features/assistant/model/actionCard';
import { invoicesApi } from '@/features/invoices/api/invoicesApi';
import { invoiceDetailQueryKey, recordInvoicePayment } from '@/features/payments/paymentQueries';
import { useTheme } from '@/theme';
import { radius, space } from '@/theme/tokens';
import { Card, Chip, EMAIL, Field, SavedDocumentCard, dayText, errorText, money } from './ChatCards';

type CardProps<K extends AssistantCardPart['card']['kind']> = Readonly<{
  id: string;
  card: AssistantCardOf<K>;
  /** Id of what this card already saved, so a finished card cannot be tapped again. */
  doneId?: string;
  onDone: (savedId: string) => void;
  onOpen: (href: string) => void;
}>;

function Done({ text, link, onPress }: { text: string; link: string; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Card label="Done">
      <View style={styles.done}>
        <Feather name="check-circle" size={20} color={theme.colors.success} />
        <Text accessibilityLiveRegion="polite" style={[theme.type.callout, styles.grow]}>{text}</Text>
      </View>
      <PillButton label={link} variant="ghost" onPress={onPress} />
    </Card>
  );
}

function Heading({ title, detail }: { title: string; detail: string }) {
  const theme = useTheme();
  return (
    <View style={styles.heading}>
      <Text accessibilityRole="header" style={theme.type.headline}>{title}</Text>
      <Text style={theme.type.subhead}>{detail}</Text>
    </View>
  );
}

function Choices<T extends string>({ label, options, value, onChange }: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T | null;
  onChange: (value: T) => void;
}) {
  const theme = useTheme();
  return (
    <View style={styles.choices}>
      <Text style={theme.type.footnote}>{label}</Text>
      <View accessibilityLabel={label} style={styles.chips}>
        {options.map((option) => <Chip key={option.value} label={option.label} selected={value === option.value} onPress={() => onChange(option.value)} />)}
      </View>
    </View>
  );
}

function Problem({ text }: { text: string | null }) {
  const theme = useTheme();
  return text ? <Text accessibilityRole="alert" style={[theme.type.footnote, { color: theme.colors.danger }]}>{text}</Text> : null;
}

function useSubmit(onDone: (id: string) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (action: () => Promise<string>, fallback: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      onDone(await action());
    } catch (caught) {
      setError(errorText(caught, fallback));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

function ExpenseCard({ id, card, doneId, onDone, onOpen }: CardProps<'expense'>) {
  const theme = useTheme();
  const [form, setForm] = useState(() => expenseFormOf(card));
  const { busy, error, run } = useSubmit(onDone);
  if (doneId) return <Done text="Expense saved as pending under Expenses." link="Open expenses" onPress={() => onOpen('/expenses')} />;
  const missing = expenseMissing(form);
  const save = () => {
    const body = expenseRequest(form);
    if (body) void run(async () => (await saveAssistantExpense(body, assistantCardKey(id))).id, 'The expense was not saved.');
  };
  return (
    <Card label="New expense">
      <Heading title="New expense" detail="Nothing is saved until you tap Save expense." />
      <Field label={`Amount paid (${card.currency})`} placeholder="0.00" keyboardType="decimal-pad" value={form.amount} onChangeText={(amount) => setForm({ ...form, amount })} />
      <Field label="What was it for?" maxLength={200} value={form.description} onChangeText={(description) => setForm({ ...form, description })} />
      <Field label="Bought from (optional)" maxLength={200} value={form.vendorName} onChangeText={(vendorName) => setForm({ ...form, vendorName })} />
      <SmartDatePicker label="Date" value={form.date} showPresets={false} onChangeDate={(date) => setForm({ ...form, date })} />
      <Choices
        label="Did the price include GST?"
        options={[{ value: 'included', label: `Yes, ${card.gstRate}% included` }, { value: 'none', label: 'No GST' }]}
        value={form.gst}
        onChange={(gst) => setForm({ ...form, gst })}
      />
      {card.categories.length > 0 ? (
        <Choices
          label="Category (optional)"
          options={card.categories.map((category) => ({ value: category.id, label: category.name }))}
          value={form.categoryId}
          onChange={(categoryId) => setForm({ ...form, categoryId: form.categoryId === categoryId ? null : categoryId })}
        />
      ) : null}
      {missing ? <Text style={theme.type.footnote}>{missing}</Text> : null}
      <Problem text={error} />
      <PillButton label="Save expense" loading={busy} disabled={missing !== null} onPress={save} />
    </Card>
  );
}

function PaymentCard({ id, card, doneId, onDone, onOpen }: CardProps<'payment'>) {
  const theme = useTheme();
  const queryClient = useQueryClient();
  const [amount, setAmount] = useState(card.amount);
  const [date, setDate] = useState(card.date);
  const [method, setMethod] = useState<PaymentMethod>('bank_transfer');
  const { busy, error, run } = useSubmit(onDone);
  if (doneId) return <Done text={`Payment recorded for ${card.invoiceNumber}.`} link="Open invoice" onPress={() => onOpen(`/invoices/${card.invoiceId}`)} />;
  const problem = paymentProblem(card, amount, date);
  const value = amountValue(amount);
  const left = value ? Number(card.balanceDue) - Number(value) : 0;
  const record = () => {
    if (problem || !value) return;
    void run(async () => {
      const payment = await recordInvoicePayment(queryClient, { invoiceId: card.invoiceId, paymentMethod: method, amount: value, paymentDate: date }, assistantCardKey(id));
      void queryClient.invalidateQueries({ queryKey: ['invoice', card.invoiceId] });
      return payment.id;
    }, 'The payment was not recorded.');
  };
  return (
    <Card label={`Payment for ${card.invoiceNumber}`}>
      <Heading title="Record payment" detail={`${card.customerName} · ${card.invoiceNumber} · ${money(Number(card.balanceDue), card.currency)} owing`} />
      <Field label={`Amount paid (${card.currency})`} keyboardType="decimal-pad" value={amount} onChangeText={setAmount} />
      <SmartDatePicker label="Date paid" value={date} showPresets={false} onChangeDate={setDate} />
      <Choices label="How was it paid?" options={PAYMENT_METHODS} value={method} onChange={setMethod} />
      <Text style={theme.type.footnote}>{problem ?? (left > 0 ? `Leaves ${money(left, card.currency)} owing.` : 'This pays the invoice in full.')}</Text>
      <Problem text={error} />
      <PillButton label={value && !problem ? `Record ${money(Number(value), card.currency)}` : 'Record payment'} loading={busy} disabled={problem !== null} onPress={record} />
    </Card>
  );
}

function ReminderCard({ id, card, doneId, onDone, onOpen }: CardProps<'reminder'>) {
  const theme = useTheme();
  const queryClient = useQueryClient();
  const [message, setMessage] = useState(card.message);
  const [email, setEmail] = useState('');
  const [editing, setEditing] = useState(false);
  const { busy, error, run } = useSubmit(onDone);
  if (doneId) return <Done text={`Reminder sent to ${card.customerName} for ${card.invoiceNumber}.`} link="Open invoice" onPress={() => onOpen(`/invoices/${card.invoiceId}`)} />;
  const recipient = card.customerEmail ?? email.trim();
  const when = card.daysOverdue > 0 ? `${card.daysOverdue} ${card.daysOverdue === 1 ? 'day' : 'days'} overdue` : `due ${dayText(card.dueDate)}`;
  const send = () => run(async () => {
    await invoicesApi.remind(card.invoiceId, { to: [recipient], subject: card.subject, html: assistantReminderHtml(message) }, assistantCardKey(id));
    void queryClient.invalidateQueries({ queryKey: invoiceDetailQueryKey(card.invoiceId) });
    return card.invoiceId;
  }, 'The reminder was not sent.');
  return (
    <Card label={`Reminder for ${card.invoiceNumber}`}>
      <Heading title={`Remind ${card.customerName}`} detail={`${card.invoiceNumber} · ${money(Number(card.balanceDue), card.currency)} · ${when}`} />
      {card.customerEmail
        ? <Text style={theme.type.footnote}>To {card.customerEmail}</Text>
        : <Field label={`${card.customerName} has no email saved. Send to`} placeholder="name@example.co.nz" keyboardType="email-address" autoCapitalize="none" autoCorrect={false} value={email} onChangeText={setEmail} />}
      {editing
        ? <Field label="Reminder message" multiline maxLength={1_000} value={message} onChangeText={setMessage} style={styles.message} />
        : <View style={[styles.preview, { backgroundColor: theme.colors.fill }]}><Text style={theme.type.callout}>{card.subject}</Text><Text style={theme.type.body}>{message}</Text></View>}
      <Problem text={error} />
      <PillButton label="Send reminder" loading={busy} disabled={!EMAIL.test(recipient) || !message.trim()} onPress={() => { void send(); }} />
      <PillButton label={editing ? 'Done editing' : 'Edit message'} variant="ghost" onPress={() => setEditing((open) => !open)} />
    </Card>
  );
}

/** A prepared action. Nothing happens until the owner taps the card's main button. */
export function ActionCard({ part, ...rest }: Readonly<{ part: AssistantCardPart; doneId?: string; onDone: (savedId: string) => void; onOpen: (href: string) => void }>) {
  const { id, card } = part;
  if (card.kind === 'expense') return <ExpenseCard id={id} card={card} {...rest} />;
  if (card.kind === 'payment') return <PaymentCard id={id} card={card} {...rest} />;
  if (card.kind === 'reminder') return <ReminderCard id={id} card={card} {...rest} />;
  return <SavedDocumentCard kind="invoice" id={card.invoiceId} opened onOpen={rest.onOpen} />;
}

const styles = StyleSheet.create({
  done: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  grow: { flex: 1 },
  heading: { gap: space.xs },
  choices: { gap: space.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  preview: { borderRadius: radius.md, padding: space.md, gap: space.sm },
  message: { minHeight: 200, textAlignVertical: 'top' },
});
