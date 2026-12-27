import {
  createQuoteRequestSchema,
  createQuoteRequestSourceSchema,
  quoteRequestListQuerySchema,
  quoteRequestWebhookSchema,
  updateQuoteRequestStatusSchema,
} from '@ledgercraft/contracts';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { readLimitedJson } from '../../lib/read-limited-json';
import type { AppEnv } from '../../types';
import { requireSession } from '../auth/require-session';
import { hashIdempotencyPayload, parseIdempotencyKey } from '../invoices/idempotency';
import * as service from './quote-requests.service';

const WEBHOOK_BODY_LIMIT_BYTES = 64 * 1024;

export function quoteRequestRoutes() {
  const routes = new Hono<AppEnv>();

  for (const prefix of ['', '/api'] as const) {
    routes.post(`${prefix}/public/quote-requests/:organisationId`, async (c) => {
      const db = c.get('db');
      if (!db) throw new HTTPException(503, { message: 'Database unavailable' });
      const source = await service.authenticateSource(db, c.req.param('organisationId'), c.req.header('Authorization'));
      const input = quoteRequestWebhookSchema.parse(await readLimitedJson(c.req.raw, WEBHOOK_BODY_LIMIT_BYTES, {
        tooLarge: 'Quote request is too large',
        notJson: 'Quote request must be JSON',
        empty: 'Quote request is empty',
      }));
      const result = await service.receiveQuoteRequest(db, source, input);
      return c.json(result, result.duplicate ? 200 : 201);
    });

    routes.get(`${prefix}/quote-request-sources`, async (c) => {
      const { db, user } = await requireSession(c);
      return c.json(await service.listSourcesForUser(db, user.id));
    });

    routes.post(`${prefix}/quote-request-sources`, async (c) => {
      const { db, user } = await requireSession(c);
      const input = createQuoteRequestSourceSchema.parse(await c.req.json());
      c.header('Cache-Control', 'no-store');
      return c.json(await service.createSourceForUser(db, user.id, input), 201);
    });

    routes.post(`${prefix}/quote-request-sources/:id/revoke`, async (c) => {
      const { db, user } = await requireSession(c);
      return c.json(await service.revokeSourceForUser(db, user.id, c.req.param('id')));
    });

    routes.get(`${prefix}/quote-requests`, async (c) => {
      const { db, user } = await requireSession(c);
      const query = quoteRequestListQuerySchema.parse(c.req.query());
      return c.json(await service.listQuoteRequestsForUser(db, user.id, query));
    });

    routes.get(`${prefix}/quote-requests/:id`, async (c) => {
      const { db, user } = await requireSession(c);
      return c.json(await service.getQuoteRequestForUser(db, user.id, c.req.param('id')));
    });

    routes.patch(`${prefix}/quote-requests/:id`, async (c) => {
      const { db, user } = await requireSession(c);
      const input = updateQuoteRequestStatusSchema.parse(await c.req.json());
      return c.json(await service.setQuoteRequestStatusForUser(db, user.id, c.req.param('id'), input));
    });

    routes.post(`${prefix}/quote-requests/:id/customer`, async (c) => {
      const { db, user } = await requireSession(c);
      return c.json(await service.resolveCustomerForUser(db, user.id, c.req.param('id')));
    });

    routes.post(`${prefix}/quote-requests/:id/quote`, async (c) => {
      const { db, user } = await requireSession(c);
      const body: unknown = await c.req.json();
      const input = createQuoteRequestSchema.parse(body);
      const key = parseIdempotencyKey(c.req.header('Idempotency-Key'));
      const idempotency = key
        ? { key, method: 'POST', path: `/api/quote-requests/${c.req.param('id')}/quote`, requestHash: hashIdempotencyPayload(body) }
        : undefined;
      return c.json(await service.createQuoteFromRequestForUser(db, user.id, c.req.param('id'), input, idempotency), 201);
    });
  }

  return routes;
}
