import { assistantPartSchema, assistantProposalSchema, type AssistantPart, type AssistantProposal, type AssistantTurnStatus } from '@ledgercraft/contracts';
import { and, asc, count, eq, gte, inArray, lt, or, sql } from 'drizzle-orm';
import type { AssistantHistoryRow } from './assistant.history';
import type { Database } from '../../db/client';
import { assistantEvents } from '../../db/schema/assistant-events';
import { assistantProposals } from '../../db/schema/assistant-proposals';
import { assistantTurns } from '../../db/schema/assistant-turns';
import { conversationMessages, conversations } from '../../db/schema/conversations';
import { decimal } from '../invoices/money';
import { insertConversation, insertMessage } from '../conversations/conversations.repository';
import { proposalSignatureMatches, signProposal } from './assistant.proposal';
import { assistantTurnStaleAfterMs } from './assistant.config';

export type AssistantOutcome = 'reply' | 'proposal' | 'refused' | 'limit' | 'timeout' | 'invalid_output' | 'saved' | 'incomplete';

export function publicToolNames(names: string[]): string {
  const clean = names.slice(0, 8).map((name) => name.replace(/[^a-z0-9_]/gi, '').slice(0, 64)).filter(Boolean);
  return JSON.stringify(clean);
}

export async function purgeAssistantRetention(tx: Database, organisationId: string, now: Date, retentionDays: number) {
  const cutoff = new Date(now.getTime() - retentionDays * 86_400_000);
  await tx.delete(assistantEvents).where(and(
    eq(assistantEvents.organisationId, organisationId),
    lt(assistantEvents.createdAt, cutoff),
  ));
  await tx.delete(assistantProposals).where(and(
    eq(assistantProposals.organisationId, organisationId),
    lt(assistantProposals.createdAt, cutoff),
  ));
  const rows = await tx.select({ id: conversations.id, context: conversations.context })
    .from(conversations)
    .where(eq(conversations.organisationId, organisationId));
  const assistantIds = rows
    .filter((row) => (row.context as { kind?: string } | null)?.kind === 'assistant')
    .map((row) => row.id);
  if (!assistantIds.length) return;
  await tx.delete(conversationMessages).where(and(
    eq(conversationMessages.organisationId, organisationId),
    inArray(conversationMessages.conversationId, assistantIds),
    lt(conversationMessages.createdAt, cutoff),
  ));
}

export async function deleteProposalsForConversation(tx: Database, organisationId: string, conversationId: string) {
  await tx.delete(assistantProposals).where(and(
    eq(assistantProposals.organisationId, organisationId),
    eq(assistantProposals.conversationId, conversationId),
  ));
}

export async function usageSince(tx: Database, organisationId: string, now: Date) {
  const dayStart = new Date(now.getTime() - 86_400_000);
  const minuteStart = new Date(now.getTime() - 60_000);
  const rows = await tx.select({
    createdAt: assistantEvents.createdAt,
    costUsd: assistantEvents.costUsd,
  }).from(assistantEvents).where(and(
    eq(assistantEvents.organisationId, organisationId),
    eq(assistantEvents.action, 'turn'),
    gte(assistantEvents.createdAt, dayStart),
  ));
  let day = 0;
  let minute = 0;
  let cost = decimal(0);
  for (const row of rows) {
    day += 1;
    cost = cost.add(row.costUsd);
    if (row.createdAt >= minuteStart) minute += 1;
  }
  return { day, minute, cost };
}

export async function insertAssistantEvent(tx: Database, input: {
  organisationId: string;
  userId: string;
  requestId: string;
  action: 'turn' | 'save_draft';
  outcome: AssistantOutcome;
  toolNames?: string[];
  confirmed?: boolean;
  draftId?: string | null;
  inputTokens?: number;
  outputTokens?: number;
  costUsd?: string;
}) {
  const [row] = await tx.insert(assistantEvents).values({
    organisationId: input.organisationId,
    actorUserId: input.userId,
    requestId: input.requestId.slice(0, 80),
    action: input.action,
    outcome: input.outcome,
    toolNames: publicToolNames(input.toolNames ?? []),
    confirmed: input.confirmed ?? false,
    draftId: input.draftId ?? null,
    inputTokens: input.inputTokens ?? 0,
    outputTokens: input.outputTokens ?? 0,
    costUsd: input.costUsd ?? '0.000000',
  }).returning({ id: assistantEvents.id });
  return row.id;
}

export async function updateAssistantEvent(tx: Database, organisationId: string, id: string, patch: {
  outcome: AssistantOutcome;
  toolNames: string[];
  inputTokens: number;
  outputTokens: number;
  costUsd: string;
}) {
  await tx.update(assistantEvents).set({
    outcome: patch.outcome,
    toolNames: publicToolNames(patch.toolNames),
    inputTokens: patch.inputTokens,
    outputTokens: patch.outputTokens,
    costUsd: patch.costUsd,
  }).where(and(eq(assistantEvents.id, id), eq(assistantEvents.organisationId, organisationId)));
}

const PLACEHOLDER_TITLES = new Set(['', 'assistant', 'new thread']);

type AssistantContext = Record<string, unknown> & {
  kind?: string;
  titleRequestId?: string;
  titleSetByUser?: boolean;
};

function readAssistantContext(value: unknown): AssistantContext {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return value as AssistantContext;
}

export function isPlaceholderAssistantTitle(title: string | null | undefined): boolean {
  return PLACEHOLDER_TITLES.has((title ?? '').trim().toLowerCase());
}

export async function claimInitialAssistantTitle(
  tx: Database,
  ctx: { organisationId: string },
  conversationId: string,
  requestId: string,
): Promise<boolean> {
  const [row] = await tx.select({
    title: conversations.title,
    context: conversations.context,
  }).from(conversations).where(and(
    eq(conversations.id, conversationId),
    eq(conversations.organisationId, ctx.organisationId),
  ));
  if (!row) return false;
  const context = readAssistantContext(row.context);
  if (context.titleSetByUser === true || !isPlaceholderAssistantTitle(row.title)) return false;
  if (typeof context.titleRequestId === 'string' && context.titleRequestId.length > 0) return false;
  const [userMessages] = await tx.select({ value: count() }).from(conversationMessages).where(and(
    eq(conversationMessages.organisationId, ctx.organisationId),
    eq(conversationMessages.conversationId, conversationId),
    eq(conversationMessages.role, 'user'),
  ));
  if (Number(userMessages?.value ?? 0) !== 1) return false;
  await tx.update(conversations).set({
    context: { ...context, kind: 'assistant', titleRequestId: requestId.slice(0, 80) },
    updatedAt: new Date(),
  }).where(and(
    eq(conversations.id, conversationId),
    eq(conversations.organisationId, ctx.organisationId),
  ));
  return true;
}

export async function commitInitialAssistantTitle(
  tx: Database,
  organisationId: string,
  conversationId: string,
  requestId: string,
  title: string,
): Promise<void> {
  const [row] = await tx.select({
    title: conversations.title,
    context: conversations.context,
  }).from(conversations).where(and(
    eq(conversations.id, conversationId),
    eq(conversations.organisationId, organisationId),
  ));
  if (!row) return;
  const context = readAssistantContext(row.context);
  if (context.titleRequestId !== requestId.slice(0, 80)) return;
  if (context.titleSetByUser === true || !isPlaceholderAssistantTitle(row.title)) return;
  const next = title.trim().slice(0, 80);
  if (!next || isPlaceholderAssistantTitle(next)) return;
  await tx.update(conversations).set({ title: next, updatedAt: new Date() }).where(and(
    eq(conversations.id, conversationId),
    eq(conversations.organisationId, organisationId),
  ));
}

export async function ensureAssistantConversation(tx: Database, ctx: { organisationId: string; userId: string }, conversationId?: string) {
  if (!conversationId) {
    const created = await insertConversation(tx, ctx, { title: 'Assistant', context: { kind: 'assistant' } });
    return created.id;
  }
  const [row] = await tx.select().from(conversations).where(and(
    eq(conversations.id, conversationId),
    eq(conversations.organisationId, ctx.organisationId),
    eq(conversations.userId, ctx.userId),
  ));
  if (!row || (row.context as { kind?: string } | null)?.kind !== 'assistant') {
    return undefined;
  }
  return row.id;
}

export async function listAssistantHistory(
  tx: Database,
  ctx: { organisationId: string; userId: string },
  conversationId: string,
): Promise<AssistantHistoryRow[]> {
  const [owned] = await tx.select({ id: conversations.id }).from(conversations).where(and(
    eq(conversations.id, conversationId),
    eq(conversations.organisationId, ctx.organisationId),
    eq(conversations.userId, ctx.userId),
  ));
  if (!owned) return [];
  return tx.select({
    id: conversationMessages.id,
    role: conversationMessages.role,
    content: conversationMessages.content,
    metadata: conversationMessages.metadata,
  }).from(conversationMessages).where(and(
    eq(conversationMessages.organisationId, ctx.organisationId),
    eq(conversationMessages.conversationId, conversationId),
  )).orderBy(asc(conversationMessages.createdAt), sql`rowid`);
}

export async function insertAssistantPrompt(
  tx: Database,
  ctx: { organisationId: string; userId: string },
  conversationId: string,
  prompt: string,
) {
  const [row] = await tx.insert(conversationMessages).values({
    organisationId: ctx.organisationId,
    conversationId,
    role: 'user',
    content: prompt,
  }).returning({ id: conversationMessages.id });
  await tx.update(conversations).set({ updatedAt: new Date() }).where(and(
    eq(conversations.id, conversationId),
    eq(conversations.organisationId, ctx.organisationId),
  ));
  return row.id;
}

export async function storeAssistantTurn(tx: Database, ctx: { organisationId: string; userId: string }, input: {
  conversationId: string;
  parts: AssistantPart[];
  proposal?: AssistantProposal;
}) {
  const reply = input.parts.filter((part) => part.type === 'text').map((part) => part.text).join(' ').slice(0, 1_000) || 'Assistant reply';
  await insertMessage(tx, ctx, input.conversationId, {
    role: 'assistant',
    content: reply,
    metadata: { kind: 'assistant_reply', parts: input.parts },
  });
  if (!input.proposal) return;
  await tx.insert(assistantProposals).values({
    id: input.proposal.id,
    organisationId: ctx.organisationId,
    conversationId: input.conversationId,
    payload: JSON.stringify(input.proposal),
    signature: signProposal(ctx.organisationId, input.proposal),
  });
}

export async function findProposal(tx: Database, organisationId: string, proposalId: string, conversationId: string) {
  const [row] = await tx.select().from(assistantProposals).where(and(
    eq(assistantProposals.id, proposalId),
    eq(assistantProposals.organisationId, organisationId),
    eq(assistantProposals.conversationId, conversationId),
  ));
  if (!row) return undefined;
  if (row.savedInvoiceId) return { proposal: undefined, savedInvoiceId: row.savedInvoiceId };
  if (!row.payload) return undefined;
  let body: unknown;
  try { body = JSON.parse(row.payload); } catch { return undefined; }
  const parsed = assistantProposalSchema.safeParse(body);
  if (!parsed.success || !proposalSignatureMatches(organisationId, parsed.data, row.signature)) return undefined;
  return { proposal: parsed.data, savedInvoiceId: null as string | null };
}

function readTurnParts(value: string): AssistantPart[] {
  try {
    const parsed = assistantPartSchema.array().max(30).safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

function turnStatusOf(row: {
  id: string;
  conversationId: string;
  status: string;
  partsJson: string;
  errorCode: string | null;
  errorMessage: string | null;
}): AssistantTurnStatus {
  const status = row.status === 'queued' || row.status === 'running' || row.status === 'completed' || row.status === 'failed' || row.status === 'cancelled'
    ? row.status
    : 'failed';
  return {
    id: row.id,
    conversationId: row.conversationId,
    status,
    parts: readTurnParts(row.partsJson),
    error: row.errorCode && row.errorMessage ? { code: row.errorCode.slice(0, 80), message: row.errorMessage.slice(0, 500) } : null,
  };
}

const STALE_TURN_MESSAGE = 'The assistant took too long. Nothing was saved. Use Invoices to continue.';

async function presentAssistantTurn(tx: Database, row: {
  id: string;
  organisationId: string;
  userId: string;
  conversationId: string;
  requestId: string;
  status: string;
  partsJson: string;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: Date;
}, now: Date): Promise<AssistantTurnStatus> {
  const stale = (row.status === 'running' || row.status === 'queued')
    && now.getTime() - row.createdAt.getTime() > assistantTurnStaleAfterMs();
  if (!stale) return turnStatusOf(row);
  await finishAssistantTurn(tx, row.organisationId, row.userId, row.id, {
    status: 'failed',
    errorCode: 'ASSISTANT_TIMEOUT',
    errorMessage: STALE_TURN_MESSAGE,
  });
  await tx.update(assistantEvents).set({ outcome: 'timeout' }).where(and(
    eq(assistantEvents.organisationId, row.organisationId),
    eq(assistantEvents.requestId, row.requestId),
    eq(assistantEvents.action, 'turn'),
    eq(assistantEvents.outcome, 'reply'),
  ));
  const [fresh] = await tx.select().from(assistantTurns).where(and(
    eq(assistantTurns.id, row.id),
    eq(assistantTurns.organisationId, row.organisationId),
    eq(assistantTurns.userId, row.userId),
  ));
  return fresh ? turnStatusOf(fresh) : turnStatusOf({
    ...row,
    status: 'failed',
    errorCode: 'ASSISTANT_TIMEOUT',
    errorMessage: STALE_TURN_MESSAGE,
  });
}

export async function insertAssistantTurn(tx: Database, input: {
  organisationId: string;
  userId: string;
  conversationId: string;
  requestId: string;
  idempotencyKey?: string | null;
}): Promise<string> {
  const id = crypto.randomUUID();
  await tx.insert(assistantTurns).values({
    id,
    organisationId: input.organisationId,
    userId: input.userId,
    conversationId: input.conversationId,
    requestId: input.requestId.slice(0, 80),
    idempotencyKey: input.idempotencyKey ? input.idempotencyKey.slice(0, 255) : null,
    status: 'running',
    partsJson: '[]',
  });
  return id;
}

export async function findAssistantTurnByIdempotency(tx: Database, organisationId: string, userId: string, key: string): Promise<AssistantTurnStatus | undefined> {
  const [row] = await tx.select().from(assistantTurns).where(and(
    eq(assistantTurns.organisationId, organisationId),
    eq(assistantTurns.userId, userId),
    eq(assistantTurns.idempotencyKey, key),
  ));
  return row ? presentAssistantTurn(tx, row, new Date()) : undefined;
}

export async function getAssistantTurnForActor(tx: Database, organisationId: string, userId: string, turnId: string): Promise<AssistantTurnStatus | undefined> {
  const [row] = await tx.select().from(assistantTurns).where(and(
    eq(assistantTurns.id, turnId),
    eq(assistantTurns.organisationId, organisationId),
    eq(assistantTurns.userId, userId),
  ));
  return row ? presentAssistantTurn(tx, row, new Date()) : undefined;
}

export async function saveAssistantTurnProgress(tx: Database, organisationId: string, userId: string, turnId: string, parts: AssistantPart[]): Promise<void> {
  await tx.update(assistantTurns).set({
    partsJson: JSON.stringify(parts.slice(0, 30)),
    updatedAt: new Date(),
  }).where(and(
    eq(assistantTurns.id, turnId),
    eq(assistantTurns.organisationId, organisationId),
    eq(assistantTurns.userId, userId),
    eq(assistantTurns.status, 'running'),
  ));
}

export async function finishAssistantTurn(tx: Database, organisationId: string, userId: string, turnId: string, patch: {
  status: 'completed' | 'failed' | 'cancelled';
  parts?: AssistantPart[];
  errorCode?: string | null;
  errorMessage?: string | null;
}): Promise<boolean> {
  const updated = await tx.update(assistantTurns).set({
    status: patch.status,
    ...(patch.parts ? { partsJson: JSON.stringify(patch.parts.slice(0, 30)) } : {}),
    errorCode: patch.errorCode ?? null,
    errorMessage: patch.errorMessage ? patch.errorMessage.slice(0, 500) : null,
    updatedAt: new Date(),
    finishedAt: new Date(),
  }).where(and(
    eq(assistantTurns.id, turnId),
    eq(assistantTurns.organisationId, organisationId),
    eq(assistantTurns.userId, userId),
    or(eq(assistantTurns.status, 'running'), eq(assistantTurns.status, 'queued')),
  )).returning({ id: assistantTurns.id });
  return updated.length > 0;
}

export async function markProposalSaved(tx: Database, organisationId: string, proposalId: string, invoiceId: string) {
  await tx.update(assistantProposals).set({ savedInvoiceId: invoiceId, payload: '' }).where(and(
    eq(assistantProposals.id, proposalId),
    eq(assistantProposals.organisationId, organisationId),
  ));
}
