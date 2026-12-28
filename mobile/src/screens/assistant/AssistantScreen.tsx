import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { CompositeNavigationProp, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { NativeBottomTabNavigationProp } from '@bottom-tabs/react-navigation';
import { useQuery } from '@tanstack/react-query';
import type { AssistantConversationSummary, AssistantPart, AssistantProposal, AssistantSuggestedReply, ConversationDto } from '@ledgercraft/contracts';
import { AppPressable, PillButton } from '@/components/ui';
import { ProposalCard } from '@/components/assistant/ProposalCard';
import { AiConsentSheet, ASSISTANT_CONSENT } from '@/components/ai/AiConsentSheet';
import { hasAiConsent, recordAiConsent } from '@/features/ai/model/aiConsent';
import { GuidedQuestionCard, NewCustomerCard, SavedDocumentCard } from '@/components/assistant/ChatCards';
import { ActionCard } from '@/components/assistant/ActionCards';
import { repliesAfter, type CardKind } from '@/features/assistant/model/actionCard';
import { readSavedDocuments, writeSavedDocuments } from '@/features/assistant/model/savedDocuments';
import { RichText, isRichTextBlock } from '@/components/assistant/RichText';
import { earlierDraftLabel, nextGuidedQuestion, repeatsCardQuestion } from '@/features/assistant/model/guidedQuestion';
import { getMe } from '@/features/auth/api/authApi';
import { AuthApiError } from '@/features/auth/api/http';
import {
  AssistantTurnPending,
  askAssistant,
  cancelAssistantTurn,
  deleteAssistantConversation,
  getAssistantConversation,
  getAssistantStarters,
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
  carryEdits,
  pickedCustomer,
  draftFromProposal,
  draftHasEdits,
  type ProposalDraft,
} from '@/features/assistant/model/proposalDraft';
import { clearProposalEdits, PROPOSAL_EDITS_DEBOUNCE_MS, proposalLineSignature, readProposalEdits, writeProposalEdits } from '@/features/assistant/model/proposalEditsStorage';
import type { HomeStackParamList, MainTabParamList } from '@/navigation/types';
import { getServerCapabilities } from '@/services/capabilitiesService';
import { elevatedShadow, groupedShadow, useTheme } from '@/theme';
import { suggestedRepliesOf } from '@/features/assistant/model/suggestedReplies';
import { randomId } from '@/utils/id';

type AssistantNavigation = CompositeNavigationProp<
  NativeStackNavigationProp<HomeStackParamList, 'Assistant'>,
  NativeBottomTabNavigationProp<MainTabParamList>
>;

/** Shown until the server says what is open in this business, and when it cannot. */
const STARTERS: AssistantSuggestedReply[] = [
  { label: 'Draft an invoice', message: 'Draft an invoice' },
  { label: 'Draft a quote', message: 'Draft a quote' },
  { label: 'Add an expense', message: 'Add an expense' },
  { label: 'Record a payment', message: 'Record a payment' },
  { label: 'Who owes me money?', message: 'Who owes me money?' },
  { label: 'Business summary', message: 'Give me a business summary' },
];

function starterIcon(message: string): React.ComponentProps<typeof Feather>['name'] {
  if (/reminder/i.test(message)) return 'bell';
  if (/quote/i.test(message)) return 'clipboard';
  if (/expense/i.test(message)) return 'shopping-bag';
  if (/payment/i.test(message)) return 'check-circle';
  if (/owes/i.test(message)) return 'dollar-sign';
  if (/summary/i.test(message)) return 'bar-chart-2';
  return 'file-text';
}

/** A quiet time label shows above a turn when this much time has passed since the last one. */
const TIME_GAP_MS = 5 * 60_000;

function timeLabel(at: number): string {
  return new Date(at).toLocaleTimeString('en-NZ', { hour: 'numeric', minute: '2-digit' }).toUpperCase();
}

function sessionCountLabel(count: number): string {
  return `${count} saved ${count === 1 ? 'chat' : 'chats'}`;
}

type UserTurn = { kind: 'user'; id: string; text: string; at?: number };
type StoredPart = { id: string; part: AssistantPart };
type AssistantTurn = { kind: 'assistant'; id: string; conversationId: string; parts: StoredPart[]; preview?: string; status?: string };
type ThreadItem = UserTurn | AssistantTurn;

function HeaderIconButton({ icon, label, onPress, disabled }: Readonly<{
  icon: React.ComponentProps<typeof Feather>['name'];
  label: string;
  onPress: () => void;
  disabled?: boolean;
}>) {
  const theme = useTheme();
  return (
    <AppPressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      hitSlop={6}
      onPress={onPress}
      style={({ pressed }) => [
        styles.iconButton,
        { backgroundColor: theme.colors.surface, borderColor: theme.colors.border, opacity: disabled ? 0.4 : pressed ? 0.75 : 1 },
      ]}
    >
      <Feather name={icon} size={17} color={theme.colors.text} />
    </AppPressable>
  );
}

/**
 * One compact flex row: close and Chats on the left, the title in the middle, chat actions on the right.
 * Both side groups share a min width so the title stays centred, and the title column shrinks
 * instead of overlapping when a side grows (99+ badge, large text).
 */
/**
 * On iOS the assistant opens as a modal sheet, which already sits below the status bar, so the
 * full top inset only adds dead space. Android and full-screen contexts still clear the status bar.
 */
function headerTopPadding(insetTop: number): number {
  return Platform.OS === 'ios' ? Math.min(insetTop, 14) : Math.max(insetTop, 12);
}

function AssistantHeader({ onClose, chats }: Readonly<{
  onClose: () => void;
  chats?: { count: number; open: boolean; onToggle: () => void; onNew: () => void; onDelete: () => void; canDelete: boolean };
}>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.header, { paddingTop: headerTopPadding(insets.top), backgroundColor: theme.colors.background, borderBottomColor: theme.colors.separator }]}>
      <View style={styles.headerSide}>
        <HeaderIconButton icon="chevron-left" label="Close" onPress={onClose} />
        {chats ? (
          <AppPressable
            accessibilityRole="button"
            accessibilityLabel="Chats"
            accessibilityState={{ expanded: chats.open }}
            hitSlop={4}
            onPress={chats.onToggle}
            style={({ pressed }) => [
              styles.chatsPill,
              {
                backgroundColor: chats.open ? theme.colors.accentFill : theme.colors.surface,
                borderColor: theme.colors.border,
                opacity: pressed ? 0.75 : 1,
              },
            ]}
          >
            <Feather name="message-square" size={15} color={chats.open ? theme.colors.accentText : theme.colors.text} />
            {chats.count > 0 ? (
              <View accessibilityLabel={sessionCountLabel(chats.count)} style={[styles.badge, { backgroundColor: theme.colors.fill }]}>
                <Text style={[theme.type.caption, { color: theme.colors.textSecondary }]}>{chats.count > 99 ? '99+' : chats.count}</Text>
              </View>
            ) : null}
          </AppPressable>
        ) : null}
      </View>
      <View style={styles.headerCenter}>
        <View style={[styles.titlePill, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }]}>
          <View style={[styles.titleDot, { backgroundColor: theme.colors.accent }]} />
          <Text accessibilityRole="header" numberOfLines={1} style={[theme.type.callout, styles.titleText]}>Assistant</Text>
        </View>
      </View>
      <View style={[styles.headerSide, styles.headerRight]}>
        {chats ? (
          <>
            <HeaderIconButton icon="edit" label="New chat" onPress={chats.onNew} />
            <HeaderIconButton icon="trash-2" label="Delete chat" disabled={!chats.canDelete} onPress={chats.onDelete} />
          </>
        ) : null}
      </View>
    </View>
  );
}

type QuickPicksPart = Extract<AssistantPart, { type: 'quick_picks' }>;
/** `said` tells two rows with the same name apart when the pick is sent as a message. */
type PickOption = { id: string; label: string; said?: string };

/**
 * A tappable list: icon, name, an optional muted detail line, and a chevron. The optional
 * last row opens an add-customer form in the chat, or puts "For " in the composer for a
 * custom item. Neither saves anything on its own.
 */
function QuickPicksCard({ part, purpose, onPick, onPrefill }: Readonly<{
  part: QuickPicksPart;
  purpose: 'invoice' | 'quote';
  onPick: (field: QuickPicksPart['field'], option: PickOption) => void;
  onPrefill: (text: string) => void;
}>) {
  const theme = useTheme();
  const [adding, setAdding] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const custom = part.allowCustom;
  if (dismissed) return null;
  const onCustom = () => {
    if (!custom) return;
    if (custom.action === 'new_customer') setAdding((open) => !open);
    else onPrefill('For ');
  };
  return (
    <View style={styles.reply}>
      <View accessibilityLabel={part.prompt} style={[styles.pickCard, groupedShadow, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }]}>
        <View style={styles.pickHeader}>
          <Text style={[theme.type.headline, styles.pickPrompt]}>{part.prompt}</Text>
          <AppPressable
            accessibilityRole="button"
            accessibilityLabel="Dismiss choices"
            hitSlop={8}
            onPress={() => setDismissed(true)}
            style={({ pressed }) => [styles.pickDismiss, { opacity: pressed ? 0.6 : 1 }]}
          >
            <Feather name="x" size={16} color={theme.colors.textTertiary} />
          </AppPressable>
        </View>
        <View style={styles.picks}>
          {part.options.map((option, index) => {
            const letter = String.fromCharCode(65 + (index % 26));
            const selected = selectedId === option.id;
            return (
              <AppPressable
                key={option.id}
                accessibilityRole="button"
                accessibilityLabel={option.label}
                accessibilityHint={option.subtitle ? `${option.subtitle}. ${part.prompt}` : part.prompt}
                onPress={() => {
                  setSelectedId(option.id);
                  const shared = part.options.filter((other) => other.label.toLowerCase() === option.label.toLowerCase()).length > 1;
                  onPick(part.field, { id: option.id, label: option.label, ...(shared && option.subtitle ? { said: `${option.label} (${option.subtitle})` } : {}) });
                }}
                style={({ pressed }) => [
                  styles.pickRow,
                  {
                    minHeight: option.subtitle ? 56 : theme.control.touchTarget,
                    borderTopColor: theme.colors.separator,
                    borderTopWidth: index === 0 ? 0 : StyleSheet.hairlineWidth,
                    backgroundColor: pressed || selected ? theme.colors.fill : 'transparent',
                  },
                ]}
              >
                {({ pressed }) => (
                  <>
                    <View
                      style={[
                        styles.pickBadge,
                        {
                          backgroundColor: pressed || selected ? theme.colors.accent : theme.colors.fill,
                          borderColor: pressed || selected ? theme.colors.accent : theme.colors.border,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          theme.type.callout,
                          styles.pickBadgeText,
                          { color: pressed || selected ? theme.colors.accentForeground : theme.colors.text },
                        ]}
                      >
                        {letter}
                      </Text>
                    </View>
                    <View style={styles.pickText}>
                      <Text numberOfLines={2} style={theme.type.body}>{option.label}</Text>
                      {option.subtitle ? (
                        <Text numberOfLines={1} style={[theme.type.footnote, { color: theme.colors.textSecondary }]}>{option.subtitle}</Text>
                      ) : null}
                    </View>
                    <Feather name="chevron-right" size={18} color={theme.colors.textTertiary} />
                  </>
                )}
              </AppPressable>
            );
          })}
          {custom ? (
            <AppPressable
              accessibilityRole="button"
              accessibilityLabel={custom.label}
              accessibilityHint={custom.action === 'new_customer' ? 'Opens a form to add a customer. Nothing is saved until you tap Add customer.' : 'Fills the message box for you to describe the item'}
              accessibilityState={custom.action === 'new_customer' ? { expanded: adding } : undefined}
              onPress={onCustom}
              style={({ pressed }) => [
                styles.pickRow,
                {
                  minHeight: theme.control.touchTarget,
                  borderTopColor: theme.colors.separator,
                  borderTopWidth: part.options.length ? StyleSheet.hairlineWidth : 0,
                  backgroundColor: pressed ? theme.colors.fill : 'transparent',
                },
              ]}
            >
              <View style={[styles.pickBadge, { backgroundColor: theme.colors.accentFill, borderColor: 'transparent' }]}>
                <Feather name="plus" size={15} color={theme.colors.accentText} />
              </View>
              <Text style={[theme.type.body, styles.pickText, { color: theme.colors.accentText, fontWeight: '600' }]}>{custom.label.replace(/^\+\s*/, '')}</Text>
              <Feather name={adding ? 'chevron-up' : 'chevron-right'} size={18} color={theme.colors.accentText} />
            </AppPressable>
          ) : null}
        </View>
      </View>
      <Text style={[theme.type.footnote, styles.pickHint, { color: theme.colors.textSecondary }]}>Or answer in the chat below</Text>
      {adding ? (
        <NewCustomerCard
          name=""
          purpose={purpose}
          onCancel={() => setAdding(false)}
          onCreated={(customer) => onPick('customerId', { id: customer.id, label: customer.name })}
        />
      ) : null}
    </View>
  );
}

function AssistantPartView({ entry, siblings, drafts, savingId, conversationId, savedInvoices, latestProposalId, onOpen, onPick, onPrefill, onDone, onDraft, onSave }: Readonly<{
  entry: StoredPart;
  siblings: AssistantPart[];
  drafts: Record<string, ProposalDraft>;
  savingId: string | null;
  conversationId?: string;
  savedInvoices: Record<string, string>;
  latestProposalId: string | null;
  onOpen: (href: string) => void;
  onPick: (field: 'customerId' | 'itemId', option: PickOption) => void;
  onPrefill: (text: string) => void;
  /** Remembers what a card saved, so it stays finished when the chat is opened again. */
  onDone: (cardId: string, savedId: string) => void;
  onDraft: (proposalId: string, next: ProposalDraft) => void;
  onSave: (proposal: AssistantProposal) => void;
}>) {
  const theme = useTheme();
  const [reopened, setReopened] = useState(false);
  const { part } = entry;
  const besideProposal = siblings.find((candidate) => candidate.type === 'proposal');
  const purpose = besideProposal?.type === 'proposal'
    ? besideProposal.proposal.kind
    : siblings.some((candidate) => candidate.type === 'quick_picks' && / quote /.test(candidate.prompt)) ? 'quote' : 'invoice';
  if (part.type === 'card') return <ActionCard part={part} doneId={savedInvoices[part.id]} onDone={(savedId) => onDone(part.id, savedId)} onOpen={onOpen} />;
  // Shown above the composer instead, for the latest turn only.
  if (part.type === 'suggested_replies') return null;
  if (part.type === 'text') {
    if (repeatsCardQuestion(siblings, part.text)) return null;
    return (
      <View
        testID="assistant-text-bubble"
        style={[styles.bubble, isRichTextBlock(part.text) && styles.bubbleBlock, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }]}
      >
        <RichText text={part.text} />
      </View>
    );
  }
  if (part.type === 'link') {
    return (
      <AppPressable
        accessibilityRole="link"
        accessibilityLabel={part.label}
        onPress={() => onOpen(part.href)}
        style={({ pressed }) => [
          styles.linkChip,
          { backgroundColor: theme.colors.accentFill, borderColor: theme.colors.border, opacity: pressed ? 0.8 : 1 },
        ]}
      >
        <Feather name={part.href.startsWith('/invoices/') && part.href !== '/invoices/new' ? 'file-text' : 'arrow-up-right'} size={16} color={theme.colors.accentText} />
        <Text numberOfLines={2} style={[theme.type.callout, styles.linkLabel, { color: theme.colors.accentText }]}>{part.label}</Text>
        <Text style={[theme.type.headline, { color: theme.colors.accentText }]}>›</Text>
      </AppPressable>
    );
  }
  if (part.type === 'new_customer') {
    const proposal = besideProposal;
    if (proposal?.type === 'proposal' && (proposal.proposal.customerId || savedInvoices[proposal.proposal.id])) return null;
    const picked = proposal?.type === 'proposal' && Boolean(drafts[proposal.proposal.id]?.customerId);
    return <NewCustomerCard name={part.name} purpose={purpose} hidden={picked} onCreated={(customer) => onPick('customerId', { id: customer.id, label: customer.name })} />;
  }
  if (part.type === 'quick_picks') return <QuickPicksCard part={part} purpose={purpose} onPick={onPick} onPrefill={onPrefill} />;
  const savedId = savedInvoices[part.proposal.id];
  if (savedId) return <SavedDocumentCard kind={part.proposal.kind} id={savedId} onOpen={onOpen} />;
  const draft = drafts[part.proposal.id] ?? draftFromProposal(part.proposal);
  if (latestProposalId !== null && part.proposal.id !== latestProposalId && !reopened) {
    return <PillButton label={earlierDraftLabel(part.proposal.kind, draft, drafts[latestProposalId])} variant="ghost" onPress={() => setReopened(true)} />;
  }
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
        ? <GuidedQuestionCard question={question} kind={part.proposal.kind} draft={draft} onAnswer={(next) => onDraft(part.proposal.id, next)} />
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
  const starters = useQuery({
    queryKey: ['assistant-starters'],
    queryFn: getAssistantStarters,
    enabled: capabilities.data?.assistant === 'available' && (agreed || consent.data === true),
    retry: false,
    staleTime: 60_000,
    gcTime: 0,
  });
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  // Follow new content only while the owner is reading the end of the chat.
  const followEnd = useRef(true);
  const lastOffset = useRef(0);
  const [failure, setFailure] = useState<AssistantFailure | null>(null);
  const [sessions, setSessions] = useState<AssistantConversationSummary[]>([]);
  const [sessionsOpen, setSessionsOpen] = useState(false);
  const [trayOpen, setTrayOpen] = useState(false);
  const [showJump, setShowJump] = useState(false);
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

  let latestProposalId: string | null = null;
  for (const item of items) {
    if (item.kind !== 'assistant') continue;
    for (const entry of item.parts) if (entry.part.type === 'proposal') latestProposalId = entry.part.proposal.id;
  }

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
        const at = Date.parse(message.createdAt);
        nextItems.push({ kind: 'user', id: message.id, text: message.content, ...(Number.isFinite(at) ? { at } : {}) });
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
      const saved = await readSavedDocuments(scope.userId, scope.organisationId);
      if (cancelled) return;
      setSavedInvoices((current) => ({ ...saved, ...current }));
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

  const chatReady = capabilities.data?.assistant === 'available' && (agreed || consent.data === true);

  /** Keeps the Chats badge honest. A failed read leaves the last known list. */
  const refreshSessions = () => {
    void listAssistantConversations().then(setSessions).catch(() => undefined);
  };

  useEffect(() => {
    // Count once the chat is usable.
    if (chatReady) refreshSessions();
  }, [chatReady]);

  const closeScreen = () => {
    if (navigation.canGoBack()) navigation.goBack();
  };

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
    setTrayOpen(false);
    followEnd.current = true;
    setShowJump(false);
    setItems((current) => [
      ...current,
      { kind: 'user', id, text: message, at: Date.now() },
      { kind: 'assistant', id: liveId, conversationId: conversationId ?? '', parts: [], preview: '' },
    ]);
    setRunning(true);
    const controller = new AbortController();
    abortRef.current = controller;
    const previousId = latestProposalId;
    const seedDrafts = async (parts: AssistantPart[]) => {
      const seeded: Record<string, ProposalDraft> = {};
      for (const part of parts) {
        if (part.type === 'proposal') seeded[part.proposal.id] = await draftFor(part.proposal);
      }
      setDrafts((current) => {
        const next = { ...current };
        for (const [proposalId, draft] of Object.entries(seeded)) {
          if (next[proposalId]) continue;
          const after = proposalsRef.current[proposalId];
          const before = previousId && !savedInvoices[previousId] ? proposalsRef.current[previousId] : undefined;
          const edited = previousId ? current[previousId] : undefined;
          next[proposalId] = (before && edited && after && !draftHasEdits(after, draft) ? carryEdits(before, edited, after) : null) ?? draft;
        }
        return next;
      });
    };
    try {
      const reply = await askAssistant({
        ...(conversationId ? { conversationId } : {}),
        message,
        ...(latestProposalId && !savedInvoices[latestProposalId] ? pickedCustomer(proposalsRef.current[latestProposalId], draftsRef.current[latestProposalId]) : {}),
      }, controller.signal, idempotencyKey, (event) => {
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
      refreshSessions();
    } catch (error) {
      if (error instanceof AssistantTurnPending) {
        turnIdRef.current = error.turnId;
        if (scopeRef.current) void writeAssistantTurnId(scopeRef.current.userId, scopeRef.current.organisationId, error.turnId);
        setConversationId(error.conversationId);
        // The row already on screen carries on as the recovered reply, so it never shows twice.
        setItems((current) => current.map((item) => (item.id === liveId ? { ...item, id: error.turnId } : item)));
        void recoverTurn(scopeRef.current, error.turnId);
        return;
      }
      setItems((current) => current.filter((item) => item.id !== id && item.id !== liveId));
      setComposer(message);
      // A turn the server ended is over. Asking again must be a new request, or it would only repeat the old failure.
      if (error instanceof AuthApiError && error.code) askAttempt.current = null;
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

  /** A turn that will not finish keeps what it found and stops saying it is working. */
  const endRecovery = (turnId: string) => setItems((current) => current.flatMap((item) => {
    if (item.id !== turnId || item.kind !== 'assistant') return [item];
    return item.parts.length ? [{ ...item, preview: '', status: undefined }] : [];
  }));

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
      endRecovery(turnId);
      if (scope) void clearAssistantTurnId(scope.userId, scope.organisationId);
      setRunning(false);
      return;
    }
    if (turn.status === 'running' || turn.status === 'queued') {
      if (Date.now() - startedAt >= 40_000 || attempt >= 12) {
        endRecovery(turnId);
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
    endRecovery(turnId);
    askAttempt.current = null;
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
    askAttempt.current = null;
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
    refreshSessions();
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
    const target = conversationId;
    Alert.alert('Delete this chat?', 'The messages and any unsaved invoice proposals in it are removed. Saved invoices are kept.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          void deleteAssistantConversation(target).then(() => {
            clearChat();
            refreshSessions();
          }).catch((error: unknown) => {
            setFailure(readAssistantFailure(error));
          });
        },
      },
    ]);
  };

  const rememberSaved = (cardId: string, savedId: string) => {
    setSavedInvoices((current) => {
      const next = { ...current, [cardId]: savedId };
      const scope = scopeRef.current;
      if (scope) void writeSavedDocuments(scope.userId, scope.organisationId, next);
      return next;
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
      rememberSaved(proposal.id, saved.id);
    } catch (error) {
      if (!savingRef.current) return;
      setFailure(readAssistantFailure(error));
    } finally {
      savingRef.current = null;
      setSavingId(null);
    }
  };

  const pick = (turn: AssistantTurn, field: 'customerId' | 'itemId', option: PickOption) => {
    const proposal = turn.parts.find((entry) => entry.part.type === 'proposal')?.part;
    if (field === 'customerId' && proposal?.type === 'proposal') {
      setDrafts((current) => {
        const draft = current[proposal.proposal.id] ?? draftFromProposal(proposal.proposal);
        return { ...current, [proposal.proposal.id]: applyCustomerPick(draft, option.id, option.label) };
      });
      return;
    }
    // Same follow-up text as the web assistant, so the server reads it the same way.
    void submit(field === 'customerId' ? `Use customer ${option.said ?? option.label}` : `Use item ${option.said ?? option.label}`);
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
      <View style={[styles.screen, { backgroundColor: theme.colors.background }]}>
        <AssistantHeader onClose={closeScreen} />
        <View style={styles.center}>
          <ActivityIndicator color={theme.colors.accent} accessibilityLabel="Checking the assistant" />
        </View>
      </View>
    );
  }

  if (capabilities.data?.assistant !== 'available') {
    return (
      <View style={[styles.screen, { backgroundColor: theme.colors.background }]}>
        <AssistantHeader onClose={closeScreen} />
        <View style={styles.fallback}>
          <Text style={theme.type.headline}>The assistant is turned off.</Text>
          <Text style={theme.type.subhead}>Use the invoice form to continue.</Text>
          <PillButton label="Open the invoice form" onPress={() => openForm('/invoices/new')} />
        </View>
      </View>
    );
  }

  if (!agreed && consent.data !== true) {
    return (
      <View style={[styles.screen, { backgroundColor: theme.colors.background }]}>
        <AssistantHeader onClose={closeScreen} />
        <AiConsentSheet
          copy={ASSISTANT_CONSENT}
          onAgree={async () => {
            await recordAiConsent('assistant');
            setAgreed(true);
          }}
          onDecline={() => openForm('/invoices/new')}
        />
      </View>
    );
  }

  const latest = items.at(-1);
  const latestDraft = latestProposalId ? drafts[latestProposalId] : undefined;
  const guiding = Boolean(latestProposalId && !savedInvoices[latestProposalId] && latestDraft && nextGuidedQuestion(latestDraft));
  const elapsed = startedAt ? Math.max(0, Math.floor((now - startedAt) / 1_000)) : 0;
  const latestParts = latest?.kind === 'assistant'
    ? latest.parts.map((entry) => entry.part).filter((part) => !(part.type === 'proposal' && savedInvoices[part.proposal.id]))
    : [];
  const replyBarOpen = !running && !failure && composer.trim() === '' && latest?.kind === 'assistant';
  // Server replies continue the conversation from what the server last proposed. Once the owner
  // has edited that proposal on screen, the guided card carries on locally instead, so no edit is lost.
  const latestEdited = latestParts.some((part) => part.type === 'proposal' && Boolean(drafts[part.proposal.id]) && draftHasEdits(part.proposal, drafts[part.proposal.id]));
  let finished: CardKind | null = null;
  if (latest?.kind === 'assistant') {
    const cards = latest.parts.flatMap(({ part }): { id: string; kind: CardKind }[] => {
      if (part.type === 'proposal') return [{ id: part.proposal.id, kind: part.proposal.kind }];
      return part.type === 'card' && part.card.kind !== 'invoice' ? [{ id: part.id, kind: part.card.kind }] : [];
    });
    if (cards[0] && cards.every((card) => savedInvoices[card.id])) finished = cards[0].kind;
  }
  let serverReplies: AssistantSuggestedReply[] = [];
  if (replyBarOpen && finished) serverReplies = repliesAfter(finished);
  // The question card on screen already offers these answers.
  else if (replyBarOpen && !latestEdited && !guiding) serverReplies = suggestedRepliesOf(latestParts);

  /** Puts text in the composer with the cursor ready, for the owner to finish. */
  const prefill = (text: string) => {
    setTrayOpen(false);
    setComposer(text);
    setTimeout(() => inputRef.current?.focus(), 0);
  };

  const chooseReply = (reply: AssistantSuggestedReply) => {
    if (reply.mode === 'prefill') prefill(reply.message);
    else void submit(reply.message);
  };

  const workingOn = latest?.kind === 'assistant' && latest.status ? latest.status : 'Working on that';

  const jumpToEnd = () => {
    followEnd.current = true;
    setShowJump(false);
    scrollRef.current?.scrollToEnd({ animated: true });
  };

  let lastAt: number | undefined;
  const thread = items.map((item, index) => {
    let stamp: string | null = null;
    if (item.kind === 'user' && item.at !== undefined) {
      if (lastAt === undefined || item.at - lastAt >= TIME_GAP_MS || index === 0) stamp = timeLabel(item.at);
      lastAt = item.at;
    }
    return { item, stamp };
  });

  const starterChips = (label: string) => (
    <View accessibilityLabel={label} style={styles.starterGrid}>
      {(starters.data ?? STARTERS).map((starter) => (
        <AppPressable
          key={starter.label}
          accessibilityRole="button"
          accessibilityLabel={starter.label}
          accessibilityHint={starter.mode === 'prefill' ? 'Fills the message box for you to finish' : 'Sends this request'}
          onPress={() => chooseReply(starter)}
          style={({ pressed }) => [
            styles.starter,
            { backgroundColor: theme.colors.surface, borderColor: theme.colors.border, minHeight: theme.control.touchTarget, opacity: pressed ? 0.8 : 1 },
          ]}
        >
          <Feather name={starterIcon(starter.message)} size={15} color={theme.colors.accentText} />
          <Text style={[theme.type.callout, styles.starterText]}>{starter.label}</Text>
        </AppPressable>
      ))}
    </View>
  );

  return (
    <KeyboardAvoidingView
      style={[styles.screen, { backgroundColor: theme.colors.background }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      accessibilityLabel="Assistant conversation"
    >
      <AssistantHeader
        onClose={closeScreen}
        chats={{
          count: sessions.length,
          open: sessionsOpen,
          onToggle: openSessions,
          onNew: clearChat,
          onDelete: removeChat,
          canDelete: Boolean(conversationId) && !running,
        }}
      />
      <View style={styles.threadWrap}>
        <ScrollView
          ref={scrollRef}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.thread}
          scrollEventThrottle={100}
          onScroll={({ nativeEvent }) => {
            const { contentOffset, contentSize, layoutMeasurement } = nativeEvent;
            const fromEnd = contentSize.height - (contentOffset.y + layoutMeasurement.height);
            // Only scrolling up stops the follow, not the animated scroll down to a new reply.
            if (fromEnd < 120) followEnd.current = true;
            else if (contentOffset.y < lastOffset.current) followEnd.current = false;
            lastOffset.current = contentOffset.y;
            setShowJump(fromEnd > 240);
          }}
          onContentSizeChange={() => {
            if (followEnd.current) scrollRef.current?.scrollToEnd({ animated: false });
          }}
        >
          {items.length === 0 && !running ? (
            <View style={styles.empty}>
              <View style={[styles.emptyMark, { backgroundColor: theme.colors.accentFill }]}>
                <Feather name="zap" size={22} color={theme.colors.accentText} />
              </View>
              <Text style={[theme.type.title, styles.emptyTitle]}>What can I get done for you?</Text>
              <Text style={[theme.type.subhead, styles.emptyBody]}>Tap one to start and I’ll ask for the rest. Or just say it: “Invoice Mike Ross for 2 hours labour at $95 plus GST, due Friday”.</Text>
              {starterChips('Suggested prompts')}
            </View>
          ) : null}
          {thread.map(({ item, stamp }) => (
            <React.Fragment key={item.id}>
              {stamp ? <Text style={[theme.type.caption, styles.stamp]}>{stamp}</Text> : null}
              {item.kind === 'user' ? (
                <View style={styles.userRow}>
                  <View style={[styles.user, { backgroundColor: theme.colors.accent }]}>
                    <Text style={[theme.type.body, styles.userText, { color: theme.colors.accentForeground }]}>{item.text}</Text>
                  </View>
                </View>
              ) : (
                <View style={styles.reply}>
                  {item.preview ? (
                    <View style={[styles.bubble, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }]}>
                      <RichText text={item.preview} />
                    </View>
                  ) : null}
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
                      onPrefill={prefill}
                      onDone={rememberSaved}
                      onDraft={(proposalId, next) => setDrafts((current) => ({ ...current, [proposalId]: next }))}
                      onSave={(proposal) => { void save(item.conversationId, proposal); }}
                    />
                  ))}
                </View>
              )}
            </React.Fragment>
          ))}
          {running ? (
            <View
              accessibilityRole="progressbar"
              accessibilityLabel="Assistant is working"
              style={[styles.progress, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }]}
            >
              <ActivityIndicator color={theme.colors.accent} />
              <Text style={[theme.type.subhead, styles.progressText]}>{workingOn}{elapsed > 0 ? ` · ${elapsed}s` : ''}</Text>
              <PillButton label="Cancel" variant="secondary" onPress={cancel} />
            </View>
          ) : null}
          {notice ? <Text style={[theme.type.footnote, styles.notice]}>{notice}</Text> : null}
          {failure ? (
            <View accessibilityRole="alert" style={[styles.error, { backgroundColor: theme.colors.dangerFill }]}>
              <Text style={[theme.type.body, { color: theme.colors.danger }]}>{failure.message}</Text>
              <View style={styles.errorActions}>
                {composer.trim() ? <PillButton label="Try again" onPress={() => { void submit(composer); }} /> : null}
                <PillButton label="Open the invoice form" variant="secondary" onPress={() => openForm('/invoices/new')} />
              </View>
            </View>
          ) : null}
        </ScrollView>
        {sessionsOpen ? (
          <View
            accessibilityLabel="Assistant chats"
            style={[styles.drawer, elevatedShadow, { backgroundColor: theme.colors.surfaceRaised, borderColor: theme.colors.border }]}
          >
            <Text style={[theme.type.section, styles.drawerTitle]}>Recent chats</Text>
            {sessions.length === 0 ? (
              <View style={styles.drawerEmpty}>
                <Feather name="message-circle" size={20} color={theme.colors.textTertiary} />
                <Text style={theme.type.subhead}>No saved chats yet.</Text>
              </View>
            ) : (
              <ScrollView style={styles.drawerList} keyboardShouldPersistTaps="handled">
                {sessions.map((session, index) => {
                  const active = session.id === conversationId;
                  return (
                    <AppPressable
                      key={session.id}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      onPress={() => chooseSession(session.id)}
                      style={({ pressed }) => [
                        styles.drawerRow,
                        {
                          backgroundColor: active ? theme.colors.accentFill : pressed ? theme.colors.fill : 'transparent',
                          borderTopColor: theme.colors.separator,
                          borderTopWidth: index === 0 ? 0 : StyleSheet.hairlineWidth,
                        },
                      ]}
                    >
                      <Feather name="message-square" size={15} color={active ? theme.colors.accentText : theme.colors.textSecondary} />
                      <Text numberOfLines={1} style={[theme.type.body, styles.drawerLabel, active ? { color: theme.colors.accentText, fontWeight: '600' } : null]}>
                        {assistantSessionLabel(session)}
                      </Text>
                    </AppPressable>
                  );
                })}
              </ScrollView>
            )}
          </View>
        ) : null}
        {showJump ? (
          <AppPressable
            accessibilityRole="button"
            accessibilityLabel="Scroll to latest"
            onPress={jumpToEnd}
            style={[styles.jump, groupedShadow, { backgroundColor: theme.colors.surfaceRaised, borderColor: theme.colors.border }]}
          >
            <Feather name="chevron-down" size={20} color={theme.colors.text} />
          </AppPressable>
        ) : null}
      </View>
      <View style={[styles.composer, { paddingBottom: Math.max(insets.bottom, 10) }]}>
        {trayOpen ? starterChips('Quick prompts') : null}
        {serverReplies.length > 0 && !trayOpen ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.suggestRow}>
            <View accessibilityLabel="Suggested replies" style={styles.suggestRow}>
              {serverReplies.map((reply, index) => {
                const filling = reply.mode === 'prefill';
                return (
                  <AppPressable
                    key={`${index}:${reply.label}`}
                    accessibilityRole="button"
                    accessibilityLabel={reply.label}
                    accessibilityHint={filling ? 'Fills the message box for you to finish' : 'Sends this reply'}
                    onPress={() => chooseReply(reply)}
                    style={({ pressed }) => [
                      styles.replyChip,
                      {
                        minHeight: theme.control.touchTarget,
                        backgroundColor: filling ? theme.colors.surface : theme.colors.accentFill,
                        borderColor: filling ? theme.colors.border : 'transparent',
                        opacity: pressed ? 0.75 : 1,
                      },
                    ]}
                  >
                    {filling ? <Feather name="edit-2" size={14} color={theme.colors.textSecondary} /> : null}
                    <Text style={[theme.type.callout, { color: filling ? theme.colors.text : theme.colors.accentText, fontWeight: '600' }]}>{reply.label}</Text>
                  </AppPressable>
                );
              })}
            </View>
          </ScrollView>
        ) : null}
        <View style={[styles.pill, groupedShadow, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }]}>
          <AppPressable
            accessibilityRole="button"
            accessibilityLabel="Quick prompts"
            accessibilityState={{ expanded: trayOpen }}
            onPress={() => setTrayOpen((open) => !open)}
            hitSlop={4}
            style={[styles.plus, { backgroundColor: trayOpen ? theme.colors.accentFill : theme.colors.fill }]}
          >
            <Feather name={trayOpen ? 'x' : 'plus'} size={18} color={trayOpen ? theme.colors.accentText : theme.colors.text} />
          </AppPressable>
          <TextInput
            ref={inputRef}
            accessibilityLabel="Message"
            value={composer}
            onChangeText={setComposer}
            editable={!running}
            placeholder={items.length ? 'Reply, or ask for something else' : 'Ask, or describe the job'}
            placeholderTextColor={theme.colors.textTertiary}
            style={[styles.input, theme.type.body, { color: theme.colors.text }]}
            multiline
          />
          <AppPressable
            accessibilityRole="button"
            accessibilityLabel="Ask"
            disabled={running || composer.trim().length === 0}
            onPress={() => { void submit(composer); }}
            style={[
              styles.send,
              { backgroundColor: running || composer.trim().length === 0 ? theme.colors.fill : theme.colors.accent },
            ]}
          >
            <Feather
              name="arrow-up"
              size={19}
              color={running || composer.trim().length === 0 ? theme.colors.textTertiary : theme.colors.accentForeground}
            />
          </AppPressable>
        </View>
        <Text style={[theme.type.caption, styles.retention]}>Assistant messages and proposals older than 90 days are deleted, including archived chats. Saved invoices are kept.</Text>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  fallback: { flex: 1, justifyContent: 'center', gap: 12, padding: 20 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingBottom: 8, gap: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  headerSide: { minWidth: 112, flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 6 },
  headerCenter: { flex: 1, minWidth: 0, alignItems: 'center' },
  headerRight: { justifyContent: 'flex-end' },
  iconButton: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth },
  chatsPill: { height: 36, minWidth: 36, borderRadius: 18, paddingHorizontal: 9, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, borderWidth: StyleSheet.hairlineWidth },
  badge: { minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 5, alignItems: 'center', justifyContent: 'center' },
  titlePill: { maxWidth: '100%', flexDirection: 'row', alignItems: 'center', gap: 7, height: 34, borderRadius: 17, paddingHorizontal: 13, borderWidth: StyleSheet.hairlineWidth },
  titleDot: { width: 7, height: 7, borderRadius: 4 },
  titleText: { fontSize: 15, flexShrink: 1 },
  drawer: { position: 'absolute', zIndex: 10, top: 8, left: 12, right: 12, borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, paddingVertical: 8, maxHeight: 360 },
  drawerTitle: { paddingHorizontal: 16, paddingVertical: 6 },
  drawerList: { flexGrow: 0 },
  drawerRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, paddingHorizontal: 16, marginHorizontal: 6, borderRadius: 12 },
  drawerLabel: { flex: 1 },
  drawerEmpty: { alignItems: 'center', gap: 8, paddingVertical: 20 },
  threadWrap: { flex: 1 },
  thread: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 24, gap: 12 },
  reply: { gap: 8, alignItems: 'stretch', maxWidth: '100%' },
  bubble: { alignSelf: 'flex-start', maxWidth: '92%', borderRadius: 20, borderBottomLeftRadius: 6, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 14, paddingVertical: 10 },
  // Multi-line / bulleted replies: give the bubble a definite width so bullet
  // rows (flex: 1, no intrinsic width) wrap at the bubble edge and the bubble
  // grows to contain every line instead of shrinking to the title's width.
  bubbleBlock: { width: '92%' },
  userRow: { alignItems: 'flex-end' },
  user: { maxWidth: '82%', borderRadius: 20, borderBottomRightRadius: 6, paddingHorizontal: 14, paddingVertical: 10 },
  userText: { lineHeight: 23 },
  stamp: { alignSelf: 'center', marginTop: 4, letterSpacing: 0.2 },
  empty: { gap: 12, paddingTop: 28, alignItems: 'center' },
  emptyMark: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  emptyTitle: { textAlign: 'center', fontSize: 24 },
  emptyBody: { textAlign: 'center', paddingHorizontal: 8 },
  starterGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'center' },
  starter: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 14, maxWidth: '100%' },
  starterText: { fontSize: 15, flexShrink: 1 },
  pickCard: { alignSelf: 'stretch', borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, paddingTop: 14, paddingBottom: 6, paddingHorizontal: 6, gap: 6 },
  pickHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 10 },
  pickDismiss: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  picks: { marginTop: 2 },
  pickPrompt: { flex: 1 },
  pickRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 10, paddingVertical: 10, borderRadius: 12 },
  pickBadge: { width: 30, height: 30, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center' },
  pickBadgeText: { fontSize: 13, fontWeight: '700' },
  pickText: { flex: 1, minWidth: 0, gap: 2 },
  pickHint: { paddingHorizontal: 6, marginTop: -2 },
  replyChip: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 16, justifyContent: 'center' },
  linkChip: { alignSelf: 'flex-start', maxWidth: '92%', flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingHorizontal: 14, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  linkLabel: { flexShrink: 1, fontSize: 15 },
  progress: { alignSelf: 'flex-start', flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10, borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 14, paddingVertical: 8 },
  progressText: { flexShrink: 1 },
  notice: { alignSelf: 'center', textAlign: 'center' },
  error: { borderRadius: 16, padding: 12, gap: 8 },
  errorActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  jump: { position: 'absolute', right: 16, bottom: 12, width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth },
  composer: { gap: 8, paddingHorizontal: 12, paddingTop: 6 },
  suggestRow: { flexDirection: 'row', gap: 8 },
  pill: { flexDirection: 'row', alignItems: 'flex-end', gap: 6, borderRadius: 26, borderWidth: StyleSheet.hairlineWidth, padding: 6 },
  plus: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  input: { flex: 1, minHeight: 36, maxHeight: 140, paddingHorizontal: 6, paddingTop: 7, paddingBottom: 7 },
  send: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  retention: { textAlign: 'center', fontWeight: '400', paddingHorizontal: 12 },
});
