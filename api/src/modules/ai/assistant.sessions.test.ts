import { DatabaseSync } from 'node:sqlite';
import { errorEnvelopeSchema } from '@ledgercraft/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { createDb } from '../../db/local';
import { conversations } from '../../db/schema/conversations';
import { getDatabaseUrl } from '../../env';
import { assertLocalDatabaseReachable, withTestDb } from '../../test/harness';
import { createAuth } from '../auth/auth';

const headers = { Origin: 'http://localhost:8080', 'Content-Type': 'application/json' };

function cookieOf(response: Response): string {
  return response.headers.getSetCookie().map((cookie) => cookie.split(';')[0]).join('; ');
}

type Summary = { id: string; title: string | null; updatedAt: string; snippet: string };

describe('assistant conversation summaries', () => {
  beforeAll(async () => { await assertLocalDatabaseReachable(); });

  it('returns one snippet row per assistant conversation from a single message query', () => withTestDb(async () => {
    const { db, sql } = createDb(getDatabaseUrl());
    try {
      const app = createApp({ auth: createAuth(db), db, checkDatabase: async () => true });
      const signup = await app.request('/api/auth/sign-up/email', {
        method: 'POST', headers, body: JSON.stringify({ name: 'Owner', email: `owner-${crypto.randomUUID()}@example.test`, password: 'password123' }),
      });
      expect(signup.status).toBeLessThan(400);
      const cookie = cookieOf(signup);
      const createdIds: string[] = [];
      for (const prompt of ['Invoice Sarah for plumbing', 'Who owes me money?']) {
        const created = await app.request('/api/conversations', {
          method: 'POST', headers: { ...headers, Cookie: cookie }, body: JSON.stringify({ title: 'Assistant', context: { kind: 'assistant' } }),
        });
        expect(created.status).toBe(201);
        const conversation = await created.json() as { id: string };
        createdIds.push(conversation.id);
        const messaged = await app.request(`/api/conversations/${conversation.id}/messages`, {
          method: 'POST', headers: { ...headers, Cookie: cookie }, body: JSON.stringify({ role: 'user', content: prompt }),
        });
        expect(messaged.status).toBe(200);
      }
      const shared = await app.request('/api/conversations', {
        method: 'POST', headers: { ...headers, Cookie: cookie }, body: JSON.stringify({ title: 'Shared notes' }),
      });
      expect(shared.status).toBe(201);
      const sharedBody = await shared.json() as { id: string };
      const sharedMessage = await app.request(`/api/conversations/${sharedBody.id}/messages`, {
        method: 'POST', headers: { ...headers, Cookie: cookie }, body: JSON.stringify({ role: 'user', content: 'not an assistant chat' }),
      });
      expect(sharedMessage.status).toBe(200);

      const messageQueries: string[] = [];
      const prepare = DatabaseSync.prototype.prepare;
      DatabaseSync.prototype.prepare = function prepareAndWatch(sqlText: string) {
        if (/from\s+"?conversation_messages"?/i.test(sqlText)) messageQueries.push(sqlText);
        return prepare.call(this, sqlText);
      };
      let listed: Response;
      try {
        listed = await app.request('/api/ai/assistant/conversations', { headers: { Cookie: cookie } });
      } finally {
        DatabaseSync.prototype.prepare = prepare;
      }
      expect(listed.status).toBe(200);
      const body = await listed.json() as { conversations: Summary[] };
      expect(body.conversations.map((row) => row.id).sort()).toEqual([...createdIds].sort());
      expect(body.conversations.map((row) => row.snippet).sort()).toEqual(['Invoice Sarah for plumbing', 'Who owes me money?']);
      expect(body.conversations.every((row) => row.title === 'Assistant' && row.updatedAt.length > 0)).toBe(true);
      expect(JSON.stringify(body)).not.toContain('not an assistant chat');
      expect(messageQueries, 'the snippet comes from one grouped message query').toHaveLength(1);
      expect(messageQueries[0]).toMatch(/max\(|group by|row_number/i);
    } finally {
      await sql.end();
    }
  }));

  it('hides assistant summaries from another member and keeps get and delete at 404', () => withTestDb(async () => {
    const { db, sql } = createDb(getDatabaseUrl());
    try {
      const app = createApp({ auth: createAuth(db), db, checkDatabase: async () => true });
      const signup = await app.request('/api/auth/sign-up/email', {
        method: 'POST', headers, body: JSON.stringify({ name: 'Owner', email: `owner-${crypto.randomUUID()}@example.test`, password: 'password123' }),
      });
      const cookie = cookieOf(signup);
      const created = await app.request('/api/conversations', {
        method: 'POST', headers: { ...headers, Cookie: cookie }, body: JSON.stringify({ title: 'Assistant', context: { kind: 'assistant' } }),
      });
      const conversation = await created.json() as { id: string };
      await app.request(`/api/conversations/${conversation.id}/messages`, {
        method: 'POST', headers: { ...headers, Cookie: cookie }, body: JSON.stringify({ role: 'user', content: 'private prompt' }),
      });
      const me = await app.request('/api/me', { headers: { Cookie: cookie } });
      const organisationId = ((await me.json()) as { organisation: { id: string } }).organisation.id;
      const memberEmail = `member-${crypto.randomUUID()}@example.test`;
      const invited = await app.request(`/api/organisations/${organisationId}/invitations`, {
        method: 'POST', headers: { ...headers, Cookie: cookie }, body: JSON.stringify({ email: memberEmail, role: 'member' }),
      });
      expect(invited.status).toBe(201);
      const { acceptToken } = await invited.json() as { acceptToken: string };
      const memberSignup = await app.request('/api/auth/sign-up/email', {
        method: 'POST', headers, body: JSON.stringify({ name: 'Teammate', email: memberEmail, password: 'password123' }),
      });
      const memberCookie = cookieOf(memberSignup);
      const accepted = await app.request('/api/invitations/accept', {
        method: 'POST', headers: { ...headers, Cookie: memberCookie }, body: JSON.stringify({ token: acceptToken }),
      });
      expect(accepted.status).toBe(200);
      const summaries = await app.request('/api/ai/assistant/conversations', { headers: { Cookie: memberCookie } });
      expect(summaries.status).toBe(200);
      const summaryBody = JSON.stringify(await summaries.json());
      expect(summaryBody).not.toContain(conversation.id);
      expect(summaryBody).not.toContain('private prompt');
      const read = await app.request(`/api/conversations/${conversation.id}`, { headers: { Cookie: memberCookie } });
      expect(read.status).toBe(404);
      expect(errorEnvelopeSchema.parse(await read.json()).error.code).toBe('NOT_FOUND');
      const removed = await app.request(`/api/conversations/${conversation.id}`, { method: 'DELETE', headers: { Cookie: memberCookie } });
      expect(removed.status).toBe(404);
    } finally {
      await sql.end();
    }
  }));

  it('keeps an unanswered prompt on the conversation so a reload can show it', () => withTestDb(async () => {
    const { db, sql } = createDb(getDatabaseUrl());
    try {
      const calls = { n: 0 };
      const app = createApp({
        auth: createAuth(db),
        db,
        checkDatabase: async () => true,
        capabilities: { email: 'unavailable', ai: 'unavailable', stripe: 'unavailable', assistant: 'available' },
        assistant: {
          model: { async complete() { calls.n += 1; return { toolCalls: 'nope' } as never; } },
          now: new Date('2026-11-09T01:00:00.000Z'),
          timeoutMs: 2_000,
          limits: { dailyMessages: 100, perMinute: 100, dailyCostUsd: '50.00' },
        },
      });
      const signup = await app.request('/api/auth/sign-up/email', {
        method: 'POST', headers, body: JSON.stringify({ name: 'Owner', email: `owner-${crypto.randomUUID()}@example.test`, password: 'password123' }),
      });
      const cookie = cookieOf(signup);
      await app.request('/api/business-profile', {
        method: 'PUT', headers: { ...headers, Cookie: cookie },
        body: JSON.stringify({ name: 'Kauri Plumbing', email: 'owner@example.test', country: 'NZ', defaultTaxRate: '15' }),
      });
      const failed = await app.request('/api/ai/assistant', {
        method: 'POST', headers: { ...headers, Cookie: cookie }, body: JSON.stringify({ message: 'Invoice Sarah after a failed reply' }),
      });
      expect(failed.status).toBe(502);
      const body = await failed.json() as { error?: { code?: string; conversationId?: string } };
      expect(body.error?.code).toBe('ASSISTANT_OUTPUT_INVALID');
      expect(body.error?.conversationId).toEqual(expect.any(String));
      const stored = await app.request(`/api/conversations/${body.error?.conversationId}`, { headers: { Cookie: cookie } });
      expect(stored.status).toBe(200);
      const conversation = await stored.json() as { messages: Array<{ role: string; content: string }> };
      expect(conversation.messages.filter((message) => message.role === 'user').map((message) => message.content)).toEqual(['Invoice Sarah after a failed reply']);
      expect(conversation.messages.filter((message) => message.role === 'assistant')).toEqual([]);
      expect(calls.n).toBe(1);
    } finally {
      await sql.end();
    }
  }));

  it('leaves an unexpected post-gate failure on the sanitizing error handler', () => withTestDb(async () => {
    const { db, sql } = createDb(getDatabaseUrl());
    try {
      const app = createApp({
        auth: createAuth(db),
        db,
        checkDatabase: async () => true,
        capabilities: { email: 'unavailable', ai: 'unavailable', stripe: 'unavailable', assistant: 'available' },
        assistant: {
          model: {
            async complete() {
              await db.delete(conversations);
              return { text: 'Done.', toolCalls: [], inputTokens: 1, outputTokens: 1 };
            },
          },
          now: new Date('2026-11-09T01:00:00.000Z'),
          timeoutMs: 2_000,
          limits: { dailyMessages: 100, perMinute: 100, dailyCostUsd: '50.00' },
        },
      });
      const signup = await app.request('/api/auth/sign-up/email', {
        method: 'POST', headers, body: JSON.stringify({ name: 'Owner', email: `owner-${crypto.randomUUID()}@example.test`, password: 'password123' }),
      });
      const cookie = cookieOf(signup);
      await app.request('/api/business-profile', {
        method: 'PUT', headers: { ...headers, Cookie: cookie },
        body: JSON.stringify({ name: 'Kauri Plumbing', email: 'owner@example.test', country: 'NZ', defaultTaxRate: '15' }),
      });
      const marker = 'secret-marker-not-in-error';
      const failed = await app.request('/api/ai/assistant', {
        method: 'POST', headers: { ...headers, Cookie: cookie }, body: JSON.stringify({ message: marker }),
      });
      const body = await failed.json() as { error?: { code?: string; message?: string; conversationId?: string } };
      expect(failed.status).toBe(500);
      expect(body.error?.code).toBe('INTERNAL_ERROR');
      expect(body.error?.message).toBe('An unexpected error occurred');
      expect(body.error?.conversationId).toBeUndefined();
      expect(JSON.stringify(body)).not.toContain(marker);
    } finally {
      await sql.end();
    }
  }));
});
