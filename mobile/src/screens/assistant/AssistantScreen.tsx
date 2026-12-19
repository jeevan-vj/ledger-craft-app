import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CompositeNavigationProp, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { NativeBottomTabNavigationProp } from '@bottom-tabs/react-navigation';
import { useQuery } from '@tanstack/react-query';
import type { AssistantConversationSummary, AssistantPart, AssistantProposal, ConversationDto } from '@ledgercraft/contracts';
import { AppPressable, PillButton } from '@/components/ui';
import { ProposalCard } from '@/components/assistant/ProposalCard';
import { AiConsentSheet, ASSISTANT_CONSENT } from '@/components/ai/AiConsentSheet';
import { hasAiConsent, recordAiConsent } from '@/features/ai/model/aiConsent';
import { GuidedQuestionCard, NewCustomerCard, SavedInvoiceCard } from '@/components/assistant/ChatCards';
import { nextGuidedQuestion } from '@/features/assistant/model/guidedQuestion';
import { getMe } from '@/features/auth/api/authApi';
import { AuthApiError } from '@/features/auth/api/http';
import {
  AssistantTurnPending,
  askAssistant,
  cancelAssistantTurn,
  deleteAssistantConversation,
  getAssistantConversation,
  getAssistantTurn,
  listAssistantConversations,
  partsFromMetadata,
  saveAssistantDraft,
} from '@/features/assistant/api/assistantApi';
import { assistantSessionLabel, clearAssistantConversationId, clearAssistantTurnId, readAssistantConversationId, readAssistantTurnId, writeAssistantConversationId, writeAssistantTurnId } from '@/features/assistant/model/assistantSession';
import { assistantScreenLink } from '@/features/assistant/model/assistantLinks';
import { readAssistantFailure, type AssistantFailure } from '@/features/assistant/model/assistantFailure';
import { applyAssistantStreamEvent } from '@/features/assistant/model/assistantStream';
import {
  applyCustomerPick,
  buildSaveBody,
  draftFromProposal,
  draftHasEdits,
  type ProposalDraft,
} from '@/features/assistant/model/proposalDraft';
import { clearProposalEdits, PROPOSAL_EDITS_DEBOUNCE_MS, proposalLineSignature, readProposalEdits, writeProposalEdits } from '@/features/assistant/model/proposalEditsStorage';
import type { HomeStackParamList, MainTabParamList } from '@/navigation/types';
import { getServerCapabilities } from '@/services/capabilitiesService';
import { useTheme } from '@/theme';
import { nextPromptChips } from '@/features/assistant/model/nextPromptChips';
import { randomId } from '@/utils/id';

type AssistantNavigation = CompositeNavigationProp<
  NativeStackNavigationProp<HomeStackParamList, 'Assistant'>,
  NativeBottomTabNavigationProp<MainTabParamList>
>;

const STARTERS = [
  { label: 'New invoice', text: 'Invoice ', send: false },
  { label: 'Who owes me money?', text: 'Who owes me money?', send: true },
  { label: 'Invoice a new customer', text: 'Invoice a new customer for ', send: false },
];

type UserTurn = { kind: 'user'; id: string; text: string };
type StoredPart = { id: string; part: AssistantPart };
type AssistantTurn = { kind: 'assistant'; id: string; conversationId: string; parts: StoredPart[]; preview?: string; status?: string };
type ThreadItem = UserTurn | AssistantTurn;

function AssistantPartView({ entry, siblings, drafts, savingId, conversationId, savedInvoices, latestProposalId, onOpen, onPick, onDraft, onSave }: Readonly<{
  entry: StoredPart;
  siblings: AssistantPart[];
  drafts: Record<string, ProposalDraft>;
  savingId: string | null;
  conversationId?: string;
  savedInvoices: Record<string, string>;
  latestProposalId: string | null;
  onOpen: (href: string) => void;
  onPick: (field: 'customerId' | 'itemId', option: { id: string; label: string }) => void;
  onDraft: (proposalId: string, next: ProposalDraft) => void;
  onSave: (proposal: AssistantProposal) => void;
}>) {
  const theme = useTheme();
  const { part } = entry;
  if (part.type === 'text') return <Text style={theme.type.body}>{part.text}</Text>;
  if (part.type === 'link') {
    return (
      <AppPressable accessibilityRole="link" accessibilityLabel={part.label} onPress={() => onOpen(part.href)} style={styles.link}>
        <Text style={[theme.type.callout, { color: theme.colors.accentText }]}>{part.label}</Text>
      </AppPressable>
    );
  }
  if (part.type === 'new_customer') {
    const proposal = siblings.find((candidate) => candidate.type === 'proposal');
    if (proposal?.type === 'proposal' && (proposal.proposal.customerId || savedInvoices[proposal.proposal.id])) return null;
    const picked = proposal?.type === 'proposal' && Boolean(drafts[proposal.proposal.id]?.customerId);
    return <NewCustomerCard name={part.name} hidden={picked} onCreated={(customer) => onPick('customerId', { id: customer.id, label: customer.name })} />;
  }
  if (part.type === 'quick_picks') {
    return (
      <View accessibilityLabel={part.prompt}>
        <Text style={theme.type.subhead}>{part.prompt}</Text>
        <View style={styles.picks}>
          {part.options.map((option) => (
            <AppPressable
              key={option.id}
              accessibilityRole="button"
              accessibilityLabel={option.label}
              accessibilityHint={part.prompt}
              onPress={() => onPick(part.field, option)}
              style={[styles.chip, { backgroundColor: theme.colors.accentFill, minHeight: theme.control.default }]}
            >
              <Text style={[theme.type.callout, { color: theme.colors.accentText }]}>{option.label}</Text>
            </AppPressable>
          ))}
        </View>
      </View>
    );
  }
  const savedId = savedInvoices[part.proposal.id];
  if (savedId) return <SavedInvoiceCard invoiceId={savedId} onOpen={() => onOpen(`/invoices/${savedId.toLowerCase()}`)} />;
  const draft = drafts[part.proposal.id] ?? draftFromProposal(part.proposal);
  const customerOffered = siblings.some((candidate) => candidate.type === 'new_customer' || (candidate.type === 'quick_picks' && candidate.field === 'customerId'));
  const question = part.proposal.id === latestProposalId ? nextGuidedQuestion(draft) : null;
  return (
    <View style={styles.reply}>
      <ProposalCard
        proposal={part.proposal}
        draft={draft}
        conversationId={conversationId}
        saving={savingId === part.proposal.id}
        onChange={(next) => onDraft(part.proposal.id, next)}
        onSave={() => onSave(part.proposal)}
      />
      {question && !(question.kind === 'customer' && customerOffered)
        ? <GuidedQuestionCard question={question} draft={draft} onAnswer={(next) => onDraft(part.proposal.id, next)} />
        : null}
    </View>
  );
}

export default function AssistantScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<AssistantNavigation>();
  const capabilities = useQuery({ queryKey: ['server-capabilities'], queryFn: getServerCapabilities, staleTime: Infinity });
  const consent = useQuery({ queryKey: ['ai-consent', 'assistant'], queryFn: () => hasAiConsent('assistant'), staleTime: Infinity, gcTime: 0 });
  const [agreed, setAgreed] = useState(false);
  const [composer, setComposer] = useState('');
  const [conversationId, setConversationId] = useState<string | undefined>();
  const [items, setItems] = useState<ThreadItem[]>([]);
  const [drafts, setDrafts] = useState<Record<string, ProposalDraft>>({});
  const [running, setRunning] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savedInvoices, setSavedInvoices] = useState<Record<string, string>>({});
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  // Follow new content only while the owner is reading the end of the chat.
  const followEnd = useRef(true);
  const [failure, setFailure] = useState<AssistantFailure | null>(null);
  const [sessions, setSessions] = useState<AssistantConversationSummary[]>([]);
  const [sessionsOpen, setSessionsOpen] = useState(false);
  const [scope, setScope] = useState<{ userId: string; organisationId: string } | null>(null);
  const savingRef = useRef<string | null>(null);
  const persistTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const proposalsRef = useRef<Record<string, AssistantProposal>>({});
  const draftsRef = useRef(drafts);
  const savedProposalIds = useRef(new Set<string>());
  draftsRef.current = drafts;
  const saveKeys = useRef(new Map<string, string>());
  const askAttempt = useRef<{ stamp: string; key: string } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const turnIdRef = useRef<string | null>(null);
  const recoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recoverGeneration = useRef(0);
  const [notice, setNotice] = useState<string | null>(null);
  const scopeRef = useRef<{ userId: string; organisationId: string } | null>(null);
  const conversationIdRef = useRef(conversationId);
  const itemsRef = useRef(items);
  conversationIdRef.current = conversationId;
  itemsRef.current = items;

  const draftFor = async (proposal: AssistantProposal): Promise<ProposalDraft> => {
    proposalsRef.current[proposal.id] = proposal;
    const current = scopeRef.current;
    if (!current) return draftFromProposal(proposal);
    const stored = await readProposalEdits({ ...current, proposalId: proposal.id }, proposalLineSignature(proposal.lines));
    return stored ?? draftFromProposal(proposal);
  };

  const writeSnapshot = (snapshot: Record<string, ProposalDraft>) => {
    const current = scopeRef.current;
    if (!current) return;
    for (const [proposalId, draft] of Object.entries(snapshot)) {
      if (savedProposalIds.current.has(proposalId)) continue;
      const proposal = proposalsRef.current[proposalId];
      if (!proposal || !draftHasEdits(proposal, draft)) continue;
      void writeProposalEdits({ ...current, proposalId }, draft, proposalLineSignature(proposal.lines));
    }
  };
  const writeSnapshotRef = useRef(writeSnapshot);
  writeSnapshotRef.current = writeSnapshot;

  const hydrate = async (conversation: ConversationDto) => {
    if ((conversation.context as { kind?: string } | null)?.kind !== 'assistant') return;
    const nextDrafts: Record<string, ProposalDraft> = {};
    const nextItems: ThreadItem[] = [];
    for (const message of conversation.messages) {
      if (message.role === 'user') {
        nextItems.push({ kind: 'user', id: message.id, text: message.content });
        continue;
      }
      if (message.role !== 'assistant') continue;
      const parts = partsFromMetadata(message.metadata, message.content).map((part) => ({
        id: part.type === 'proposal' ? part.proposal.id : randomId(),
        part,
      }));
      for (const entry of parts) {
        if (entry.part.type === 'proposal') nextDrafts[entry.part.proposal.id] = await draftFor(entry.part.proposal);
      }
      nextItems.push({ kind: 'assistant', id: message.id, conversationId: conversation.id, parts });
    }
    setConversationId(conversation.id);
    setItems(nextItems);
    setDrafts(nextDrafts);
  };

  useEffect(() => () => {
    recoverGeneration.current += 1;
    if (recoverTimer.current) clearTimeout(recoverTimer.current);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void getMe().then(async (me) => {
      if (cancelled || !me) return;
      const scope = { userId: me.user.id, organisationId: me.organisation.id };
      scopeRef.current = scope;
      setScope(scope);
      const storedTurn = await readAssistantTurnId(scope.userId, scope.organisationId);
      if (!cancelled && storedTurn) void recoverTurn(scope, storedTurn);
      const stored = await readAssistantConversationId(scope.userId, scope.organisationId);
      if (cancelled || !stored) return;
      const conversation = await getAssistantConversation(stored);
      if (cancelled) return;
      if (!conversation || (conversation.context as { kind?: string } | null)?.kind !== 'assistant') {
        await clearAssistantConversationId(scope.userId, scope.organisationId);
        return;
      }
      if (conversationIdRef.current || itemsRef.current.length > 0) return;
      void hydrate(conversation);
    }).catch(() => undefined);
    return () => { cancelled = true; };
    // Restore once. hydrate closes over the latest scope ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!scope || Object.keys(drafts).length === 0) return;
    let pending = true;
    const snapshot = drafts;
    const handle = setTimeout(() => {
      pending = false;
      persistTimer.current = null;
      writeSnapshotRef.current(snapshot);
    }, PROPOSAL_EDITS_DEBOUNCE_MS);
    persistTimer.current = handle;
    return () => {
      clearTimeout(handle);
      if (pending) writeSnapshotRef.current(snapshot);
    };
  }, [drafts, scope]);

  const openForm = (href = '/invoices/new') => {
    const link = assistantScreenLink(href);
    navigation.navigate(link.tab, link.params);
  };

  const submit = async (raw: string) => {
    const message = raw.trim();
    if (!message || running) return;
    const id = randomId();
    const liveId = randomId();
    const stamp = JSON.stringify({ conversationId: conversationId ?? null, message });
    const idempotencyKey = askAttempt.current?.stamp === stamp ? askAttempt.current.key : randomId();
    askAttempt.current = { stamp, key: idempotencyKey };
    setFailure(null);
    setComposer('');
    followEnd.current = true;
    setItems((current) => [
      ...current,
      { kind: 'user', id, text: message },
      { kind: 'assistant', id: liveId, conversationId: conversationId ?? '', parts: [], preview: '' },
    ]);
    setRunning(true);
    const controller = new AbortController();
    abortRef.current = controller;
    const seedDrafts = async (parts: AssistantPart[]) => {
      const seeded: Record<string, ProposalDraft> = {};
      for (const part of parts) {
        if (part.type === 'proposal') seeded[part.proposal.id] = await draftFor(part.proposal);
      }
      setDrafts((current) => {
        const next = { ...current };
        for (const [proposalId, draft] of Object.entries(seeded)) {
          if (!next[proposalId]) next[proposalId] = draft;
        }
        return next;
      });
    };
    try {
      const reply = await askAssistant(conversationId ? { conversationId, message } : { message }, controller.signal, idempotencyKey, (event) => {
        if (event.type === 'turn.started') {
          setConversationId(event.conversationId);
          if (event.turnId) {
            turnIdRef.current = event.turnId;
            if (scopeRef.current) void writeAssistantTurnId(scopeRef.current.userId, scopeRef.current.organisationId, event.turnId);
          }
          if (scopeRef.current) void writeAssistantConversationId(scopeRef.current.userId, scopeRef.current.organisationId, event.conversationId);
        }
        if (event.type === 'tool.result' || event.type === 'turn.completed') void seedDrafts(event.parts);
        setItems((current) => current.map((item) => {
          if (item.kind !== 'assistant' || item.id !== liveId) return item;
          const next = applyAssistantStreamEvent({
            parts: item.parts.map((entry) => entry.part),
            preview: item.preview ?? '',
            status: item.status,
          }, event);
          return {
            ...item,
            conversationId: event.type === 'turn.started' || event.type === 'turn.completed' ? event.conversationId : item.conversationId,
            preview: next.preview,
            status: next.status,
            parts: next.parts.map((part, index) => item.parts[index]?.part === part ? item.parts[index] : { id: randomId(), part }),
          };
        }));
      });
      askAttempt.current = null;
      turnIdRef.current = null;
      if (scopeRef.current) void clearAssistantTurnId(scopeRef.current.userId, scopeRef.current.organisationId);
      if (scopeRef.current) void writeAssistantConversationId(scopeRef.current.userId, scopeRef.current.organisationId, reply.conversationId);
      setConversationId(reply.conversationId);
      await seedDrafts(reply.parts);
      setItems((current) => current.map((item) => (
        item.kind === 'assistant' && item.id === liveId
          ? { kind: 'assistant', id: liveId, conversationId: reply.conversationId, parts: reply.parts.map((part) => ({ id: randomId(), part })) }
          : item
      )));
    } catch (error) {
      if (error instanceof AssistantTurnPending) {
        turnIdRef.current = error.turnId;
        if (scopeRef.current) void writeAssistantTurnId(scopeRef.current.userId, scopeRef.current.organisationId, error.turnId);
        setConversationId(error.conversationId);
        void recoverTurn(scopeRef.current, error.turnId);
        return;
      }
      setItems((current) => current.filter((item) => item.id !== id && item.id !== liveId));
      setComposer(message);
      if (error instanceof AuthApiError && error.conversationId && scopeRef.current) {
        void writeAssistantConversationId(scopeRef.current.userId, scopeRef.current.organisationId, error.conversationId);
        setConversationId((current) => current ?? error.conversationId);
      }
      if (!controller.signal.aborted) setFailure(readAssistantFailure(error));
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  };

  const recoverTurn = async (
    scope: { userId: string; organisationId: string } | null,
    turnId: string,
    generation = recoverGeneration.current,
    attempt = 0,
    startedAt = Date.now(),
  ) => {
    if (generation !== recoverGeneration.current) return;
    const turn = await getAssistantTurn(turnId).catch(() => null);
    if (generation !== recoverGeneration.current) return;
    if (recoverTimer.current) clearTimeout(recoverTimer.current);
    if (!turn) {
      if (scope) void clearAssistantTurnId(scope.userId, scope.organisationId);
      setRunning(false);
      return;
    }
    if (turn.status === 'running' || turn.status === 'queued') {
      if (Date.now() - startedAt >= 40_000 || attempt >= 12) {
        setRunning(false);
        turnIdRef.current = null;
        if (scope) void clearAssistantTurnId(scope.userId, scope.organisationId);
        setFailure({ code: 'ASSISTANT_TIMEOUT', message: 'The assistant took too long. Nothing was saved. Use Invoices to continue.' });
        return;
      }
      setRunning(true);
      setConversationId(turn.conversationId);
      setItems((current) => current.some((item) => item.id === turnId) ? current : [
        ...current,
        { kind: 'assistant', id: turnId, conversationId: turn.conversationId, parts: turn.parts.map((part) => ({ id: randomId(), part })), status: 'Recovering this turn' },
      ]);
      const delay = [400, 800, 1_600, 3_200][Math.min(attempt, 3)] ?? 3_200;
      recoverTimer.current = setTimeout(() => { void recoverTurn(scope, turnId, generation, attempt + 1, startedAt); }, delay);
      return;
    }
    setRunning(false);
    turnIdRef.current = null;
    if (scope) void clearAssistantTurnId(scope.userId, scope.organisationId);
    if (turn.status === 'completed' && turn.parts.length > 0) {
      setConversationId(turn.conversationId);
      setItems((current) => {
        const reply = { kind: 'assistant' as const, id: turnId, conversationId: turn.conversationId, parts: turn.parts.map((part) => ({ id: randomId(), part })) };
        return current.some((item) => item.id === turnId) ? current.map((item) => item.id === turnId ? reply : item) : [...current, reply];
      });
      return;
    }
    if (turn.status === 'cancelled') setNotice('This turn was cancelled. Nothing was saved.');
    if (turn.status === 'failed') {
      setFailure({
        code: turn.error?.code ?? 'ASSISTANT_TIMEOUT',
        message: turn.error?.message ?? 'The assistant took too long. Nothing was saved. Use Invoices to continue.',
      });
    }
  };

  const cancel = () => {
    const id = turnIdRef.current;
    if (id) {
      void cancelAssistantTurn(id);
      setNotice('This turn was cancelled. Nothing was saved.');
    }
    abortRef.current?.abort();
  };

  const clearChat = () => {
    const scope = scopeRef.current;
    if (scope) {
      void clearAssistantConversationId(scope.userId, scope.organisationId);
      void clearAssistantTurnId(scope.userId, scope.organisationId);
    }
    turnIdRef.current = null;
    setNotice(null);
    setConversationId(undefined);
    setItems([]);
    setDrafts({});
    setFailure(null);
    setComposer('');
    setSessionsOpen(false);
    askAttempt.current = null;
  };

  const openSessions = () => {
    setSessionsOpen((open) => !open);
    void listAssistantConversations().then(setSessions).catch(() => setSessions([]));
  };

  const chooseSession = (id: string) => {
    const scope = scopeRef.current;
    if (scope) void writeAssistantConversationId(scope.userId, scope.organisationId, id);
    setSessionsOpen(false);
    void getAssistantConversation(id).then((conversation) => {
      if (!conversation || (conversation.context as { kind?: string } | null)?.kind !== 'assistant') {
        if (scope) void clearAssistantConversationId(scope.userId, scope.organisationId);
        setConversationId((current) => (current === id ? undefined : current));
        return;
      }
      void hydrate(conversation);
    }).catch(() => undefined);
  };

  const removeChat = () => {
    if (!conversationId || running) return;
    void deleteAssistantConversation(conversationId).then(clearChat).catch((error: unknown) => {
      setFailure(readAssistantFailure(error));
    });
  };

  const save = async (turnId: string, proposal: AssistantProposal) => {
    if (savingRef.current) return;
    const draft = drafts[proposal.id] ?? draftFromProposal(proposal);
    const body = buildSaveBody(turnId, proposal, draft);
    const stamp = JSON.stringify(body);
    const key = saveKeys.current.get(stamp) ?? randomId();
    saveKeys.current.set(stamp, key);
    savingRef.current = proposal.id;
    setSavingId(proposal.id);
    setFailure(null);
    try {
      const saved = await saveAssistantDraft(body, key);
      savedProposalIds.current.add(proposal.id);
      if (persistTimer.current) clearTimeout(persistTimer.current);
      if (scopeRef.current) await clearProposalEdits({ ...scopeRef.current, proposalId: proposal.id });
      setSavedInvoices((current) => ({ ...current, [proposal.id]: saved.id }));
    } catch (error) {
      if (!savingRef.current) return;
      setFailure(readAssistantFailure(error));
    } finally {
      savingRef.current = null;
      setSavingId(null);
    }
  };

  const pick = (turn: AssistantTurn, field: 'customerId' | 'itemId', option: { id: string; label: string }) => {
    const proposal = turn.parts.find((entry) => entry.part.type === 'proposal')?.part;
    if (field === 'customerId' && proposal?.type === 'proposal') {
      setDrafts((current) => {
        const draft = current[proposal.proposal.id] ?? draftFromProposal(proposal.proposal);
        return { ...current, [proposal.proposal.id]: applyCustomerPick(draft, option.id, option.label) };
      });
      return;
    }
    void submit(`Use ${option.label}`);
  };

  useEffect(() => {
    if (!running) {
      setStartedAt(null);
      return;
    }
    setStartedAt((current) => current ?? Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [running]);

  if (capabilities.isPending || consent.isPending) {
    return (
      <View style={[styles.center, { backgroundColor: theme.colors.background }]}>
        <ActivityIndicator color={theme.colors.accent} accessibilityLabel="Checking the assistant" />
      </View>
    );
  }

  if (capabilities.data?.assistant !== 'available') {
    return (
      <View style={[styles.fallback, { backgroundColor: theme.colors.background }]}>
        <Text style={theme.type.headline}>The assistant is turned off.</Text>
        <Text style={theme.type.subhead}>Use the invoice form to continue.</Text>
        <PillButton label="Open the invoice form" onPress={() => openForm('/invoices/new')} />
      </View>
    );
  }

  if (!agreed && consent.data !== true) {
    return (
      <AiConsentSheet
        copy={ASSISTANT_CONSENT}
        onAgree={async () => {
          await recordAiConsent('assistant');
          setAgreed(true);
        }}
        onDecline={() => openForm('/invoices/new')}
      />
    );
  }

  const latest = items.at(-1);
  let latestProposalId: string | null = null;
  for (const item of items) {
    if (item.kind !== 'assistant') continue;
    for (const entry of item.parts) if (entry.part.type === 'proposal') latestProposalId = entry.part.proposal.id;
  }
  const latestDraft = latestProposalId ? drafts[latestProposalId] : undefined;
  const guiding = Boolean(latestProposalId && !savedInvoices[latestProposalId] && latestDraft && nextGuidedQuestion(latestDraft));
  const elapsed = startedAt ? Math.max(0, Math.floor((now - startedAt) / 1_000)) : 0;
  const suggestedPrompts = !running && !failure && !guiding && composer.trim() === '' && latest?.kind === 'assistant'
    ? nextPromptChips(latest.parts.map((entry) => entry.part).filter((part) => !(part.type === 'proposal' && savedInvoices[part.proposal.id])), drafts)
    : [];

  return (
    <KeyboardAvoidingView
      style={[styles.screen, { backgroundColor: theme.colors.background }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 100 : 0}
      accessibilityLabel="Assistant conversation"
    >
      <ScrollView
        ref={scrollRef}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.thread}
        scrollEventThrottle={100}
        onScroll={({ nativeEvent }) => {
          const { contentOffset, contentSize, layoutMeasurement } = nativeEvent;
          followEnd.current = contentSize.height - (contentOffset.y + layoutMeasurement.height) < 120;
        }}
        onContentSizeChange={() => {
          if (followEnd.current) scrollRef.current?.scrollToEnd({ animated: false });
        }}
      >
        <View style={styles.sessions}>
          <PillButton label="Chats" variant="ghost" onPress={openSessions} />
          <PillButton label="New chat" variant="ghost" onPress={clearChat} />
          <PillButton label="Delete chat" variant="ghost" disabled={!conversationId || running} onPress={removeChat} />
        </View>
        {items.length === 0 && !running ? (
          <View style={styles.empty}>
            <Text style={theme.type.title}>What are we invoicing today?</Text>
            <Text style={theme.type.subhead}>Try “Invoice Mike Ross for 2 hours labour at $95 plus GST, due Friday”. I’ll ask for anything missing, and add the customer if they’re new.</Text>
            <View style={styles.suggestRow}>
              {STARTERS.map((starter) => (
                <AppPressable
                  key={starter.label}
                  accessibilityRole="button"
                  accessibilityLabel={starter.label}
                  onPress={() => (starter.send ? void submit(starter.text) : setComposer(starter.text))}
                  style={[styles.suggest, { backgroundColor: theme.colors.fill, borderColor: theme.colors.border, minHeight: theme.control.default }]}
                >
                  <Text style={[theme.type.callout, { color: theme.colors.text }]}>{starter.label}</Text>
                </AppPressable>
              ))}
            </View>
          </View>
        ) : null}
        {sessionsOpen ? (
          <View accessibilityLabel="Assistant chats">
            {sessions.length === 0 ? <Text style={theme.type.body}>No saved chats yet.</Text> : sessions.map((session) => (
              <AppPressable key={session.id} accessibilityRole="button" onPress={() => chooseSession(session.id)}>
                <Text style={theme.type.body}>{assistantSessionLabel(session)}</Text>
              </AppPressable>
            ))}
          </View>
        ) : null}
        {items.map((item) => item.kind === 'user' ? (
          <View key={item.id} style={styles.userRow}>
            <Text style={[theme.type.body, styles.user, { color: theme.colors.text, backgroundColor: theme.colors.fill }]}>{item.text}</Text>
          </View>
        ) : (
          <View key={item.id} style={styles.reply}>
            {item.status ? <Text style={theme.type.subhead}>{item.status}</Text> : null}
            {item.preview ? <Text style={theme.type.body}>{item.preview}</Text> : null}
            {item.parts.map((entry) => (
              <AssistantPartView
                key={entry.id}
                entry={entry}
                siblings={item.parts.map((sibling) => sibling.part)}
                savedInvoices={savedInvoices}
                latestProposalId={latestProposalId}
                drafts={drafts}
                savingId={savingId}
                conversationId={item.conversationId}
                onOpen={openForm}
                onPick={(field, option) => pick(item, field, option)}
                onDraft={(proposalId, next) => setDrafts((current) => ({ ...current, [proposalId]: next }))}
                onSave={(proposal) => { void save(item.conversationId, proposal); }}
              />
            ))}
          </View>
        ))}
        {running ? (
          <View accessibilityRole="progressbar" accessibilityLabel="Assistant is working" style={styles.progress}>
            <ActivityIndicator color={theme.colors.accent} />
            <Text style={theme.type.body}>Working on that{elapsed > 0 ? ` · ${elapsed}s` : ''}</Text>
            <PillButton label="Cancel" variant="secondary" onPress={cancel} />
          </View>
        ) : null}
        {notice ? <Text style={theme.type.body}>{notice}</Text> : null}
        {failure ? (
          <View accessibilityRole="alert" style={[styles.error, { backgroundColor: theme.colors.dangerFill }]}>
            <Text style={[theme.type.body, { color: theme.colors.danger }]}>{failure.message}</Text>
            <PillButton label="Open the invoice form" variant="secondary" onPress={() => openForm('/invoices/new')} />
          </View>
        ) : null}
      </ScrollView>
      <View style={[styles.composer, { borderTopColor: theme.colors.separator, paddingBottom: Math.max(insets.bottom, 12) }]}>
        {suggestedPrompts.length > 0 ? (
          <View accessibilityLabel="Suggested next prompts" style={styles.suggestRow}>
            {suggestedPrompts.map((chip) => (
              <AppPressable
                key={chip.id}
                accessibilityRole="button"
                accessibilityLabel={chip.text}
                onPress={() => setComposer(chip.text)}
                style={[styles.suggest, { backgroundColor: theme.colors.fill, borderColor: theme.colors.border, minHeight: theme.control.default }]}
              >
                <Text style={[theme.type.callout, { color: theme.colors.text }]}>{chip.text}</Text>
              </AppPressable>
            ))}
          </View>
        ) : null}
        <View style={styles.composerRow}>
        <TextInput
          accessibilityLabel="Message"
          value={composer}
          onChangeText={setComposer}
          editable={!running}
          placeholder={items.length ? 'Reply, or ask for something else' : 'Describe the job you want to invoice'}
          placeholderTextColor={theme.colors.textTertiary}
          style={[styles.input, theme.type.body, { color: theme.colors.text, backgroundColor: theme.colors.fill, minHeight: theme.control.default }]}
          multiline
        />
        <PillButton label="Ask" disabled={running || composer.trim().length === 0} onPress={() => { void submit(composer); }} />
        </View>
        <Text style={theme.type.footnote}>Assistant messages and proposals older than 90 days are deleted, including archived chats. Saved invoices are kept.</Text>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  fallback: { flex: 1, justifyContent: 'center', gap: 12, padding: 20 },
  thread: { padding: 20, gap: 16 },
  sessions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  reply: { gap: 12 },
  userRow: { alignItems: 'flex-end' },
  user: { maxWidth: '85%', borderRadius: 20, borderBottomRightRadius: 8, paddingHorizontal: 14, paddingVertical: 10, overflow: 'hidden' },
  empty: { gap: 12, paddingTop: 12 },
  picks: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  chip: { borderRadius: 999, paddingHorizontal: 16, justifyContent: 'center' },
  link: { minHeight: 48, justifyContent: 'center' },
  progress: { gap: 8 },
  error: { borderRadius: 16, padding: 12, gap: 8 },
  composer: { gap: 8, paddingHorizontal: 16, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
  composerRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  suggestRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  suggest: { maxWidth: '100%', flexShrink: 1, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 16, justifyContent: 'center' },
  input: { flex: 1, borderRadius: 24, paddingHorizontal: 16, paddingVertical: 12, maxHeight: 160 },
});
