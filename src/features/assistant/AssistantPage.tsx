import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { AssistantConversationSummary, AssistantPart, AssistantProposal, AssistantTurnRequest } from '@ledgercraft/contracts';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/layout/PageHeader';
import { useAuth } from '@/context/StableAuthContext';
import { conversationsApi } from '@/features/conversations/api/conversationsApi';
import { AssistantApiError, AssistantTurnPending, askAssistant, cancelAssistantTurn, getAssistantTurn, listAssistantConversations, saveAssistantDraft } from './assistantApi';
import { applyAssistantStreamEvent } from './assistantStream';
import { readAssistantFailure } from './assistantFailure';
import { canSaveDraft, draftFromProposal, editsForSave, proposalIsDirty, type ProposalDraft } from './assistantDraft';
import { clearProposalEdits, PROPOSAL_EDITS_DEBOUNCE_MS, proposalLineSignature, readProposalEdits, writeProposalEdits } from './proposalEditsStorage';
import { assistantConversationKey, assistantSessionLabel, assistantTurnKey } from './assistantSession';
import { transcriptFromConversation, type TranscriptItem } from './assistantTranscript';
import { nextPromptChips } from './nextPromptChips';
import { InvoiceProposalCard } from './InvoiceProposalCard';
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

function AssistantParts({
  parts,
  drafts,
  savingId,
  conversationId,
  onDraft,
  onSave,
  onPick,
}: {
  parts: AssistantPart[];
  drafts: Record<string, ProposalDraft>;
  savingId: string | null;
  conversationId?: string;
  onDraft: (proposal: AssistantProposal, draft: ProposalDraft) => void;
  onSave: (proposal: AssistantProposal) => void;
  onPick: (field: 'customerId' | 'itemId', option: { id: string; label: string }) => void;
}) {
  return (
    <div className="space-y-4">
      {parts.map((part, index) => {
        if (part.type === 'text') {
          return <p key={`text-${index}`} className="max-w-[65ch] whitespace-pre-wrap text-base text-foreground">{part.text}</p>;
        }
        if (part.type === 'link') {
          return (
            <p key={`link-${index}`}>
              <Link className="font-medium text-foreground underline underline-offset-4" to={part.href}>{part.label}</Link>
            </p>
          );
        }
        if (part.type === 'quick_picks') {
          return (
            <div key={`picks-${index}`} className="space-y-2" role="group" aria-label={part.prompt}>
              <p className="text-sm font-medium text-foreground">{part.prompt}</p>
              <div className="flex flex-wrap gap-2">
                {part.options.map((option) => (
                  <Button
                    key={option.id}
                    type="button"
                    variant="outline"
                    onClick={() => onPick(part.field, { id: option.id, label: option.label })}
                  >
                    {option.label}
                  </Button>
                ))}
              </div>
            </div>
          );
        }
        const draft = drafts[part.proposal.id] ?? draftFromProposal(part.proposal);
        return (
          <InvoiceProposalCard
            key={part.proposal.id}
            proposal={part.proposal}
            draft={draft}
            conversationId={conversationId}
            saving={savingId === part.proposal.id}
            onChange={(next) => onDraft(part.proposal, next)}
            onSave={() => onSave(part.proposal)}
          />
        );
      })}
    </div>
  );
}

export function AssistantPage() {
  const capability = useAssistantCapability();
  const { me } = useAuth();
  const navigate = useNavigate();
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
    const stop = (message?: string) => {
      window.clearTimeout(timer);
      forgetTurn();
      setPending(false);
      setRecoverId(null);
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
    if (error) errorRef.current?.focus();
  }, [error]);

  useEffect(() => {
    if (replyCount > 0) replyRef.current?.focus();
  }, [replyCount]);

  if (capability.isPending) {
    return <p role="status" className="text-sm text-muted-foreground">Checking whether the assistant is available.</p>;
  }
  if (capability.data?.assistant !== 'available') return <AssistantFallback />;

  const ask = async () => {
    const text = message.trim();
    if (!text || askInFlight.current || savingRef.current) return;
    askInFlight.current = true;
    const controller = new AbortController();
    abortRef.current = controller;
    const userLineId = crypto.randomUUID();
    const liveId = crypto.randomUUID();
    const replay = askAttempt.current?.message === text ? askAttempt.current : null;
    const body: AssistantTurnRequest = replay?.body ?? { ...(conversationId ? { conversationId } : {}), message: text };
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
    const rememberParts = (parts: AssistantPart[]) => {
      setDrafts((current) => {
        const next = { ...current };
        for (const part of parts) {
          if (part.type === 'proposal' && !next[part.proposal.id]) next[part.proposal.id] = draftFor(part.proposal);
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
        setRecoverId(caught.turnId);
        return;
      }
      setItems((current) => current.filter((item) => item.id !== userLineId && item.id !== liveId));
      setMessage(text);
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
        navigate(`/invoices/${saved.id}`);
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

  const onPick = (field: 'customerId' | 'itemId', option: { id: string; label: string }) => {
    let proposal: AssistantProposal | undefined;
    for (let index = items.length - 1; index >= 0 && !proposal; index -= 1) {
      const item = items[index];
      if (item.role !== 'assistant') continue;
      for (const part of item.parts) {
        if (part.type === 'proposal') proposal = part.proposal;
      }
    }
    if (proposal && field === 'customerId') {
      const current = drafts[proposal.id] ?? draftFromProposal(proposal);
      setDrafts((existing) => ({ ...existing, [proposal.id]: { ...current, customerId: option.id, customerName: option.label } }));
      return;
    }
    if (proposal && field === 'itemId') {
      const current = drafts[proposal.id] ?? draftFromProposal(proposal);
      const index = current.lines.findIndex((line) => line.itemId == null);
      const target = index === -1 ? 0 : index;
      setDrafts((existing) => ({
        ...existing,
        [proposal.id]: {
          ...current,
          lines: current.lines.map((line, lineIndex) => (lineIndex === target ? { ...line, itemId: option.id } : line)),
        },
      }));
      return;
    }
    setMessage(field === 'customerId' ? `Use customer ${option.label}` : `Use item ${option.label}`);
  };

  const latest = items.at(-1);
  const suggestedPrompts = !pending && !error && message.trim() === '' && latest?.role === 'assistant'
    ? nextPromptChips(latest.parts, drafts)
    : [];

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <PageHeader
        title="Assistant"
        description="Ask in plain language. Invoice totals come from the server, and nothing is saved until you tap Save draft."
      />
      <p className="text-sm text-muted-foreground">Assistant messages and proposals older than 90 days are deleted, including archived chats. Saved invoices are kept.</p>
      <p className="text-sm text-muted-foreground">Prefer a form? <FormLink /></p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={openSessions}>Chats</Button>
        <Button type="button" variant="outline" onClick={clearChat}>New chat</Button>
        <Button type="button" variant="outline" disabled={!conversationId || pending} onClick={removeChat}>Delete chat</Button>
      </div>
      {sessionsOpen && (
        <ul className="space-y-2" aria-label="Assistant chats">
          {sessions.length === 0 ? <li className="text-sm text-muted-foreground">No saved chats yet.</li> : sessions.map((session) => (
            <li key={session.id}>
              <button type="button" className="text-left text-sm font-medium text-foreground underline-offset-4 hover:underline" onClick={() => chooseSession(session.id)}>
                {assistantSessionLabel(session)}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="space-y-6">
        {items.map((item) => (
          <article
            key={item.id}
            ref={item.role === 'assistant' && item.id === items[items.length - 1]?.id ? replyRef : undefined}
            tabIndex={item.role === 'assistant' ? -1 : undefined}
            aria-label={item.role === 'assistant' ? 'Assistant reply' : undefined}
            className="space-y-3 rounded-xl focus:outline-none focus:ring-2 focus:ring-ring"
          >
            {item.role === 'user' ? (
              <p className="max-w-[65ch] text-base text-foreground"><span className="sr-only">You said: </span>{item.text}</p>
            ) : (
              <>
                {item.preview ? <p className="max-w-[65ch] whitespace-pre-wrap text-base text-foreground">{item.preview}</p> : null}
                <AssistantParts
                  parts={item.parts}
                  drafts={drafts}
                  savingId={savingId}
                  conversationId={conversationId}
                  onDraft={(proposal, draft) => setDrafts((current) => ({ ...current, [proposal.id]: draft }))}
                  onSave={save}
                  onPick={onPick}
                />
              </>
            )}
          </article>
        ))}
      </div>
      {pending && (
        <p role="status" className="text-sm font-medium text-foreground">
          {[...items].reverse().find((item) => item.role === 'assistant')?.status ?? 'Working on your request'}
        </p>
      )}
      {cancelledNote ? <p>{cancelledNote}</p> : null}
      {suggestedPrompts.length > 0 ? (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Suggested next prompts">
          {suggestedPrompts.map((chip) => (
            <Button key={chip.id} type="button" variant="outline" className="h-auto min-h-10 max-w-full whitespace-normal text-left" onClick={() => setMessage(chip.text)}>
              {chip.text}
            </Button>
          ))}
        </div>
      ) : null}
      {error && (
        <div ref={errorRef} tabIndex={-1} role="alert" className="rounded-2xl bg-card p-4 text-card-foreground shadow-surface focus:outline-none focus:ring-2 focus:ring-ring">
          <p>{error}</p>
          {failedPrompt ? <Button type="button" className="mt-3" onClick={() => void ask()}>Retry</Button> : null}
          <p className="mt-2"><FormLink /></p>
        </div>
      )}
      <form
        className="flex flex-col gap-3 sm:flex-row sm:items-end"
        onSubmit={(event) => {
          event.preventDefault();
          void ask();
        }}
      >
        <div className="min-w-0 flex-1 space-y-2">
          <label htmlFor="assistant-message" className="text-sm font-medium text-foreground">Message</label>
          <textarea
            id="assistant-message"
            name="message"
            value={message}
            disabled={pending}
            onChange={(event) => setMessage(event.target.value)}
            onKeyDown={onComposerKeyDown}
            className="flex min-h-24 w-full rounded-xl border border-transparent bg-muted/80 px-3.5 py-2 text-base text-foreground focus-visible:border-primary/35 focus-visible:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-70"
          />
        </div>
        <div className="flex gap-2">
          {pending ? (
            <Button type="button" variant="outline" onClick={() => {
              const id = turnIdRef.current;
              if (id) {
                void cancelAssistantTurn(id).catch(() => undefined);
                setCancelledNote('This turn was cancelled. Nothing was saved.');
              }
              abortRef.current?.abort();
            }}>Cancel</Button>
          ) : (
            <Button type="submit">Ask</Button>
          )}
        </div>
      </form>
    </div>
  );
}

export default AssistantPage;
