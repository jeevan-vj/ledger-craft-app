import {
  customerListResponseSchema,
  errorEnvelopeSchema,
  quoteRequestCustomerResponseSchema,
  quoteRequestListResponseSchema,
  quoteRequestSchema,
  quoteRequestSourceCreatedResponseSchema,
  quoteRequestSourceListResponseSchema,
  quoteRequestWebhookResponseSchema,
  quoteSchema,
} from '@ledgercraft/contracts';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import type { Database } from '../../db/client';
import { createDb } from '../../db/local';
import { organisationMemberships, organisations } from '../../db/schema/identity';
import { quoteRequests, quoteRequestSources } from '../../db/schema/quote-requests';
import { getDatabaseUrl } from '../../env';
import { withTestDb } from '../../test/harness';
import { createAuth } from '../auth/auth';
import type { InvoiceMailer } from '../invoices/mailer';
import { SOURCE_LIMIT } from './quote-requests.service';

type App = ReturnType<typeof createApp>;
type SentQuote = Parameters<NonNullable<InvoiceMailer['sendQuote']>>[0];

const payload = {
  requestId: 'web-1042',
  name: 'Sam Lee',
  email: 'sam@example.com',
  phone: '021 000 0000',
  message: 'Need a quote to paint two bedrooms',
  items: [{ description: 'Paint bedroom', quantity: 2 }],
};
const quoteInput = { date: '2026-12-27', expiryDate: '2099-01-01', taxInclusive: false, taxRate: '15', items: [{ description: 'Paint bedroom', quantity: '2', rate: '400' }] };

async function withApp(run: (ctx: { app: App; db: Database; sent: SentQuote[] }) => Promise<void>) {
  await withTestDb(async () => {
    const { db, sql } = createDb(getDatabaseUrl());
    const sent: SentQuote[] = [];
    try {
      const mailer = { availability: 'available', send: async () => undefined, sendQuote: async (message: SentQuote) => { sent.push(message); } } as unknown as InvoiceMailer;
      await run({ app: createApp({ auth: createAuth(db), db, invoiceMailer: mailer }), db, sent });
    } finally {
      await sql.end();
    }
  });
}

async function signUp(app: App, name: string) {
  const response = await app.request('/api/auth/sign-up/email', {
    method: 'POST',
    headers: { Origin: 'http://localhost:8080', 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, email: `${name.toLowerCase()}-${crypto.randomUUID()}@example.com`, password: 'password123' }),
  });
  expect(response.status).toBeLessThan(400);
  const cookie = response.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ');
  const call = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => app.request(path, {
    method,
    headers: { Origin: 'http://localhost:8080', 'Content-Type': 'application/json', Cookie: cookie, ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const connect = async (sourceName = 'My website') => {
    const created = await call('POST', '/api/quote-request-sources', { name: sourceName });
    expect(created.status).toBe(201);
    return quoteRequestSourceCreatedResponseSchema.parse(await created.json());
  };
  return { call, connect };
}

function post(app: App, path: string, key: string | null, body: unknown = payload) {
  return app.request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

async function errorCode(response: Response) {
  return errorEnvelopeSchema.parse(await response.json()).error.code;
}

describe('quote request webhook', () => {
  it('takes a request from another website through to a quote emailed to the requester', async () => {
    await withApp(async ({ app, sent }) => {
      const owner = await signUp(app, 'Owner');
      const { webhookPath, key } = await owner.connect();

      const received = await post(app, webhookPath, key);
      expect(received.status).toBe(201);
      const { id } = quoteRequestWebhookResponseSchema.parse(await received.json());

      const list = quoteRequestListResponseSchema.parse(await (await owner.call('GET', '/api/quote-requests?status=new')).json());
      expect(list.counts).toEqual({ new: 1, quoted: 0, dismissed: 0 });
      expect(list.requests[0]).toMatchObject({ id, ...payload, items: [{ description: 'Paint bedroom', quantity: '2' }], sourceName: 'My website', status: 'new', quoteId: null });
      // Receiving a request must not touch the customer list.
      expect(customerListResponseSchema.parse(await (await owner.call('GET', '/api/customers')).json()).customers).toEqual([]);

      const resolved = quoteRequestCustomerResponseSchema.parse(await (await owner.call('POST', `/api/quote-requests/${id}/customer`)).json());
      expect(resolved).toMatchObject({ created: true, customer: { name: 'Sam Lee', email: 'sam@example.com', phone: '021 000 0000' } });
      const again = quoteRequestCustomerResponseSchema.parse(await (await owner.call('POST', `/api/quote-requests/${id}/customer`)).json());
      expect(again).toMatchObject({ created: false, customer: { id: resolved.customer.id } });

      const body = { ...quoteInput, customerId: resolved.customer.id };
      const created = await owner.call('POST', `/api/quote-requests/${id}/quote`, body, { 'Idempotency-Key': 'one' });
      expect(created.status).toBe(201);
      const quote = quoteSchema.parse(await created.json());
      expect(quote).toMatchObject({ status: 'draft', total: '920.00' });
      expect(quoteRequestSchema.parse(await (await owner.call('GET', `/api/quote-requests/${id}`)).json()))
        .toMatchObject({ status: 'quoted', quoteId: quote.id, quoteNumber: quote.quoteNumber });

      const replay = await owner.call('POST', `/api/quote-requests/${id}/quote`, body, { 'Idempotency-Key': 'one' });
      expect(quoteSchema.parse(await replay.json()).id).toBe(quote.id);
      const second = await owner.call('POST', `/api/quote-requests/${id}/quote`, body);
      expect([second.status, await errorCode(second)]).toEqual([409, 'QUOTE_REQUEST_ALREADY_QUOTED']);

      expect((await owner.call('POST', `/api/quotes/${quote.id}/send`, {})).status).toBe(200);
      expect(sent.map((message) => message.to)).toEqual([['sam@example.com']]);
    });
  });

  it('stores a retried request once and refuses a reused id with different details', async () => {
    await withApp(async ({ app, db }) => {
      const owner = await signUp(app, 'Owner');
      const { webhookPath, key } = await owner.connect();
      const first = quoteRequestWebhookResponseSchema.parse(await (await post(app, webhookPath, key)).json());
      const retry = await post(app, webhookPath, key);
      expect(retry.status).toBe(200);
      expect(await retry.json()).toEqual({ id: first.id, duplicate: true });
      const conflict = await post(app, webhookPath, key, { ...payload, name: 'Someone Else' });
      expect([conflict.status, await errorCode(conflict)]).toEqual([409, 'QUOTE_REQUEST_CONFLICT']);
      expect(await db.select().from(quoteRequests)).toHaveLength(1);
      // Another source may use the same numbering.
      const other = await owner.connect('Second site');
      expect((await post(app, webhookPath, other.key)).status).toBe(201);
    });
  });

  it('gives the same 401 for a missing, wrong, revoked or other company key', async () => {
    await withApp(async ({ app, db }) => {
      const owner = await signUp(app, 'Owner');
      const stranger = await signUp(app, 'Stranger');
      const mine = await owner.connect();
      const theirs = await stranger.connect();
      const attempts = [
        [mine.webhookPath, null], [mine.webhookPath, `qrk_${'a'.repeat(43)}`], [mine.webhookPath, theirs.key],
        [`/api/public/quote-requests/${crypto.randomUUID()}`, mine.key],
      ] as const;
      for (const [path, key] of attempts) {
        const response = await post(app, path, key);
        expect([response.status, await errorCode(response)]).toEqual([401, 'UNAUTHORIZED']);
      }
      expect((await stranger.call('POST', `/api/quote-request-sources/${mine.source.id}/revoke`)).status).toBe(404);
      expect((await post(app, mine.webhookPath, mine.key)).status).toBe(201);
      expect((await owner.call('POST', `/api/quote-request-sources/${mine.source.id}/revoke`)).status).toBe(200);
      expect((await post(app, mine.webhookPath, mine.key, { ...payload, requestId: 'later' })).status).toBe(401);

      await db.update(organisations).set({ archivedAt: new Date() }).where(eq(organisations.id, theirs.webhookPath.split('/').at(-1)!));
      expect((await post(app, theirs.webhookPath, theirs.key)).status).toBe(401);
    });
  });

  it('shows the key once and stores only its hash', async () => {
    await withApp(async ({ app, db }) => {
      const owner = await signUp(app, 'Owner');
      const { key, source, webhookPath } = await owner.connect();
      expect(source.keyHint).toBe(key.slice(-4));
      const listed = await owner.call('GET', '/api/quote-request-sources');
      const text = await listed.text();
      expect(text).not.toContain(key);
      expect(quoteRequestSourceListResponseSchema.parse(JSON.parse(text))).toEqual({ webhookPath, sources: [source] });
      expect(JSON.stringify(await db.select().from(quoteRequestSources))).not.toContain(key);
      // The webhook key is not a login.
      const asLogin = await app.request('/api/quote-requests', { headers: { Authorization: `Bearer ${key}` } });
      expect(asLogin.status).toBe(401);
    });
  });

  it('rejects malformed and oversized bodies without storing them', async () => {
    await withApp(async ({ app, db }) => {
      const owner = await signUp(app, 'Owner');
      const { webhookPath, key } = await owner.connect();
      for (const body of ['', '{', { ...payload, email: 'nope' }, { ...payload, organisationId: 'x' }, JSON.stringify({ ...payload, message: 'x'.repeat(70_000) })]) {
        const response = await post(app, webhookPath, key, body);
        expect([response.status, await errorCode(response)]).toEqual([400, 'VALIDATION_ERROR']);
      }
      expect(await db.select().from(quoteRequests)).toEqual([]);
    });
  });

  it('limits each key per hour, still answers retries, and recovers', async () => {
    await withApp(async ({ app, db }) => {
      const owner = await signUp(app, 'Owner');
      const { webhookPath, key, source } = await owner.connect();
      expect((await post(app, webhookPath, key)).status).toBe(201);
      await db.update(quoteRequestSources).set({ windowCount: SOURCE_LIMIT }).where(eq(quoteRequestSources.id, source.id));
      const next = { ...payload, requestId: 'next' };
      const limited = await post(app, webhookPath, key, next);
      expect([limited.status, await errorCode(limited)]).toEqual([429, 'RATE_LIMITED']);
      expect((await post(app, webhookPath, key)).status).toBe(200);
      await db.update(quoteRequestSources).set({ windowStartedAt: new Date(Date.now() - 3_600_001) }).where(eq(quoteRequestSources.id, source.id));
      expect((await post(app, webhookPath, key, next)).status).toBe(201);
    });
  });
});

describe('quote request inbox', () => {
  it('reuses an existing customer by email without changing it', async () => {
    await withApp(async ({ app }) => {
      const owner = await signUp(app, 'Owner');
      const { webhookPath, key } = await owner.connect();
      const existing = await (await owner.call('POST', '/api/customers', { name: 'Lee Family Trust', email: 'SAM@example.com' })).json() as { id: string };
      const { id } = quoteRequestWebhookResponseSchema.parse(await (await post(app, webhookPath, key)).json());
      const resolved = quoteRequestCustomerResponseSchema.parse(await (await owner.call('POST', `/api/quote-requests/${id}/customer`)).json());
      expect(resolved).toMatchObject({ created: false, customer: { id: existing.id, name: 'Lee Family Trust', phone: null } });
    });
  });

  it('dismisses and reopens, and returns to new when its draft quote is deleted', async () => {
    await withApp(async ({ app }) => {
      const owner = await signUp(app, 'Owner');
      const { webhookPath, key } = await owner.connect();
      const { id } = quoteRequestWebhookResponseSchema.parse(await (await post(app, webhookPath, key)).json());
      const path = `/api/quote-requests/${id}`;
      const status = async (response: Response) => quoteRequestSchema.parse(await response.json()).status;
      expect(await status(await owner.call('PATCH', path, { status: 'dismissed' }))).toBe('dismissed');
      expect(await status(await owner.call('PATCH', path, { status: 'new' }))).toBe('new');
      expect((await owner.call('PATCH', path, { status: 'quoted' })).status).toBe(400);

      const { customer } = quoteRequestCustomerResponseSchema.parse(await (await owner.call('POST', `${path}/customer`)).json());
      // A failed quote leaves the request untouched.
      expect((await owner.call('POST', `${path}/quote`, { ...quoteInput, customerId: crypto.randomUUID() })).status).toBe(400);
      expect(await status(await owner.call('GET', path))).toBe('new');
      const quote = quoteSchema.parse(await (await owner.call('POST', `${path}/quote`, { ...quoteInput, customerId: customer.id })).json());
      expect((await owner.call('PATCH', path, { status: 'dismissed' })).status).toBe(409);
      expect((await owner.call('DELETE', `/api/quotes/${quote.id}`)).status).toBe(204);
      expect(quoteRequestSchema.parse(await (await owner.call('GET', path)).json())).toMatchObject({ status: 'new', quoteId: null });
    });
  });

  it('keeps requests inside their company and keys with owners and admins', async () => {
    await withApp(async ({ app, db }) => {
      const owner = await signUp(app, 'Owner');
      const stranger = await signUp(app, 'Stranger');
      const { webhookPath, key } = await owner.connect();
      const { id } = quoteRequestWebhookResponseSchema.parse(await (await post(app, webhookPath, key)).json());
      expect(quoteRequestListResponseSchema.parse(await (await stranger.call('GET', '/api/quote-requests')).json()).requests).toEqual([]);
      for (const [method, suffix, body] of [['GET', '', undefined], ['PATCH', '', { status: 'dismissed' }], ['POST', '/customer', undefined], ['POST', '/quote', { ...quoteInput, customerId: crypto.randomUUID() }]] as const) {
        expect((await stranger.call(method, `/api/quote-requests/${id}${suffix}`, body)).status).toBe(404);
      }
      expect((await app.request('/api/quote-requests')).status).toBe(401);

      await db.update(organisationMemberships).set({ role: 'member' }).where(eq(organisationMemberships.organisationId, webhookPath.split('/').at(-1)!));
      expect((await owner.call('POST', '/api/quote-request-sources', { name: 'Nope' })).status).toBe(403);
      expect((await owner.call('GET', '/api/quote-requests')).status).toBe(200);
    });
  });
});
