import {
  quoteRequestSchema,
  quoteRequestSourceSchema,
  type QuoteRequestDto,
  type QuoteRequestListQuery,
  type QuoteRequestListResponse,
  type QuoteRequestSourceDto,
  type QuoteRequestStatus,
  type QuoteRequestWebhook,
} from '@ledgercraft/contracts';
import { and, asc, count, desc, eq, isNull, sql } from 'drizzle-orm';
import type { Database } from '../../db/client';
import { customers } from '../../db/schema/customers';
import { organisations } from '../../db/schema/identity';
import { quoteRequests, quoteRequestSources } from '../../db/schema/quote-requests';
import { quotes } from '../../db/schema/quotes';

export type SourceRef = { id: string; organisationId: string };

function toSourceDto(row: typeof quoteRequestSources.$inferSelect): QuoteRequestSourceDto {
  return quoteRequestSourceSchema.parse({
    id: row.id,
    name: row.name,
    keyHint: row.keyHint,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  });
}

export async function listSources(tx: Database, organisationId: string): Promise<QuoteRequestSourceDto[]> {
  const rows = await tx.select().from(quoteRequestSources)
    .where(eq(quoteRequestSources.organisationId, organisationId))
    .orderBy(desc(quoteRequestSources.createdAt), asc(quoteRequestSources.id));
  return rows.map(toSourceDto);
}

export async function insertSource(
  tx: Database,
  ctx: { organisationId: string; userId: string },
  input: { name: string; keyHash: string; keyHint: string },
): Promise<QuoteRequestSourceDto> {
  const [row] = await tx.insert(quoteRequestSources)
    .values({ organisationId: ctx.organisationId, createdBy: ctx.userId, ...input })
    .returning();
  if (!row) throw new Error('Failed to insert quote request source');
  return toSourceDto(row);
}

/** Revoking twice keeps the first revocation time. */
export async function revokeSource(tx: Database, organisationId: string, id: string): Promise<QuoteRequestSourceDto | undefined> {
  const [row] = await tx.update(quoteRequestSources)
    .set({ revokedAt: sql`coalesce(${quoteRequestSources.revokedAt}, ${Date.now()})` })
    .where(and(eq(quoteRequestSources.organisationId, organisationId), eq(quoteRequestSources.id, id)))
    .returning();
  return row ? toSourceDto(row) : undefined;
}

export async function findActiveSource(db: Database, organisationId: string, keyHash: string): Promise<SourceRef | undefined> {
  const [row] = await db.select({ id: quoteRequestSources.id, organisationId: quoteRequestSources.organisationId })
    .from(quoteRequestSources)
    .innerJoin(organisations, eq(organisations.id, quoteRequestSources.organisationId))
    .where(and(
      eq(quoteRequestSources.organisationId, organisationId),
      eq(quoteRequestSources.keyHash, keyHash),
      isNull(quoteRequestSources.revokedAt),
      isNull(organisations.archivedAt),
    ));
  return row;
}

/** Counts one request in the current window and returns the new count. Undefined when the key was revoked meanwhile. */
export async function countSourceUse(tx: Database, source: SourceRef, windowMs: number, now: Date): Promise<number | undefined> {
  const cutoff = now.getTime() - windowMs;
  const expired = sql`${quoteRequestSources.windowStartedAt} IS NULL OR ${quoteRequestSources.windowStartedAt} <= ${cutoff}`;
  const [row] = await tx.update(quoteRequestSources)
    .set({
      windowCount: sql`CASE WHEN ${expired} THEN 1 ELSE ${quoteRequestSources.windowCount} + 1 END`,
      windowStartedAt: sql`CASE WHEN ${expired} THEN ${now.getTime()} ELSE ${quoteRequestSources.windowStartedAt} END`,
      lastUsedAt: now,
    })
    .where(and(
      eq(quoteRequestSources.organisationId, source.organisationId),
      eq(quoteRequestSources.id, source.id),
      isNull(quoteRequestSources.revokedAt),
    ))
    .returning({ windowCount: quoteRequestSources.windowCount });
  return row?.windowCount;
}

export async function findByExternalId(tx: Database, source: SourceRef, externalId: string) {
  const [row] = await tx.select({ id: quoteRequests.id, payloadHash: quoteRequests.payloadHash }).from(quoteRequests)
    .where(and(
      eq(quoteRequests.organisationId, source.organisationId),
      eq(quoteRequests.sourceId, source.id),
      eq(quoteRequests.externalId, externalId),
    ));
  return row;
}

export async function insertRequest(tx: Database, source: SourceRef, input: QuoteRequestWebhook, payloadHash: string): Promise<string> {
  const [row] = await tx.insert(quoteRequests).values({
    organisationId: source.organisationId,
    sourceId: source.id,
    externalId: input.requestId,
    payloadHash,
    name: input.name,
    email: input.email,
    phone: input.phone ?? null,
    message: input.message,
    items: input.items,
  }).returning({ id: quoteRequests.id });
  if (!row) throw new Error('Failed to insert quote request');
  return row.id;
}

function selectRequests(tx: Database) {
  return tx.select({ request: quoteRequests, sourceName: quoteRequestSources.name, quoteNumber: quotes.quoteNumber })
    .from(quoteRequests)
    .innerJoin(quoteRequestSources, and(
      eq(quoteRequestSources.organisationId, quoteRequests.organisationId),
      eq(quoteRequestSources.id, quoteRequests.sourceId),
    ))
    .leftJoin(quotes, and(eq(quotes.organisationId, quoteRequests.organisationId), eq(quotes.id, quoteRequests.quoteId)));
}

function toDto(row: Awaited<ReturnType<typeof selectRequests>>[number]): QuoteRequestDto {
  const { request } = row;
  return quoteRequestSchema.parse({
    id: request.id,
    sourceId: request.sourceId,
    sourceName: row.sourceName,
    requestId: request.externalId,
    name: request.name,
    email: request.email,
    phone: request.phone,
    message: request.message,
    items: request.items,
    status: request.status,
    quoteId: request.quoteId,
    quoteNumber: row.quoteNumber,
    createdAt: request.createdAt.toISOString(),
    updatedAt: request.updatedAt.toISOString(),
  });
}

export async function listRequests(tx: Database, organisationId: string, query: QuoteRequestListQuery): Promise<QuoteRequestDto[]> {
  const rows = await selectRequests(tx)
    .where(and(
      eq(quoteRequests.organisationId, organisationId),
      query.status ? eq(quoteRequests.status, query.status) : undefined,
    ))
    .orderBy(desc(quoteRequests.createdAt), asc(quoteRequests.id))
    .limit(query.limit)
    .offset(query.offset);
  return rows.map(toDto);
}

export async function countByStatus(tx: Database, organisationId: string): Promise<QuoteRequestListResponse['counts']> {
  const rows = await tx.select({ status: quoteRequests.status, total: count() }).from(quoteRequests)
    .where(eq(quoteRequests.organisationId, organisationId))
    .groupBy(quoteRequests.status);
  const counts = { new: 0, quoted: 0, dismissed: 0 };
  for (const row of rows) counts[row.status] = row.total;
  return counts;
}

export async function getRequest(tx: Database, organisationId: string, id: string): Promise<QuoteRequestDto | undefined> {
  const [row] = await selectRequests(tx).where(and(eq(quoteRequests.organisationId, organisationId), eq(quoteRequests.id, id)));
  return row ? toDto(row) : undefined;
}

export async function setRequestStatus(
  tx: Database,
  organisationId: string,
  id: string,
  patch: { status: QuoteRequestStatus; quoteId: string | null },
): Promise<void> {
  await tx.update(quoteRequests).set({ ...patch, updatedAt: new Date() })
    .where(and(eq(quoteRequests.organisationId, organisationId), eq(quoteRequests.id, id)));
}

/** A deleted draft quote puts its request back in the inbox. */
export async function releaseRequestForQuote(tx: Database, organisationId: string, quoteId: string): Promise<void> {
  await tx.update(quoteRequests).set({ status: 'new', quoteId: null, updatedAt: new Date() })
    .where(and(eq(quoteRequests.organisationId, organisationId), eq(quoteRequests.quoteId, quoteId)));
}

/** Oldest customer with this email, ignoring case. */
export async function findCustomerIdByEmail(tx: Database, organisationId: string, email: string): Promise<string | undefined> {
  const [row] = await tx.select({ id: customers.id }).from(customers)
    .where(and(eq(customers.organisationId, organisationId), sql`lower(trim(${customers.email})) = ${email.trim().toLowerCase()}`))
    .orderBy(asc(customers.createdAt), asc(customers.id))
    .limit(1);
  return row?.id;
}
