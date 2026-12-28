import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Send } from 'lucide-react';
import { assistantCardKey, assistantReminderHtml, type AssistantCardOf, type AssistantCardPart } from '@ledgercraft/contracts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ledgerQueryKeys } from '@/features/app-data/useLedgerQueries';
import { invoicesApi } from '@/features/invoices/api/invoicesApi';
import { paymentsApi } from '@/features/payments/api/paymentsApi';
import { saveAssistantExpense } from './assistantApi';
import { EMAIL_PATTERN, dayText, errorText, moneyText } from './assistantFormat';
import { SavedInvoiceCard } from './SavedInvoiceCard';
import { PAYMENT_METHODS, amountValue, expenseFormOf, expenseMissing, expenseRequest, paymentProblem, type PaymentMethod } from './actionCard';

type CardProps<K extends AssistantCardPart['card']['kind']> = {
  id: string;
  card: AssistantCardOf<K>;
  /** Id of what this card already saved, so a finished card cannot be tapped again. */
  doneId?: string;
  onDone: (savedId: string) => void;
};

const SHELL = 'space-y-4 rounded-2xl border border-border bg-card p-4 text-card-foreground sm:p-5';

function Done({ children, to, link }: { children: React.ReactNode; to: string; link: string }) {
  return (
    <section className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-card p-4 text-card-foreground" aria-label="Done">
      <CheckCircle2 className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
      <p role="status" className="min-w-0 flex-1 font-medium text-foreground">{children}</p>
      <Button asChild variant="ghost" size="sm"><Link to={to}>{link}</Link></Button>
    </section>
  );
}

function Choices<T extends string>({ label, options, value, onChange }: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T | null;
  onChange: (value: T) => void;
}) {
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium text-foreground">{label}</p>
      <div className="flex flex-wrap gap-2" role="group" aria-label={label}>
        {options.map((option) => (
          <Button
            key={option.value}
            type="button"
            size="sm"
            className="h-auto min-h-10 max-w-full whitespace-normal rounded-full"
            variant={value === option.value ? 'default' : 'outline'}
            aria-pressed={value === option.value}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </Button>
        ))}
      </div>
    </div>
  );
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

function ExpenseCard({ id, card, doneId, onDone }: CardProps<'expense'>) {
  const [form, setForm] = useState(() => expenseFormOf(card));
  const queryClient = useQueryClient();
  const { busy, error, run } = useSubmit(onDone);
  const field = useId();
  if (doneId) return <Done to="/expenses" link="Open expenses">Expense saved as pending under Expenses.</Done>;
  const missing = expenseMissing(form);
  return (
    <form
      className={SHELL}
      aria-label="New expense"
      onSubmit={(event) => {
        event.preventDefault();
        const body = expenseRequest(form);
        if (!body) return;
        void run(async () => {
          const saved = await saveAssistantExpense(body, assistantCardKey(id));
          void queryClient.invalidateQueries({ queryKey: ledgerQueryKeys.expenses });
          return saved.id;
        }, 'The expense was not saved.');
      }}
    >
      <div>
        <h2 className="text-lg font-semibold text-foreground">New expense</h2>
        <p className="mt-1 text-sm text-muted-foreground">Nothing is saved until you tap Save expense.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={`${field}-amount`}>Amount paid ({card.currency})</Label>
          <Input id={`${field}-amount`} inputMode="decimal" placeholder="0.00" value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })} />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${field}-date`}>Date</Label>
          <Input id={`${field}-date`} type="date" value={form.date} onChange={(event) => setForm({ ...form, date: event.target.value })} />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${field}-description`}>What was it for?</Label>
          <Input id={`${field}-description`} maxLength={200} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${field}-vendor`}>Bought from (optional)</Label>
          <Input id={`${field}-vendor`} maxLength={200} value={form.vendorName} onChange={(event) => setForm({ ...form, vendorName: event.target.value })} />
        </div>
      </div>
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
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={busy || missing !== null}>{busy ? 'Saving…' : 'Save expense'}</Button>
        {missing ? <p className="text-sm text-muted-foreground">{missing}</p> : null}
      </div>
    </form>
  );
}

function PaymentCard({ id, card, doneId, onDone }: CardProps<'payment'>) {
  const [amount, setAmount] = useState(card.amount);
  const [date, setDate] = useState(card.date);
  const [method, setMethod] = useState<PaymentMethod>('bank_transfer');
  const queryClient = useQueryClient();
  const { busy, error, run } = useSubmit(onDone);
  const field = useId();
  if (doneId) return <Done to={`/invoices/${card.invoiceId}`} link="Open invoice">Payment recorded for {card.invoiceNumber}.</Done>;
  const problem = paymentProblem(card, amount, date);
  const value = amountValue(amount);
  const left = value ? Number(card.balanceDue) - Number(value) : 0;
  return (
    <form
      className={SHELL}
      aria-label={`Payment for ${card.invoiceNumber}`}
      onSubmit={(event) => {
        event.preventDefault();
        if (problem || !value) return;
        void run(async () => {
          const saved = await paymentsApi.create({ invoiceId: card.invoiceId, paymentMethod: method, amount: value, paymentDate: date }, assistantCardKey(id));
          for (const queryKey of [ledgerQueryKeys.invoices, ledgerQueryKeys.payments, ['invoice', card.invoiceId], ['dashboard'], ['reports']]) {
            void queryClient.invalidateQueries({ queryKey });
          }
          return saved.id;
        }, 'The payment was not recorded.');
      }}
    >
      <div>
        <h2 className="text-lg font-semibold text-foreground">Record payment</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {card.customerName} · {card.invoiceNumber} · {moneyText(Number(card.balanceDue), card.currency)} owing
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={`${field}-amount`}>Amount paid ({card.currency})</Label>
          <Input id={`${field}-amount`} inputMode="decimal" value={amount} aria-invalid={!value} onChange={(event) => setAmount(event.target.value)} />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${field}-date`}>Date paid</Label>
          <Input id={`${field}-date`} type="date" value={date} onChange={(event) => setDate(event.target.value)} />
        </div>
      </div>
      <Choices label="How was it paid?" options={PAYMENT_METHODS} value={method} onChange={(next: PaymentMethod) => setMethod(next)} />
      <p className="text-sm text-muted-foreground">
        {problem ?? (left > 0 ? `Leaves ${moneyText(left, card.currency)} owing.` : 'This pays the invoice in full.')}
      </p>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <Button type="submit" disabled={busy || problem !== null}>
        {busy ? 'Recording…' : value && !problem ? `Record ${moneyText(Number(value), card.currency)}` : 'Record payment'}
      </Button>
    </form>
  );
}

function ReminderCard({ id, card, doneId, onDone }: CardProps<'reminder'>) {
  const [message, setMessage] = useState(card.message);
  const [email, setEmail] = useState('');
  const [editing, setEditing] = useState(false);
  const queryClient = useQueryClient();
  const { busy, error, run } = useSubmit(onDone);
  const field = useId();
  if (doneId) return <Done to={`/invoices/${card.invoiceId}`} link="Open invoice">Reminder sent to {card.customerName} for {card.invoiceNumber}.</Done>;
  const recipient = card.customerEmail ?? email.trim();
  const canSend = EMAIL_PATTERN.test(recipient);
  return (
    <section className={SHELL} aria-label={`Reminder for ${card.invoiceNumber}`}>
      <div>
        <h2 className="text-lg font-semibold text-foreground">Remind {card.customerName}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {card.invoiceNumber} · {moneyText(Number(card.balanceDue), card.currency)} ·{' '}
          {card.daysOverdue > 0 ? `${card.daysOverdue} ${card.daysOverdue === 1 ? 'day' : 'days'} overdue` : `due ${dayText(card.dueDate)}`}
        </p>
      </div>
      <div className="space-y-2 rounded-xl bg-muted/60 p-3 text-sm">
        {card.customerEmail ? (
          <p className="break-words text-muted-foreground">To <span className="font-medium text-foreground">{card.customerEmail}</span></p>
        ) : (
          <div className="space-y-1.5">
            <Label htmlFor={`${field}-email`}>{card.customerName} has no email saved. Send to</Label>
            <Input id={`${field}-email`} type="email" inputMode="email" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="name@example.co.nz" value={email} onChange={(event) => setEmail(event.target.value)} />
          </div>
        )}
        <p className="font-medium text-foreground">{card.subject}</p>
        {editing ? (
          <>
            <Label htmlFor={`${field}-message`} className="sr-only">Reminder message</Label>
            <textarea
              id={`${field}-message`}
              value={message}
              maxLength={1_000}
              rows={9}
              onChange={(event) => setMessage(event.target.value)}
              className="w-full rounded-xl border border-border bg-card p-3 text-base text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </>
        ) : <p className="whitespace-pre-wrap text-foreground">{message}</p>}
      </div>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          disabled={busy || !canSend || !message.trim()}
          onClick={() => void run(async () => {
            await invoicesApi.remind(card.invoiceId, { to: [recipient], subject: card.subject, html: assistantReminderHtml(message) }, assistantCardKey(id));
            void queryClient.invalidateQueries({ queryKey: ['invoice', card.invoiceId] });
            return card.invoiceId;
          }, 'The reminder was not sent.')}
        >
          <Send className="mr-2 h-4 w-4" aria-hidden="true" /> {busy ? 'Sending…' : 'Send reminder'}
        </Button>
        <Button type="button" variant="ghost" onClick={() => setEditing((value) => !value)}>{editing ? 'Done editing' : 'Edit message'}</Button>
      </div>
    </section>
  );
}

/** A prepared action. Nothing happens until the owner taps the card's main button. */
export function ActionCard({ part, doneId, onDone }: { part: AssistantCardPart; doneId?: string; onDone: (savedId: string) => void }) {
  const { id, card } = part;
  if (card.kind === 'expense') return <ExpenseCard id={id} card={card} doneId={doneId} onDone={onDone} />;
  if (card.kind === 'payment') return <PaymentCard id={id} card={card} doneId={doneId} onDone={onDone} />;
  if (card.kind === 'reminder') return <ReminderCard id={id} card={card} doneId={doneId} onDone={onDone} />;
  return <SavedInvoiceCard invoiceId={card.invoiceId} opened />;
}
