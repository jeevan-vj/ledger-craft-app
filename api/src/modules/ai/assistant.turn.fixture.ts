import type { AssistantTurnResponse } from '@ledgercraft/contracts';
import { count } from 'drizzle-orm';
import { createApp } from '../../app';
import { createDb } from '../../db/local';
import { getDatabaseUrl } from '../../env';
import { assistantEvents } from '../../db/schema/assistant-events';
import { assistantProposals } from '../../db/schema/assistant-proposals';
import { conversationMessages } from '../../db/schema/conversations';
import { journalEntries } from '../../db/schema/accounts';
import { invoices } from '../../db/schema/invoices';
import { withTestDb } from '../../test/harness';
import { createAuth } from '../auth/auth';
import type { AssistantModel } from './assistant.config';

const headers = { Origin: 'http://localhost:8080', 'Content-Type': 'application/json' };

export function cookieOf(response: Response): string {
  return response.headers.getSetCookie().map((cookie) => cookie.split(';')[0]).join('; ');
}

export async function withAssistantClient(
  options: { model: AssistantModel; timeoutMs?: number },
  execute: (ctx: {
    app: ReturnType<typeof createApp>;
    db: ReturnType<typeof createDb>['db'];
    cookie: string;
    post: (body: unknown, key?: string) => Promise<{ status: number; json: AssistantTurnResponse & { error?: { code: string; message: string } } }>;
  }) => Promise<void>,
) {
  await withTestDb(async () => {
    const { db, sql } = createDb(getDatabaseUrl());
    try {
      const app = createApp({
        auth: createAuth(db),
        db,
        checkDatabase: async () => true,
        capabilities: { email: 'unavailable', ai: 'unavailable', stripe: 'unavailable', assistant: 'available' },
        assistant: {
          model: options.model,
          now: new Date('2026-11-09T01:00:00.000Z'),
          timeoutMs: options.timeoutMs ?? 2_000,
          limits: { dailyMessages: 100, perMinute: 100, dailyCostUsd: '50.00' },
        },
      });
      const email = `owner-${crypto.randomUUID()}@example.test`;
      const signup = await app.request('/api/auth/sign-up/email', {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: 'Owner', email, password: 'password123' }),
      });
      if (signup.status >= 400) throw new Error(`signup failed: ${signup.status} ${await signup.text()}`);
      const cookie = cookieOf(signup);
      const profile = await app.request('/api/business-profile', {
        method: 'PUT',
        headers: { ...headers, Cookie: cookie },
        body: JSON.stringify({ name: 'Kauri Plumbing', email: 'owner@example.test', country: 'NZ', defaultTaxRate: '15' }),
      });
      if (profile.status >= 400) throw new Error(`profile failed: ${profile.status} ${await profile.text()}`);
      const post = async (body: unknown, key?: string) => {
        const response = await app.request('/api/ai/assistant', {
          method: 'POST',
          headers: { ...headers, Cookie: cookie, ...(key ? { 'Idempotency-Key': key } : {}) },
          body: JSON.stringify(body),
        });
        const json = await response.json() as AssistantTurnResponse & { error?: { code: string; message: string } };
        return { status: response.status, json };
      };
      await execute({ app, db, cookie, post });
    } finally {
      await sql.end();
    }
  });
}

export async function assistantRows(db: ReturnType<typeof createDb>['db']) {
  const messages = await db.select().from(conversationMessages);
  const events = await db.select().from(assistantEvents);
  const proposals = await db.select().from(assistantProposals);
  const [invoiceCount] = await db.select({ value: count() }).from(invoices);
  const [journalCount] = await db.select({ value: count() }).from(journalEntries);
  return {
    messages,
    events,
    proposals,
    invoices: Number(invoiceCount?.value ?? 0),
    journals: Number(journalCount?.value ?? 0),
  };
}
