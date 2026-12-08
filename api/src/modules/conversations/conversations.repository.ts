import {
  conversationSchema,
  type AddConversationMessageRequest,
  type AssistantConversationSummary,
  type ConversationDto,
  type CreateConversationRequest,
  type UpdateConversationRequest,
} from '@ledgercraft/contracts';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { Database } from '../../db/client';
import { conversationMessages, conversations } from '../../db/schema/conversations';

function toDto(
  row: typeof conversations.$inferSelect,
  messages: Array<typeof conversationMessages.$inferSelect>,
): ConversationDto {
  return conversationSchema.parse({
    id: row.id,
    title: row.title ?? null,
    status: row.status,
    context: row.context ?? null,
    messages: messages.map((message) => ({
      id: message.id,
      role: message.role,
      content: message.content,
      metadata: message.metadata ?? null,
      createdAt: message.createdAt.toISOString(),
    })),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

function isAssistantContext(context: unknown): boolean {
  return !!context && typeof context === 'object' && (context as { kind?: string }).kind === 'assistant';
}

function visibleToUser(row: { userId: string; context: unknown }, userId: string): boolean {
  return !isAssistantContext(row.context) || row.userId === userId;
}

export async function listConversations(tx: Database, organisationId: string, userId: string): Promise<ConversationDto[]> {
  const rows = await tx
    .select()
    .from(conversations)
    .where(eq(conversations.organisationId, organisationId))
    .orderBy(desc(conversations.updatedAt));
  const visible = rows.filter((row) => visibleToUser(row, userId));
  if (!visible.length) return [];
  const messages = await tx
    .select()
    .from(conversationMessages)
    .where(and(
      eq(conversationMessages.organisationId, organisationId),
      inArray(conversationMessages.conversationId, visible.map((row) => row.id)),
    ))
    .orderBy(conversationMessages.createdAt);
  const byConversation = new Map<string, Array<typeof conversationMessages.$inferSelect>>();
  for (const message of messages) {
    const group = byConversation.get(message.conversationId) ?? [];
    group.push(message);
    byConversation.set(message.conversationId, group);
  }
  return visible.map((row) => toDto(row, byConversation.get(row.id) ?? []));
}

const SNIPPET_LENGTH = 120;

export async function listAssistantConversationSummaries(
  tx: Database,
  organisationId: string,
  userId: string,
): Promise<AssistantConversationSummary[]> {
  const rows = await tx
    .select()
    .from(conversations)
    .where(and(
      eq(conversations.organisationId, organisationId),
      eq(conversations.userId, userId),
      eq(conversations.status, 'active'),
    ))
    .orderBy(desc(conversations.updatedAt));
  const assistantRows = rows.filter((row) => isAssistantContext(row.context)).slice(0, 50);
  if (!assistantRows.length) return [];
  const snippets = await tx.execute<{ conversationId: string; content: string }>(sql`
    select conversation_id as "conversationId", content
    from conversation_messages
    where rowid in (
      select max(rowid) from conversation_messages
      where organisation_id = ${organisationId}
        and conversation_id in (${sql.join(assistantRows.map((row) => sql`${row.id}`), sql`, `)})
      group by conversation_id
    )
  `);
  const byId = new Map(snippets.map((row) => [row.conversationId, row.content]));
  return assistantRows.map((row) => ({
    id: row.id,
    title: row.title ?? null,
    updatedAt: row.updatedAt.toISOString(),
    snippet: (byId.get(row.id) ?? '').replace(/\s+/g, ' ').trim().slice(0, SNIPPET_LENGTH),
  }));
}

export async function getConversation(
  tx: Database,
  organisationId: string,
  id: string,
  userId: string,
): Promise<ConversationDto | undefined> {
  const [row] = await tx
    .select()
    .from(conversations)
    .where(and(eq(conversations.id, id), eq(conversations.organisationId, organisationId)));
  if (!row || !visibleToUser(row, userId)) return undefined;
  const messages = await tx
    .select()
    .from(conversationMessages)
    .where(and(eq(conversationMessages.conversationId, row.id), eq(conversationMessages.organisationId, organisationId)))
    .orderBy(conversationMessages.createdAt);
  return toDto(row, messages);
}

export async function insertConversation(
  tx: Database,
  ctx: { organisationId: string; userId: string },
  input: CreateConversationRequest,
): Promise<ConversationDto> {
  const [row] = await tx
    .insert(conversations)
    .values({
      organisationId: ctx.organisationId,
      userId: ctx.userId,
      title: input.title ?? null,
      context: (input.context as Record<string, unknown> | undefined) ?? null,
      status: 'active',
    })
    .returning();
  return toDto(row, []);
}

export async function insertMessage(
  tx: Database,
  ctx: { organisationId: string; userId: string },
  conversationId: string,
  input: AddConversationMessageRequest,
): Promise<ConversationDto | undefined> {
  await tx.insert(conversationMessages).values({
    organisationId: ctx.organisationId,
    conversationId,
    role: input.role,
    content: input.content,
    metadata: (input.metadata as Record<string, unknown> | undefined) ?? null,
  });
  await tx
    .update(conversations)
    .set({ updatedAt: new Date() })
    .where(and(eq(conversations.id, conversationId), eq(conversations.organisationId, ctx.organisationId)));
  return getConversation(tx, ctx.organisationId, conversationId, ctx.userId);
}

export async function updateConversation(
  tx: Database,
  organisationId: string,
  id: string,
  userId: string,
  input: UpdateConversationRequest,
): Promise<ConversationDto | undefined> {
  const existing = await getConversation(tx, organisationId, id, userId);
  if (!existing) return undefined;
  const values: Partial<typeof conversations.$inferInsert> = { updatedAt: new Date() };
  if (input.title !== undefined) values.title = input.title;
  if (input.status !== undefined) values.status = input.status;
  if (input.context !== undefined) {
    values.context = (input.context as Record<string, unknown> | null) ?? null;
  }
  if (input.title !== undefined && isAssistantContext(existing.context)) {
    const base = values.context !== undefined ? values.context : existing.context;
    if (base && typeof base === 'object' && !Array.isArray(base)) {
      values.context = { ...(base as Record<string, unknown>), titleSetByUser: true };
    }
  }
  await tx
    .update(conversations)
    .set(values)
    .where(and(eq(conversations.id, id), eq(conversations.organisationId, organisationId)));
  return getConversation(tx, organisationId, id, userId);
}

export async function deleteConversation(tx: Database, organisationId: string, id: string, userId: string): Promise<boolean> {
  const existing = await getConversation(tx, organisationId, id, userId);
  if (!existing) return false;
  const deleted = await tx
    .delete(conversations)
    .where(and(eq(conversations.id, id), eq(conversations.organisationId, organisationId)))
    .returning({ id: conversations.id });
  return deleted.length > 0;
}
