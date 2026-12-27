import { createHash, randomBytes } from 'node:crypto';
import {
  quoteRequestCustomerResponseSchema,
  quoteRequestListResponseSchema,
  quoteRequestSourceCreatedResponseSchema,
  quoteRequestSourceListResponseSchema,
  quoteRequestWebhookResponseSchema,
  type CreateQuoteRequest,
  type CreateQuoteRequestSource,
  type QuoteDto,
  type QuoteRequestCustomerResponse,
  type QuoteRequestDto,
  type QuoteRequestListQuery,
  type QuoteRequestListResponse,
  type QuoteRequestSourceCreatedResponse,
  type QuoteRequestSourceDto,
  type QuoteRequestSourceListResponse,
  type QuoteRequestWebhook,
  type QuoteRequestWebhookResponse,
  type UpdateQuoteRequestStatus,
} from '@ledgercraft/contracts';
import { HTTPException } from 'hono/http-exception';
import type { Database } from '../../db/client';
import { apiError } from '../../http-error';
import { withOrganisationTx } from '../auth/bind-organisation';
import * as customersRepo from '../customers/customers.repository';
import { hashIdempotencyPayload, type IdempotencyScope } from '../invoices/idempotency';
import { createQuoteForUser } from '../quotes/quotes.service';
import * as repo from './quote-requests.repository';

const KEY_PREFIX = 'qrk_';
const BEARER_KEY = /^Bearer (qrk_[A-Za-z0-9_-]{43})$/i;
export const SOURCE_LIMIT = 100;
const SOURCE_WINDOW_MS = 60 * 60 * 1000;

// Keys are 256 random bits, so a plain SHA-256 cannot be reversed by guessing.
const hashKey = (key: string) => createHash('sha256').update(key).digest('hex');
const webhookPath = (organisationId: string) => `/api/public/quote-requests/${organisationId}`;

/** Every failure looks the same, so a caller cannot learn which companies or keys exist. */
export async function authenticateSource(db: Database, organisationId: string, authorization: string | undefined): Promise<repo.SourceRef> {
  const key = BEARER_KEY.exec(authorization?.trim() ?? '')?.[1];
  const source = key ? await repo.findActiveSource(db, organisationId, hashKey(key)) : undefined;
  if (!source) throw apiError(401, 'UNAUTHORIZED', 'Invalid or revoked webhook key');
  return source;
}

export async function receiveQuoteRequest(
  db: Database,
  source: repo.SourceRef,
  input: QuoteRequestWebhook,
  now = new Date(),
): Promise<QuoteRequestWebhookResponse> {
  const payloadHash = hashIdempotencyPayload(input);
  return db.transaction(async (tx) => {
    // Checked before the limit so a retry of a stored request always succeeds.
    const existing = await repo.findByExternalId(tx, source, input.requestId);
    if (existing) {
      if (existing.payloadHash !== payloadHash) {
        throw apiError(409, 'QUOTE_REQUEST_CONFLICT', 'This requestId was already used with different details');
      }
      return quoteRequestWebhookResponseSchema.parse({ id: existing.id, duplicate: true });
    }
    const used = await repo.countSourceUse(tx, source, SOURCE_WINDOW_MS, now);
    if (used === undefined) throw apiError(401, 'UNAUTHORIZED', 'Invalid or revoked webhook key');
    if (used > SOURCE_LIMIT) throw apiError(429, 'RATE_LIMITED', 'Too many quote requests. Try again within the hour.');
    const id = await repo.insertRequest(tx, source, input, payloadHash);
    return quoteRequestWebhookResponseSchema.parse({ id, duplicate: false });
  });
}

export async function listSourcesForUser(db: Database, userId: string): Promise<QuoteRequestSourceListResponse> {
  return withOrganisationTx(db, userId, async (tx, ctx) => quoteRequestSourceListResponseSchema.parse({
    webhookPath: webhookPath(ctx.organisationId),
    sources: await repo.listSources(tx, ctx.organisationId),
  }));
}

export async function createSourceForUser(db: Database, userId: string, input: CreateQuoteRequestSource): Promise<QuoteRequestSourceCreatedResponse> {
  const key = `${KEY_PREFIX}${randomBytes(32).toString('base64url')}`;
  return withOrganisationTx(db, userId, async (tx, ctx) => quoteRequestSourceCreatedResponseSchema.parse({
    webhookPath: webhookPath(ctx.organisationId),
    key,
    source: await repo.insertSource(tx, ctx, { name: input.name, keyHash: hashKey(key), keyHint: key.slice(-4) }),
  }));
}

export async function revokeSourceForUser(db: Database, userId: string, id: string): Promise<QuoteRequestSourceDto> {
  return withOrganisationTx(db, userId, async (tx, ctx) => {
    const source = await repo.revokeSource(tx, ctx.organisationId, id);
    if (!source) throw new HTTPException(404, { message: 'Source not found' });
    return source;
  });
}

async function requireRequest(tx: Database, organisationId: string, id: string): Promise<QuoteRequestDto> {
  const request = await repo.getRequest(tx, organisationId, id);
  if (!request) throw new HTTPException(404, { message: 'Quote request not found' });
  return request;
}

function assertNotQuoted(request: QuoteRequestDto): void {
  if (request.status === 'quoted') {
    throw apiError(409, 'QUOTE_REQUEST_ALREADY_QUOTED', `This request already has quote ${request.quoteNumber ?? ''}`.trim());
  }
}

export async function listQuoteRequestsForUser(db: Database, userId: string, query: QuoteRequestListQuery): Promise<QuoteRequestListResponse> {
  return withOrganisationTx(db, userId, async (tx, ctx) => quoteRequestListResponseSchema.parse({
    requests: await repo.listRequests(tx, ctx.organisationId, query),
    counts: await repo.countByStatus(tx, ctx.organisationId),
  }));
}

export async function getQuoteRequestForUser(db: Database, userId: string, id: string): Promise<QuoteRequestDto> {
  return withOrganisationTx(db, userId, async (tx, ctx) => requireRequest(tx, ctx.organisationId, id));
}

export async function setQuoteRequestStatusForUser(db: Database, userId: string, id: string, input: UpdateQuoteRequestStatus): Promise<QuoteRequestDto> {
  return withOrganisationTx(db, userId, async (tx, ctx) => {
    assertNotQuoted(await requireRequest(tx, ctx.organisationId, id));
    await repo.setRequestStatus(tx, ctx.organisationId, id, { status: input.status, quoteId: null });
    return requireRequest(tx, ctx.organisationId, id);
  });
}

/** Finds the requester's customer record by email, or adds one. An existing customer is never changed. */
export async function resolveCustomerForUser(db: Database, userId: string, id: string): Promise<QuoteRequestCustomerResponse> {
  return withOrganisationTx(db, userId, async (tx, ctx) => {
    const request = await requireRequest(tx, ctx.organisationId, id);
    const existingId = await repo.findCustomerIdByEmail(tx, ctx.organisationId, request.email);
    const existing = existingId ? await customersRepo.getCustomer(tx, ctx.organisationId, existingId) : undefined;
    const customer = existing
      ?? await customersRepo.insertCustomer(tx, ctx, { name: request.name, email: request.email, phone: request.phone });
    return quoteRequestCustomerResponseSchema.parse({ customer, created: !existing });
  });
}

/** Creates the draft quote and marks the request quoted in one transaction. */
export async function createQuoteFromRequestForUser(
  db: Database,
  userId: string,
  id: string,
  input: CreateQuoteRequest,
  idempotency?: IdempotencyScope,
): Promise<QuoteDto> {
  return createQuoteForUser(db, userId, input, idempotency, {
    beforeCreate: async (tx, organisationId) => assertNotQuoted(await requireRequest(tx, organisationId, id)),
    afterCreate: (tx, organisationId, quote) => repo.setRequestStatus(tx, organisationId, id, { status: 'quoted', quoteId: quote.id }),
  });
}
