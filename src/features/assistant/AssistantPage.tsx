import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowUp, History, MessageSquarePlus, Square, Trash2 } from 'lucide-react';
import type { AssistantConversationSummary, AssistantPart, AssistantProposal, AssistantSuggestedReply, AssistantTurnRequest } from '@ledgercraft/contracts';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/layout/PageHeader';
import { useAuth } from '@/context/StableAuthContext';
import { conversationsApi } from '@/features/conversations/api/conversationsApi';
import { AssistantApiError, AssistantTurnPending, askAssistant, cancelAssistantTurn, getAssistantStarters, getAssistantTurn, listAssistantConversations, saveAssistantDraft } from './assistantApi';
import { applyAssistantStreamEvent } from './assistantStream';
import { readAssistantFailure } from './assistantFailure';
import { canSaveDraft, carryEdits, draftFromProposal, editsForSave, pickedCustomer, proposalIsDirty, type ProposalDraft } from './assistantDraft';
import { clearProposalEdits, PROPOSAL_EDITS_DEBOUNCE_MS, proposalLineSignature, readProposalEdits, writeProposalEdits } from './proposalEditsStorage';
import { assistantConversationKey, assistantSessionLabel, assistantTurnKey } from './assistantSession';
import { transcriptFromConversation, type TranscriptItem } from './assistantTranscript';
import { suggestedRepliesOf } from './suggestedReplies';
import { ActionCard } from './ActionCards';
import { repliesAfter, type CardKind } from './actionCard';
import { RichText } from './RichText';
import { InvoiceProposalCard } from './InvoiceProposalCard';
import { GuidedQuestionCard } from './GuidedQuestionCard';
import { NewCustomerCard } from './NewCustomerCard';
import { SavedDocumentCard } from './SavedInvoiceCard';
import { earlierDraftLabel, nextGuidedQuestion, repeatsCardQuestion } from './guidedQuestion';
import { readSavedInvoices, rememberSavedInvoice } from './savedInvoices';
import { useAssistantCapability } from './useAssistantCapability';

function FormLink() {
  return <Link className="font-medium text-foreground underline underline-offset-4" to="/invoices/new">Open the invoice form</Link>;
}

function AssistantFallback() {
  return (
    <div className="mx-auto max-w-xl">
      <PageHeader title="Assistant is off" description="The assistant is not available for this business. Invoices, expenses, and the other forms still work." />
      <p className="text-sm text-muted-foreground">
        <FormLink />
        {' '}or go to <Link className="font-medium text-foreground underline underline-offset-4" to="/expenses">Expenses</Link>.
      </p>
    </div>
  );
}

type PickOption = { id?: string; label?: string; subtitle?: string };
/** `said` tells two rows with the same name apart when the pick is sent as a message. */
type Picked = { id: string; label: string; said?: string };

function pickedOption(option: PickOption, options: readonly PickOption[]): Picked {
  const label = option.label ?? '';
  const shared = options.filter((other) => other.label?.toLowerCase() === label.toLowerCase()).length > 1;
  return { id: option.id ?? '', label, ...(shared && option.subtitle ? { said: `${label} (${option.subtitle})` } : {}) };
}

function PickButton({ option, options, index, onPick }: { option: PickOption; options: readonly PickOption[]; index: number; onPick: (option: Picked) => void }) {
  const letter = String.fromCharCode(65 + (index % 26));
  const label = option.label ?? '';
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-auto min-h-10 w-full justify-start gap-3 rounded-xl px-3 py-2 text-left"
      aria-label={label}
      title={option.subtitle}
      onClick={() => onPick(pickedOption(option, options))}
    >
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-muted text-xs font-semibold text-foreground">{letter}</span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium">{label}</span>
        {option.subtitle ? <span className="truncate text-xs font-normal text-muted-foreground">{option.subtitle}</span> : null}
      </span>
    </Button>
  );
}

function CustomerPicks({ prompt, purpose, options, customLabel, onPick }: {
  prompt: string;
  purpose: 'invoice' | 'quote';
  options: PickOption[];
  customLabel?: string;
  onPick: (option: Picked) => void;
}) {
  const [adding, setAdding] = useState(false);
  if (adding) {
    return (
      <div className="space-y-2">
        <NewCustomerCard name="" intro="Add a new customer" purpose={purpose} onCreated={(customer) => onPick({ id: customer.id, label: customer.name })} />
        <Button type="button" variant="ghost" size="sm" onClick={() => setAdding(false)}>Not now</Button>
      </div>
    );
  }
  return (
    <div className="space-y-1.5">
      <div className="space-y-2 rounded-2xl border bg-card p-3.5 shadow-sm" role="group" aria-label={prompt}>
        <p className="text-sm font-semibold text-foreground">{prompt}</p>
        <div className="flex flex-col gap-1.5">
          {options.map((option, index) => <PickButton key={option.id ?? index} option={option} options={options} index={index} onPick={onPick} />)}
          <Button type="button" variant="secondary" size="sm" className="h-auto min-h-10 w-full justify-start gap-3 rounded-xl px-3 py-2" onClick={() => setAdding(true)}>
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-xs font-semibold text-primary">+</span>
            <span>{(customLabel ?? '+ New customer').replace(/^\+\s*/, '')}</span>
          </Button>
        </div>
      </div>
      <p className="px-1 text-xs text-muted-foreground">Or answer in the chat below</p>
    </div>
  );
}

function AssistantParts({
  parts,
  drafts,
  savingId,
  conversationId,
  savedInvoices,
  latestProposalId,
  onDone,
  onDraft,
  onSave,
  onPick,
  onPrefill,
}: {
  parts: AssistantPart[];
  drafts: Record<string, ProposalDraft>;
  savingId: string | null;
  conversationId?: string;
  savedInvoices: Record<string, string>;
  latestProposalId: string | null;
  /** Remembers what a card saved, so it stays finished when the chat is opened again. */
  onDone: (cardId: string, savedId: string) => void;
  onDraft: (proposal: AssistantProposal, draft: ProposalDraft) => void;
  onSave: (proposal: AssistantProposal) => void;
  /** `proposalId` is the proposal in the same reply as the pick, or null when that reply has none. */
  onPick: (field: 'customerId' | 'itemId', option: Picked, proposalId?: string | null) => void;
  /** Puts text in the composer for the owner to finish. */
  onPrefill: (text: string) => void;
}) {
  let ownProposalId: string | null = null;
  let purpose: 'invoice' | 'quote' = parts.some((part) => part.type === 'quick_picks' && / quote /.test(part.prompt)) ? 'quote' : 'invoice';
  for (const part of parts) {
    if (part.type !== 'proposal') continue;
    ownProposalId = part.proposal.id;
    purpose = part.proposal.kind;
  }
  const [reopened, setReopened] = useState<string[]>([]);
  const customerOffered = parts.some((part) => part.type === 'new_customer' || (part.type === 'quick_picks' && part.field === 'customerId'));
  return (
    <div className="space-y-4">
      {parts.map((part, index) => {
        if (part.type === 'text') {
          if (repeatsCardQuestion(parts, part.text)) return null;
          return <RichText key={`text-${index}`} text={part.text} />;
        }
        if (part.type === 'link') {
          return (
            <p key={`link-${index}`}>
              <Link className="font-medium text-foreground underline underline-offset-4" to={part.href}>{part.label}</Link>
            </p>
          );
        }
        if (part.type === 'new_customer') {
          const proposal = parts.find((candidate) => candidate.type === 'proposal');
          if (proposal?.type === 'proposal' && (proposal.proposal.customerId || savedInvoices[proposal.proposal.id])) return null;
          const picked = proposal?.type === 'proposal' && Boolean(drafts[proposal.proposal.id]?.customerId);
          return (
            <NewCustomerCard
              key={`new-customer-${index}`}
              name={part.name}
              purpose={purpose}
              hidden={picked}
              onCreated={(customer) => onPick('customerId', { id: customer.id, label: customer.name }, ownProposalId)}
            />
          );
        }
        if (part.type === 'card') {
          return <ActionCard key={part.id} part={part} doneId={savedInvoices[part.id]} onDone={(savedId) => onDone(part.id, savedId)} />;
        }
        // Shown under the latest reply instead.
        if (part.type === 'suggested_replies') return null;
        if (part.type === 'quick_picks') {
          if (part.field === 'customerId') {
            return (
              <CustomerPicks
                key={`picks-${index}`}
                prompt={part.prompt}
                purpose={purpose}
                options={part.options}
                customLabel={part.allowCustom?.action === 'new_customer' ? part.allowCustom.label : undefined}
                onPick={(option) => onPick('customerId', option, ownProposalId)}
              />
            );
          }
          return (
            <div key={`picks-${index}`} className="space-y-1.5">
              <div className="space-y-2 rounded-2xl border bg-card p-3.5 shadow-sm" role="group" aria-label={part.prompt}>
                <p className="text-sm font-semibold text-foreground">{part.prompt}</p>
                <div className="flex flex-col gap-1.5">
                  {part.options.map((option, optionIndex) => <PickButton key={option.id ?? optionIndex} option={option} options={part.options} index={optionIndex} onPick={(picked) => onPick(part.field, picked, ownProposalId)} />)}
                  {part.allowCustom?.action === 'custom_item' ? (
                    <Button type="button" variant="secondary" size="sm" className="h-auto min-h-10 w-full justify-start gap-3 rounded-xl px-3 py-2" onClick={() => onPrefill('For ')}>
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-xs font-semibold text-primary">+</span>
                      <span>{part.allowCustom.label.replace(/^\+\s*/, '')}</span>
                    </Button>
                  ) : null}
                </div>
              </div>
              <p className="px-1 text-xs text-muted-foreground">Or answer in the chat below</p>
            </div>
          );
        }
        const savedId = savedInvoices[part.proposal.id];
        if (savedId) return <SavedDocumentCard key={part.proposal.id} kind={part.proposal.kind} id={savedId} />;
        const draft = drafts[part.proposal.id] ?? draftFromProposal(part.proposal);
        const question = part.proposal.id === latestProposalId ? nextGuidedQuestion(draft) : null;
        const showQuestion = question && !(question.kind === 'customer' && customerOffered);
        const superseded = latestProposalId !== null && part.proposal.id !== latestProposalId;
        if (superseded && !reopened.includes(part.proposal.id)) {
          return (
            <Button
              key={part.proposal.id}
              type="button"
              variant="outline"
              size="sm"
              className="h-auto min-h-10 max-w-full justify-start whitespace-normal rounded-xl text-left text-muted-foreground"
              onClick={() => setReopened((current) => [...current, part.proposal.id])}
            >
              {earlierDraftLabel(part.proposal.kind, draft, latestProposalId ? drafts[latestProposalId] : undefined)}
            </Button>
          );
        }
        return (
          <div key={part.proposal.id} className="space-y-3">
            <InvoiceProposalCard
              proposal={part.proposal}
              draft={draft}
              conversationId={conversationId}
              saving={savingId === part.proposal.id}
              onChange={(next) => onDraft(part.proposal, next)}
              onSave={() => onSave(part.proposal)}
            />
            {showQuestion ? <GuidedQuestionCard question={question} kind={part.proposal.kind} draft={draft} onAnswer={(next) => onDraft(part.proposal, next)} /> : null}
          </div>
        );
      })}
    </div>
  );
}

/** Shown until the server says what is open in this business, and when it cannot. */
const STARTERS: AssistantSuggestedReply[] = [
  { label: 'Draft an invoice', message: 'Draft an invoice' },
  { label: 'Draft a quote', message: 'Draft a quote' },
  { label: 'Add an expense', message: 'Add an expense' },
  { label: 'Record a payment', message: 'Record a payment' },
  { label: 'Who owes me money?', message: 'Who owes me money?' },
  { label: 'Business summary', message: 'Give me a business summary' },
];

function UserBubble({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 280;
  return (
    <div className="flex justify-end">
      <div className="max-w-[85%] rounded-3xl rounded-br-lg bg-muted px-4 py-2.5 text-foreground sm:max-w-[75%]">
        <p className={`whitespace-pre-wrap text-base leading-relaxed ${long && !open ? 'line-clamp-4' : ''}`}><span className="sr-only">You said: </span>{text}</p>
        {long ? (
          <button type="button" className="mt-1 text-sm font-medium text-muted-foreground underline-offset-4 hover:underline" onClick={() => setOpen((value) => !value)}>
            {open ? 'Show less' : 'Show more'}
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function AssistantPage() {
  const capability = useAssistantCapability();
  const { me } = useAuth();
  const userId = me?.user.id;
  const organisationId = me?.organisation.id;
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conversationId, setConversationId] = useState<string | undefined>();
  const [items, setItems] = useState<TranscriptItem[]>([]);
  const [sessions, setSessions] = useState<AssistantConversationSummary[]>([]);
  const [sessionsOpen, setSessionsOpen] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, ProposalDraft>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savedInvoices, setSavedInvoices] = useState<Record<string, string>>({});
  const starters = useQuery({
    queryKey: ['assistant-starters', organisationId],
    queryFn: getAssistantStarters,
    enabled: capability.data?.assistant === 'available' && items.length === 0,
    retry: false,
    staleTime: 60_000,
  });
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const transcriptRef = useRef<HTMLDivElement>(null);
  // Follow new content only while the owner is reading the end of the chat.
  const followEnd = useRef(true);
  const lastTop = useRef(0);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const savingRef = useRef(false);
  const saveKeys = useRef(new Map<string, string>());
  const askInFlight = useRef(false);
  const persistTimer = useRef<number | null>(null);
  const proposalsRef = useRef<Record<string, AssistantProposal>>({});
  const draftsRef = useRef(drafts);
  const savedProposalIds = useRef(new Set<string>());
  draftsRef.current = drafts;
  const askAttempt = useRef<{ message: string; body: AssistantTurnRequest; key: string } | null>(null);
  const sentPrompts = useRef<string[]>([]);
  const [failedPrompt, setFailedPrompt] = useState<string | null>(null);
  const [cancelledNote, setCancelledNote] = useState<string | null>(null);
  const [recoverId, setRecoverId] = useState<string | null>(null);
  const turnIdRef = useRef<string | null>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const replyRef = useRef<HTMLDivElement>(null);
  const replyCount = items.filter((item) => item.role === 'assistant').length;

  const remember = (id: string) => {
    if (!userId || !organisationId) return;
    localStorage.setItem(assistantConversationKey(userId, organisationId), id);
  };

  const rememberTurn = (id: string) => {
    turnIdRef.current = id;
    if (userId && organisationId) localStorage.setItem(assistantTurnKey(userId, organisationId), id);
  };

  const forgetTurn = () => {
    turnIdRef.current = null;
    if (userId && organisationId) localStorage.removeItem(assistantTurnKey(userId, organisationId));
  };

  const writeSnapshot = (snapshot: Record<string, ProposalDraft>) => {
    if (!userId || !organisationId) return;
    for (const [proposalId, draft] of Object.entries(snapshot)) {
      if (savedProposalIds.current.has(proposalId)) continue;
      const proposal = proposalsRef.current[proposalId];
      if (!proposal || !proposalIsDirty(proposal, draft)) continue;
      writeProposalEdits(localStorage, { userId, organisationId, proposalId }, draft, proposalLineSignature(proposal.lines));
    }
  };
  const writeSnapshotRef = useRef(writeSnapshot);
  writeSnapshotRef.current = writeSnapshot;

  const draftFor = (proposal: AssistantProposal): ProposalDraft => {
    proposalsRef.current[proposal.id] = proposal;
    if (!userId || !organisationId) return draftFromProposal(proposal);
    return readProposalEdits(localStorage, { userId, organisationId, proposalId: proposal.id }, proposalLineSignature(proposal.lines)) ?? draftFromProposal(proposal);
  };

  useEffect(() => {
    if (!userId || !organisationId || Object.keys(drafts).length === 0) return;
    let pending = true;
    const snapshot = drafts;
    const handle = window.setTimeout(() => {
      pending = false;
      persistTimer.current = null;
      writeSnapshotRef.current(snapshot);
    }, PROPOSAL_EDITS_DEBOUNCE_MS);
    persistTimer.current = handle;
    return () => {
      window.clearTimeout(handle);
      if (pending) writeSnapshotRef.current(snapshot);
    };
  }, [drafts, organisationId, userId]);

  useEffect(() => {
    const onHide = () => writeSnapshotRef.current(draftsRef.current);
    window.addEventListener('pagehide', onHide);
    window.addEventListener('beforeunload', onHide);
    return () => {
      window.removeEventListener('pagehide', onHide);
      window.removeEventListener('beforeunload', onHide);
    };
  }, []);

  const applyStored = (id: string, replace = false) => {
    void conversationsApi.get(id).then((conversation) => {
      const assistant = !!conversation && (conversation.context as { kind?: string } | null)?.kind === 'assistant';
      if (!assistant || !conversation) {
        if (userId && organisationId) localStorage.removeItem(assistantConversationKey(userId, organisationId));
        setConversationId((current) => (current === id ? undefined : current));
        if (replace) {
          setItems([]);
          setDrafts({});
        }
        return;
      }
      const transcript = transcriptFromConversation(conversation);
      if (userId && organisationId) {
        for (const item of transcript.items) {
          if (item.role !== 'assistant') continue;
          for (const part of item.parts) {
            if (part.type !== 'proposal') continue;
            proposalsRef.current[part.proposal.id] = part.proposal;
            const stored = readProposalEdits(localStorage, { userId, organisationId, proposalId: part.proposal.id }, proposalLineSignature(part.proposal.lines));
            if (stored) transcript.drafts[part.proposal.id] = stored;
          }
        }
      }
      setConversationId((current) => (!replace && current && current !== id ? current : id));
      setItems((current) => (!replace && current.length > 0 ? current : transcript.items));
      setDrafts((current) => (!replace && Object.keys(current).length > 0 ? current : transcript.drafts));
    }).catch(() => undefined);
  };

  useEffect(() => {
    if (!userId || !organisationId || capability.data?.assistant !== 'available') return;
    const stored = localStorage.getItem(assistantTurnKey(userId, organisationId));
    if (stored) setRecoverId(stored);
  }, [capability.data?.assistant, organisationId, userId]);

  useEffect(() => {
    if (!recoverId) return;
    let stopped = false;
    let timer = 0;
    let attempt = 0;
    const startedAt = Date.now();
    const marker = `recover-${recoverId}`;
    const delays = [400, 800, 1_600, 3_200];
    /** A turn that will not finish keeps what it found and stops saying it is working. */
    const endRow = () => setItems((current) => current.flatMap((item) => {
      if (item.id !== marker || item.role !== 'assistant') return [item];
      return item.parts.length ? [{ ...item, preview: '', status: undefined }] : [];
    }));
    const stop = (message?: string) => {
      window.clearTimeout(timer);
      forgetTurn();
      setPending(false);
      setRecoverId(null);
      endRow();
      if (message) setError(message);
    };
    const poll = async () => {
      const turn = await getAssistantTurn(recoverId).catch(() => null);
      if (stopped) return;
      if (!turn) {
        stop();
        return;
      }
      if (turn.status === 'running' || turn.status === 'queued') {
        if (Date.now() - startedAt >= 40_000 || attempt >= 12) {
          stop('The assistant took too long. Nothing was saved. Use Invoices to continue.');
          return;
        }
        setPending(true);
        setConversationId(turn.conversationId);
        setItems((current) => {
          const live = { id: marker, role: 'assistant' as const, parts: turn.parts, preview: '', status: 'Recovering this turn' };
          return current.some((item) => item.id === marker) ? current.map((item) => item.id === marker ? live : item) : [...current, live];
        });
        const delay = delays[Math.min(attempt, delays.length - 1)] ?? 3_200;
        attempt += 1;
        timer = window.setTimeout(() => { void poll(); }, delay);
        return;
      }
      window.clearTimeout(timer);
      setPending(false);
      forgetTurn();
      setRecoverId(null);
      if (turn.status === 'completed' && turn.parts.length > 0) {
        setConversationId(turn.conversationId);
        setItems((current) => {
          const live = { id: marker, role: 'assistant' as const, parts: turn.parts, preview: '' };
          return current.some((item) => item.id === marker) ? current.map((item) => item.id === marker ? live : item) : [...current, live];
        });
        return;
      }
      endRow();
      askAttempt.current = null;
      if (turn.status === 'cancelled') setCancelledNote('This turn was cancelled. Nothing was saved.');
      if (turn.status === 'failed') setError(turn.error?.message ?? 'The assistant took too long. Nothing was saved. Use Invoices to continue.');
    };
    void poll();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
    // forgetTurn reads the latest signed-in business.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recoverId]);

  useEffect(() => {
    if (!userId || !organisationId) return;
    const stored = localStorage.getItem(assistantConversationKey(userId, organisationId));
    if (!stored) return;
    applyStored(stored);
    // Restore once per signed-in business. A later send owns the transcript.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, organisationId]);

  useEffect(() => {
    if (!userId || !organisationId) return;
    setSavedInvoices(readSavedInvoices(localStorage, userId, organisationId));
  }, [userId, organisationId]);

  useEffect(() => {
    if (!pending) {
      setStartedAt(null);
      return;
    }
    setStartedAt((current) => current ?? Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [pending]);

  useEffect(() => {
    const box = transcriptRef.current;
    if (box && followEnd.current) box.scrollTop = box.scrollHeight;
  }, [items, pending]);

  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  useEffect(() => {
    if (replyCount > 0) replyRef.current?.focus({ preventScroll: true });
  }, [replyCount]);

  if (capability.isPending) {
    return <p role="status" className="text-sm text-muted-foreground">Checking whether the assistant is available.</p>;
  }
  if (capability.data?.assistant !== 'available') return <AssistantFallback />;

  const ask = async (override?: string) => {
    const text = (override ?? message).trim();
    if (!text || askInFlight.current || savingRef.current) return;
    askInFlight.current = true;
    followEnd.current = true;
    const controller = new AbortController();
    abortRef.current = controller;
    const userLineId = crypto.randomUUID();
    const liveId = crypto.randomUUID();
    const replay = askAttempt.current?.message === text ? askAttempt.current : null;
    const body: AssistantTurnRequest = replay?.body ?? {
      ...(conversationId ? { conversationId } : {}),
      message: text,
      ...(latestProposalId && !savedInvoices[latestProposalId] ? pickedCustomer(proposalsRef.current[latestProposalId], draftsRef.current[latestProposalId]) : {}),
    };
    const idempotencyKey = replay?.key ?? crypto.randomUUID();
    if (!replay) {
      askAttempt.current = { message: text, body, key: idempotencyKey };
      sentPrompts.current.push(text);
    }
    setFailedPrompt(null);
    setCancelledNote(null);
    setPending(true);
    setError(null);
    setMessage('');
    setItems((current) => [
      ...current,
      { id: userLineId, role: 'user', text },
      { id: liveId, role: 'assistant', parts: [], preview: '' },
    ]);
    const previousId = latestProposalId;
    const rememberParts = (parts: AssistantPart[]) => {
      setDrafts((current) => {
        const next = { ...current };
        for (const part of parts) {
          if (part.type !== 'proposal' || next[part.proposal.id]) continue;
          const own = draftFor(part.proposal);
          const before = previousId && !savedInvoices[previousId] ? proposalsRef.current[previousId] : undefined;
          const edited = previousId ? current[previousId] : undefined;
          next[part.proposal.id] = (before && edited && !proposalIsDirty(part.proposal, own) ? carryEdits(before, edited, part.proposal) : null) ?? own;
        }
        return next;
      });
    };
    let keepPending = false;
    try {
      const response = await askAssistant(body, controller.signal, idempotencyKey, (event) => {
        if (event.type === 'turn.started') {
          remember(event.conversationId);
          setConversationId(event.conversationId);
          if (event.turnId) rememberTurn(event.turnId);
        }
        if (event.type === 'tool.result' || event.type === 'turn.completed') rememberParts(event.parts);
        setItems((current) => current.map((item) => (
          item.id === liveId && item.role === 'assistant'
            ? { ...item, ...applyAssistantStreamEvent({ parts: item.parts, preview: item.preview ?? '', status: item.status }, event) }
            : item
        )));
      });
      askAttempt.current = null;
      forgetTurn();
      remember(response.conversationId);
      setConversationId(response.conversationId);
      rememberParts(response.parts);
      setItems((current) => current.map((item) => (
        item.id === liveId && item.role === 'assistant'
          ? { id: liveId, role: 'assistant', parts: response.parts, preview: '' }
          : item
      )));
    } catch (caught) {
      if (caught instanceof AssistantTurnPending) {
        keepPending = true;
        rememberTurn(caught.turnId);
        setConversationId(caught.conversationId);
        // The row already on screen carries on as the recovered reply, so it never shows twice.
        setItems((current) => current.map((item) => (item.id === liveId ? { ...item, id: `recover-${caught.turnId}` } : item)));
        setRecoverId(caught.turnId);
        return;
      }
      setItems((current) => current.filter((item) => item.id !== userLineId && item.id !== liveId));
      setMessage(text);
      // A turn the server ended is over. Asking again must be a new request, or it would only repeat the old failure.
      if (caught instanceof AssistantApiError && caught.code) askAttempt.current = null;
      const failure = readAssistantFailure(caught);
      if (!failure) return;
      if (caught instanceof AssistantApiError && caught.conversationId) {
        remember(caught.conversationId);
        setConversationId((current) => current ?? caught.conversationId);
      }
      setFailedPrompt(text);
      setError(failure.message);
    } finally {
      askInFlight.current = false;
      if (!keepPending) setPending(false);
      abortRef.current = null;
    }
  };

  const onComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (askInFlight.current || event.nativeEvent.isComposing) return;
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void ask();
      return;
    }
    if (event.key === 'ArrowUp' && message.trim() === '') {
      const previous = sentPrompts.current.at(-1);
      if (!previous) return;
      event.preventDefault();
      setMessage(previous);
    }
  };

  const rememberSaved = (cardId: string, savedId: string) => {
    setSavedInvoices((current) => (userId && organisationId
      ? rememberSavedInvoice(localStorage, userId, organisationId, cardId, savedId)
      : { ...current, [cardId]: savedId }));
  };

  const save = (proposal: AssistantProposal) => {
    if (savingRef.current || !conversationId) return;
    const draft = drafts[proposal.id] ?? draftFromProposal(proposal);
    if (!canSaveDraft(proposal, draft)) return;
    const body = {
      conversationId,
      proposalId: proposal.id,
      edits: editsForSave(proposal, draft),
    };
    const stamp = JSON.stringify(body);
    const idempotencyKey = saveKeys.current.get(stamp) ?? crypto.randomUUID();
    saveKeys.current.set(stamp, idempotencyKey);
    savingRef.current = true;
    setSavingId(proposal.id);
    setError(null);
    void saveAssistantDraft(body, idempotencyKey)
      .then((saved) => {
        savedProposalIds.current.add(proposal.id);
        if (persistTimer.current) window.clearTimeout(persistTimer.current);
        if (userId && organisationId) clearProposalEdits(localStorage, { userId, organisationId, proposalId: proposal.id });
        rememberSaved(proposal.id, saved.id);
      })
      .catch((caught: unknown) => {
        setError(caught instanceof AssistantApiError ? caught.message : 'The draft was not saved.');
      })
      .finally(() => {
        savingRef.current = false;
        setSavingId(null);
      });
  };

  const clearChat = () => {
    if (userId && organisationId) localStorage.removeItem(assistantConversationKey(userId, organisationId));
    setConversationId(undefined);
    setItems([]);
    setDrafts({});
    setError(null);
    setFailedPrompt(null);
    setMessage('');
    setSessionsOpen(false);
    askAttempt.current = null;
  };

  const openSessions = () => {
    setSessionsOpen((open) => !open);
    void listAssistantConversations().then(setSessions).catch(() => setSessions([]));
  };

  const chooseSession = (id: string) => {
    setError(null);
    setFailedPrompt(null);
    setMessage('');
    setConversationId(id);
    remember(id);
    applyStored(id, true);
    setSessionsOpen(false);
  };

  const removeChat = () => {
    if (!conversationId || pending) return;
    void conversationsApi.remove(conversationId).then(clearChat).catch((caught: unknown) => {
      setError(caught instanceof Error ? caught.message : 'The chat was not deleted.');
    });
  };

  const onPick = (field: 'customerId' | 'itemId', option: Picked, proposalId?: string | null) => {
    let proposal: AssistantProposal | undefined;
    for (let index = items.length - 1; index >= 0 && !proposal && proposalId !== null; index -= 1) {
      const item = items[index];
      if (item.role !== 'assistant') continue;
      for (const part of item.parts) {
        if (part.type === 'proposal' && (proposalId === undefined || part.proposal.id === proposalId)) proposal = part.proposal;
      }
    }
    if (proposal && field === 'customerId') {
      const current = drafts[proposal.id] ?? draftFromProposal(proposal);
      setDrafts((existing) => ({ ...existing, [proposal.id]: { ...current, customerId: option.id, customerName: option.label } }));
      return;
    }
    // An item goes back to the server, which fills in its saved price.
    void ask(`Use ${field === 'customerId' ? 'customer' : 'item'} ${option.said ?? option.label}`);
  };

  const latest = items.at(-1);
  let latestProposalId: string | null = null;
  for (const item of items) {
    if (item.role !== 'assistant') continue;
    for (const part of item.parts) if (part.type === 'proposal') latestProposalId = part.proposal.id;
  }
  const latestDraft = latestProposalId ? drafts[latestProposalId] : undefined;
  const guiding = Boolean(latestProposalId && !savedInvoices[latestProposalId] && latestDraft && nextGuidedQuestion(latestDraft));
  const latestParts = latest?.role === 'assistant'
    ? latest.parts.filter((part) => !(part.type === 'proposal' && savedInvoices[part.proposal.id]))
    : [];
  const replyBarOpen = !pending && !error && message.trim() === '' && latest?.role === 'assistant';
  // Server replies continue from what the server last proposed; once the proposal is edited
  // on screen the guided card carries on locally, so a tap cannot drop the edit.
  const latestEdited = latestParts.some((part) => part.type === 'proposal' && Boolean(drafts[part.proposal.id]) && proposalIsDirty(part.proposal, drafts[part.proposal.id]));
  let finished: CardKind | null = null;
  if (latest?.role === 'assistant') {
    const cards = latest.parts.flatMap((part): { id: string; kind: CardKind }[] => {
      if (part.type === 'proposal') return [{ id: part.proposal.id, kind: part.proposal.kind }];
      return part.type === 'card' && part.card.kind !== 'invoice' ? [{ id: part.id, kind: part.card.kind }] : [];
    });
    if (cards.length > 0 && cards.every((card) => savedInvoices[card.id])) finished = cards[0].kind;
  }
  let serverReplies: AssistantSuggestedReply[] = [];
  if (replyBarOpen && finished) serverReplies = repliesAfter(finished);
  // The question card on screen already offers these answers.
  else if (replyBarOpen && !latestEdited && !guiding) serverReplies = suggestedRepliesOf(latestParts);

  const prefill = (text: string) => {
    setMessage(text);
    window.setTimeout(() => {
      const box = composerRef.current;
      if (!box) return;
      box.focus();
      box.setSelectionRange(box.value.length, box.value.length);
    }, 0);
  };
  const elapsed = startedAt ? Math.max(0, Math.floor((now - startedAt) / 1_000)) : 0;
  const statusText = [...items].reverse().find((item) => item.role === 'assistant')?.status ?? 'Working on your request';

  const choose = (reply: AssistantSuggestedReply) => {
    if (reply.mode === 'prefill') prefill(reply.message);
    else void ask(reply.message);
  };

  return (
    <div className="mx-auto flex h-[calc(100dvh-7rem)] w-full max-w-3xl flex-col md:h-[calc(100dvh-8rem)]">
      <header className="flex shrink-0 items-center justify-between gap-3 pb-4">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold text-foreground">Assistant</h1>
          <p className="text-sm text-muted-foreground">I prepare it. You check it, then tap to save or send.</p>
        </div>
        <div className="flex shrink-0 gap-1">
          <Button type="button" variant="ghost" size="sm" onClick={openSessions} aria-expanded={sessionsOpen}>
            <History className="h-4 w-4 sm:mr-2" aria-hidden="true" /><span className="sr-only sm:not-sr-only">Chats</span>
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={clearChat}>
            <MessageSquarePlus className="h-4 w-4 sm:mr-2" aria-hidden="true" /><span className="sr-only sm:not-sr-only">New chat</span>
          </Button>
          <Button type="button" variant="ghost" size="sm" disabled={!conversationId || pending} onClick={removeChat}>
            <Trash2 className="h-4 w-4" aria-hidden="true" /><span className="sr-only">Delete chat</span>
          </Button>
        </div>
      </header>
      {sessionsOpen && (
        <ul className="mb-4 max-h-60 shrink-0 space-y-1 overflow-y-auto rounded-2xl border border-border bg-card p-2" aria-label="Assistant chats">
          {sessions.length === 0 ? <li className="px-2 py-1.5 text-sm text-muted-foreground">No saved chats yet.</li> : sessions.map((session) => (
            <li key={session.id}>
              <button type="button" className="w-full rounded-xl px-2 py-1.5 text-left text-sm font-medium text-foreground hover:bg-muted" onClick={() => chooseSession(session.id)}>
                {assistantSessionLabel(session)}
              </button>
            </li>
          ))}
        </ul>
      )}

      <div
        ref={transcriptRef}
        role="region"
        aria-label="Conversation"
        onScroll={(event) => {
          const box = event.currentTarget;
          // Only scrolling up stops the follow. The smooth scroll to a new reply also passes through "not at the end".
          if (box.scrollHeight - (box.scrollTop + box.clientHeight) < 120) followEnd.current = true;
          else if (box.scrollTop < lastTop.current) followEnd.current = false;
          lastTop.current = box.scrollTop;
        }}
        className="min-h-0 flex-1 space-y-6 overflow-y-auto overflow-x-hidden overscroll-contain scroll-smooth pb-6 pr-1">
        {items.length === 0 && !pending ? (
          <div className="flex flex-col items-start gap-4 pt-6 sm:pt-12">
            <p className="text-2xl font-semibold tracking-tight text-foreground">What can I get done for you?</p>
            <p className="max-w-[55ch] text-muted-foreground">
              Tap one to start and I&apos;ll ask for the rest. Or just say it: &ldquo;Invoice Mike Ross for 2 hours labour at $95 plus GST, due Friday&rdquo;.
            </p>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Start with">
              {(starters.data ?? STARTERS).map((starter) => (
                <Button key={starter.label} type="button" variant="outline" className="rounded-full" onClick={() => choose(starter)}>{starter.label}</Button>
              ))}
            </div>
          </div>
        ) : null}
        {items.map((item) => (
          <article
            key={item.id}
            ref={item.role === 'assistant' && item.id === items[items.length - 1]?.id ? replyRef : undefined}
            tabIndex={item.role === 'assistant' ? -1 : undefined}
            aria-label={item.role === 'assistant' ? 'Assistant reply' : undefined}
            className="space-y-3 rounded-xl focus:outline-none"
          >
            {item.role === 'user' ? (
              <UserBubble text={item.text} />
            ) : (
              <>
                {item.preview ? <RichText text={item.preview} /> : null}
                <AssistantParts
                  parts={item.parts}
                  drafts={drafts}
                  savingId={savingId}
                  conversationId={conversationId}
                  savedInvoices={savedInvoices}
                  latestProposalId={latestProposalId}
                  onDone={rememberSaved}
                  onDraft={(proposal, draft) => setDrafts((current) => ({ ...current, [proposal.id]: draft }))}
                  onSave={save}
                  onPick={onPick}
                  onPrefill={prefill}
                />
              </>
            )}
          </article>
        ))}
        {pending && (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <span className="relative flex h-2.5 w-2.5" aria-hidden="true">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary/60 motion-reduce:animate-none" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-primary" />
            </span>
            <span className="font-medium text-foreground">{statusText}</span>
            {elapsed > 0 ? <span aria-hidden="true">· {elapsed}s</span> : null}
          </p>
        )}
        {cancelledNote ? <p className="text-sm text-muted-foreground">{cancelledNote}</p> : null}
        {serverReplies.length > 0 ? (
          <div className="flex flex-wrap gap-2" role="group" aria-label="Suggested replies">
            {serverReplies.map((reply, index) => (
              <Button
                key={`${index}:${reply.label}`}
                type="button"
                variant={reply.mode === 'prefill' ? 'outline' : 'secondary'}
                size="sm"
                className="h-auto min-h-9 max-w-full whitespace-normal rounded-full text-left"
                title={reply.mode === 'prefill' ? 'Fills the message box for you to finish' : 'Sends this reply'}
                onClick={() => choose(reply)}
              >
                {reply.label}
              </Button>
            ))}
          </div>
        ) : null}
        {error && (
          <div ref={errorRef} tabIndex={-1} role="alert" className="rounded-2xl border border-destructive/30 bg-destructive/5 p-4 text-foreground focus:outline-none focus:ring-2 focus:ring-ring">
            <p>{error}</p>
            {failedPrompt ? <Button type="button" size="sm" className="mt-3" onClick={() => void ask()}>Retry</Button> : null}
            <p className="mt-2 text-sm"><FormLink /></p>
          </div>
        )}
      </div>

      <div className="shrink-0 pb-[env(safe-area-inset-bottom)] pt-2">
        <form
          className="flex items-end gap-2 rounded-3xl border border-border bg-card p-2 pl-4 shadow-surface focus-within:border-primary/40"
          onSubmit={(event) => {
            event.preventDefault();
            void ask();
          }}
        >
          <label htmlFor="assistant-message" className="sr-only">Message</label>
          <textarea
            id="assistant-message"
            ref={composerRef}
            name="message"
            rows={1}
            value={message}
            disabled={pending}
            placeholder={pending ? 'Working…' : items.length ? 'Reply, or ask for something else' : 'Ask, or describe the job'}
            onChange={(event) => setMessage(event.target.value)}
            onKeyDown={onComposerKeyDown}
            className="max-h-48 min-h-[2.75rem] flex-1 resize-none bg-transparent py-2.5 text-base text-foreground [field-sizing:content] placeholder:text-muted-foreground focus-visible:outline-none disabled:opacity-70"
          />
          {pending ? (
            <Button type="button" variant="outline" size="icon" className="shrink-0 rounded-full" aria-label="Cancel" onClick={() => {
              askAttempt.current = null;
              const id = turnIdRef.current;
              if (id) {
                void cancelAssistantTurn(id).catch(() => undefined);
                setCancelledNote('This turn was cancelled. Nothing was saved.');
              }
              abortRef.current?.abort();
            }}>
              <Square className="h-4 w-4 fill-current" aria-hidden="true" />
            </Button>
          ) : (
            <Button type="submit" size="icon" className="shrink-0 rounded-full" aria-label="Ask" disabled={message.trim() === ''}>
              <ArrowUp className="h-5 w-5" aria-hidden="true" />
            </Button>
          )}
        </form>
        <p className="mt-2 px-2 text-xs text-muted-foreground">
          <span>Assistant messages and proposals older than 90 days are deleted, including archived chats. Saved invoices are kept.</span>
          {' '}<span>Prefer a form? <FormLink /></span>
        </p>
      </div>
    </div>
  );
}

export default AssistantPage;
