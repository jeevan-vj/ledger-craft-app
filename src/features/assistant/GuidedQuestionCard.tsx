import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { customersApi } from '@/features/customers/api/customersApi';
import { realCalendarDay, type ProposalDraft } from './assistantDraft';
import { dueDateChoices, type GuidedQuestion } from './guidedQuestion';
import { NewCustomerCard } from './NewCustomerCard';

type GuidedQuestionCardProps = {
  question: GuidedQuestion;
  kind?: 'invoice' | 'quote';
  draft: ProposalDraft;
  onAnswer: (draft: ProposalDraft) => void;
};

function Ask({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-center gap-2 font-medium text-foreground">
      <Sparkles className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
      {children}
    </p>
  );
}

function CustomerQuestion({ kind = 'invoice', draft, onAnswer }: Omit<GuidedQuestionCardProps, 'question'>) {
  const [query, setQuery] = useState(draft.customerName);
  const [adding, setAdding] = useState(false);
  const customers = useQuery({ queryKey: ['customers', 'assistant-picker'], queryFn: () => customersApi.list(), staleTime: 30_000 });
  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (customers.data ?? []).filter((customer) => !needle || customer.name.toLowerCase().includes(needle)).slice(0, 6);
  }, [customers.data, query]);
  const choose = (customer: { id: string; name: string }) => onAnswer({ ...draft, customerId: customer.id, customerName: customer.name });

  if (adding) return <NewCustomerCard name={query.trim()} intro="Add a new customer" purpose={kind} onCreated={choose} />;
  return (
    <div className="space-y-3">
      <Ask>Who is this {kind} for?</Ask>
      <div className="space-y-1.5">
        <Label htmlFor="guided-customer" className="sr-only">Find a customer</Label>
        <Input id="guided-customer" placeholder="Search customers" value={query} autoComplete="off" onChange={(event) => setQuery(event.target.value)} />
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Customers">
        {matches.map((customer) => (
          <Button key={customer.id} type="button" variant="outline" size="sm" onClick={() => choose(customer)}>{customer.name}</Button>
        ))}
        <Button type="button" variant="secondary" size="sm" onClick={() => setAdding(true)}>+ New customer</Button>
      </div>
    </div>
  );
}

function RateQuestion({ index, description, draft, onAnswer }: { index: number; description: string } & Omit<GuidedQuestionCardProps, 'question'>) {
  const [rate, setRate] = useState('');
  const valid = /^\d+(\.\d{1,2})?$/.test(rate.trim());
  const id = `guided-rate-${index}`;
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!valid) return;
        onAnswer({ ...draft, lines: draft.lines.map((line, lineIndex) => (lineIndex === index ? { ...line, rate: rate.trim() } : line)) });
      }}
    >
      <Ask>What do you charge for {description}?</Ask>
      <div className="flex max-w-xs items-end gap-2">
        <div className="min-w-0 flex-1 space-y-1.5">
          <Label htmlFor={id} className="sr-only">Price for {description}</Label>
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden="true">$</span>
            <Input id={id} inputMode="decimal" className="pl-7" placeholder="0.00" value={rate} onChange={(event) => setRate(event.target.value)} />
          </div>
        </div>
        <Button type="submit" disabled={!valid}>Set price</Button>
      </div>
    </form>
  );
}

function DueDateQuestion({ kind = 'invoice', draft, onAnswer }: Omit<GuidedQuestionCardProps, 'question'>) {
  const choices = dueDateChoices(draft.issueDate, kind);
  // Browsers fire change while a year is half typed (0002-…), so a picked date waits for Set date.
  const [picked, setPicked] = useState('');
  const valid = realCalendarDay(picked) && (!realCalendarDay(draft.issueDate) || picked >= draft.issueDate);
  return (
    <div className="space-y-3">
      <Ask>{kind === 'quote' ? 'How long is this quote good for?' : 'When should it be paid?'}</Ask>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={kind === 'quote' ? 'Valid until choices' : 'Due date choices'}>
        {choices.map((choice) => (
          <Button key={choice.label} type="button" variant="outline" size="sm" onClick={() => onAnswer({ ...draft, dueDate: choice.value })}>{choice.label}</Button>
        ))}
      </div>
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (valid) onAnswer({ ...draft, dueDate: picked });
        }}
      >
        <Label htmlFor="guided-due" className="sr-only">{kind === 'quote' ? 'Pick the last valid day' : 'Pick a due date'}</Label>
        <Input id="guided-due" type="date" className="h-9 w-auto" min={draft.issueDate} value={picked} onChange={(event) => setPicked(event.target.value)} />
        <Button type="submit" size="sm" disabled={!valid}>Set date</Button>
      </form>
    </div>
  );
}

/** One question at a time, answered by tapping. Answers edit the draft, and the server reprices it. */
export function GuidedQuestionCard({ question, kind, draft, onAnswer }: GuidedQuestionCardProps) {
  return (
    <section aria-label="Next question" className="rounded-2xl bg-muted/60 p-4">
      {question.kind === 'customer' && <CustomerQuestion kind={kind} draft={draft} onAnswer={onAnswer} />}
      {question.kind === 'rate' && <RateQuestion key={question.index} index={question.index} description={question.description} draft={draft} onAnswer={onAnswer} />}
      {question.kind === 'tax' && (
        <div className="space-y-3">
          <Ask>Are your prices plus GST or including GST?</Ask>
          <div className="flex flex-wrap gap-2" role="group" aria-label="GST treatment">
            <Button type="button" variant="outline" size="sm" onClick={() => onAnswer({ ...draft, taxInclusive: false })}>Plus GST</Button>
            <Button type="button" variant="outline" size="sm" onClick={() => onAnswer({ ...draft, taxInclusive: true })}>Including GST</Button>
          </div>
        </div>
      )}
      {question.kind === 'dueDate' && <DueDateQuestion kind={kind} draft={draft} onAnswer={onAnswer} />}
    </section>
  );
}
