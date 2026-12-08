import { beforeAll, describe, expect, it } from 'vitest';
import { assistantTurnResponseSchema, assistantTurnStatusSchema } from '@ledgercraft/contracts';
import { eq } from 'drizzle-orm';
import { assistantTurns } from '../../db/schema/assistant-turns';
import { conversationMessages } from '../../db/schema/conversations';
import { apiError } from '../../http-error';
import { assertLocalDatabaseReachable } from '../../test/harness';
import type { AssistantModel } from './assistant.config';
import { withOrganisationTx } from '../auth/bind-organisation';
import { assistantRows, cookieOf, withAssistantClient } from './assistant.turn.fixture';
import { insertAssistantTurn } from './assistant.store';
import { isAssistantTurnIdempotencyConflict } from './assistant.turns';

const headers = { Origin: 'http://localhost:8080', 'Content-Type': 'application/json' };

function notedModel(): AssistantModel {
  return {
    async complete() {
      return { text: 'Noted.', toolCalls: [], inputTokens: 2, outputTokens: 1 };
    },
  };
}

describe('assistant turn status', () => {
  beforeAll(async () => { await assertLocalDatabaseReachable(); });

  it('returns a turn id and a completed status the owner can read', async () => {
    await withAssistantClient({ model: notedModel() }, async ({ app, db, cookie, post }) => {
      const sent = await post({ message: 'Who is owed money?' });
      expect(sent.status).toBe(200);
      const body = assistantTurnResponseSchema.parse(sent.json);
      expect(body.turnId).toMatch(/^[0-9a-f-]{36}$/i);
      const status = await app.request(`/api/ai/assistant/turns/${body.turnId}`, { headers: { Cookie: cookie } });
      expect(status.status).toBe(200);
      const turn = assistantTurnStatusSchema.parse(await status.json());
      expect(turn.status).toBe('completed');
      expect(turn.parts).toEqual(body.parts);
      const [row] = await db.select().from(assistantTurns).where(eq(assistantTurns.id, body.turnId!));
      expect(row?.organisationId).toBeTruthy();
      expect(row?.requestId).toBeTruthy();
      expect(JSON.stringify(row)).not.toContain('Who is owed money?');
    });
  });

  it('shows running parts and then the completed turn', async () => {
    let release: () => void = () => undefined;
    const hold = new Promise<void>((resolve) => { release = resolve; });
    let started: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => { started = resolve; });
    const model: AssistantModel = {
      async complete() {
        started();
        await hold;
        return {
          text: '',
          toolCalls: [{ id: 'call-1', name: 'list_outstanding', arguments: {} }],
          inputTokens: 1,
          outputTokens: 1,
        };
      },
    };
    await withAssistantClient({ model, timeoutMs: 5_000 }, async ({ app, db, cookie }) => {
      const pending = app.request('/api/ai/assistant', {
        method: 'POST',
        headers: { ...headers, Cookie: cookie },
        body: JSON.stringify({ message: 'Who is owed money?' }),
      });
      await ready;
      const [running] = await db.select().from(assistantTurns);
      expect(running?.status).toBe('running');
      const mid = assistantTurnStatusSchema.parse(await (await app.request(`/api/ai/assistant/turns/${running?.id}`, { headers: { Cookie: cookie } })).json());
      expect(mid.status).toBe('running');
      release();
      const response = assistantTurnResponseSchema.parse(await (await pending).json());
      const done = assistantTurnStatusSchema.parse(await (await app.request(`/api/ai/assistant/turns/${response.turnId}`, { headers: { Cookie: cookie } })).json());
      expect(done.status).toBe('completed');
      expect(done.parts).toEqual(response.parts);
    });
  });

  it('stops later model steps when the turn is cancelled and does not write an invoice', async () => {
    let release: () => void = () => undefined;
    const hold = new Promise<void>((resolve) => { release = resolve; });
    let started: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => { started = resolve; });
    let calls = 0;
    const model: AssistantModel = {
      async complete({ signal }) {
        calls += 1;
        if (calls === 1) {
          started();
          await hold;
          return {
            text: '',
            toolCalls: [{ id: 'call-1', name: 'list_outstanding', arguments: {} }],
            inputTokens: 1,
            outputTokens: 1,
          };
        }
        return await new Promise<never>((_, reject) => {
          const fail = () => reject(apiError(504, 'ASSISTANT_TIMEOUT', 'The assistant took too long. Nothing was saved. Use Invoices to continue.'));
          if (signal.aborted) fail();
          else signal.addEventListener('abort', fail, { once: true });
        });
      },
    };
    await withAssistantClient({ model, timeoutMs: 5_000 }, async ({ app, db, cookie }) => {
      const pending = app.request('/api/ai/assistant', {
        method: 'POST',
        headers: { ...headers, Cookie: cookie },
        body: JSON.stringify({ message: 'Who is owed money?' }),
      });
      await ready;
      const [running] = await db.select().from(assistantTurns);
      const cancel = await app.request(`/api/ai/assistant/turns/${running?.id}/cancel`, {
        method: 'POST',
        headers: { ...headers, Cookie: cookie },
        body: '{}',
      });
      expect(cancel.status).toBe(200);
      expect(assistantTurnStatusSchema.parse(await cancel.json()).status).toBe('cancelled');
      release();
      const finished = assistantTurnStatusSchema.parse(await (await pending).json());
      expect(finished.status).toBe('cancelled');
      expect(calls).toBe(1);
      const again = await app.request(`/api/ai/assistant/turns/${running?.id}/cancel`, {
        method: 'POST',
        headers: { ...headers, Cookie: cookie },
        body: '{}',
      });
      expect(assistantTurnStatusSchema.parse(await again.json()).status).toBe('cancelled');
      const rows = await assistantRows(db);
      expect(rows.proposals).toHaveLength(0);
      expect(rows.invoices).toBe(0);
      expect(rows.journals).toBe(0);
      expect(rows.events.some((event) => event.outcome === 'timeout')).toBe(false);
      const replies = await db.select().from(conversationMessages).where(eq(conversationMessages.role, 'assistant'));
      expect(replies).toHaveLength(0);
    });
  });

  it('keeps the stored reply when cancel arrives after completion', async () => {
    await withAssistantClient({ model: notedModel() }, async ({ app, db, cookie, post }) => {
      const sent = await post({ message: 'Who is owed money?' });
      const body = assistantTurnResponseSchema.parse(sent.json);
      const before = await assistantRows(db);
      const cancel = await app.request(`/api/ai/assistant/turns/${body.turnId}/cancel`, {
        method: 'POST',
        headers: { ...headers, Cookie: cookie },
        body: '{}',
      });
      const turn = assistantTurnStatusSchema.parse(await cancel.json());
      expect(turn.status).toBe('completed');
      const after = await assistantRows(db);
      expect(after.messages.filter((row) => row.role === 'assistant')).toHaveLength(before.messages.filter((row) => row.role === 'assistant').length);
      expect(after.invoices).toBe(0);
    });
  });

  it('returns the existing turn for an idempotency replay and does not start a second loop', async () => {
    let release: () => void = () => undefined;
    const hold = new Promise<void>((resolve) => { release = resolve; });
    let started: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => { started = resolve; });
    let calls = 0;
    const model: AssistantModel = {
      async complete() {
        calls += 1;
        started();
        await hold;
        return { text: 'Noted.', toolCalls: [], inputTokens: 1, outputTokens: 1 };
      },
    };
    await withAssistantClient({ model, timeoutMs: 5_000 }, async ({ app, cookie }) => {
      const first = app.request('/api/ai/assistant', {
        method: 'POST',
        headers: { ...headers, Cookie: cookie, 'Idempotency-Key': 'turn-key-1' },
        body: JSON.stringify({ message: 'Who is owed money?' }),
      });
      await ready;
      const replay = await app.request('/api/ai/assistant', {
        method: 'POST',
        headers: { ...headers, Cookie: cookie, 'Idempotency-Key': 'turn-key-1' },
        body: JSON.stringify({ message: 'Who is owed money?' }),
      });
      const inflight = assistantTurnStatusSchema.parse(await replay.json());
      expect(inflight.status).toBe('running');
      expect(calls).toBe(1);
      release();
      const done = assistantTurnResponseSchema.parse(await (await first).json());
      expect(done.turnId).toBe(inflight.id);
      const again = await app.request('/api/ai/assistant', {
        method: 'POST',
        headers: { ...headers, Cookie: cookie, 'Idempotency-Key': 'turn-key-1' },
        body: JSON.stringify({ message: 'Who is owed money?' }),
      });
      expect(assistantTurnResponseSchema.parse(await again.json()).turnId).toBe(inflight.id);
      expect(calls).toBe(1);
    });
  });

  it('hides a turn from another user', async () => {
    await withAssistantClient({ model: notedModel() }, async ({ app, cookie, post }) => {
      const sent = await post({ message: 'Who is owed money?' });
      const body = assistantTurnResponseSchema.parse(sent.json);
      const signup = await app.request('/api/auth/sign-up/email', {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: 'Other', email: `other-${crypto.randomUUID()}@example.test`, password: 'password123' }),
      });
      expect(signup.status).toBeLessThan(400);
      const other = cookieOf(signup);
      const read = await app.request(`/api/ai/assistant/turns/${body.turnId}`, { headers: { Cookie: other } });
      const cancel = await app.request(`/api/ai/assistant/turns/${body.turnId}/cancel`, {
        method: 'POST',
        headers: { ...headers, Cookie: other },
        body: '{}',
      });
      expect(read.status).toBe(404);
      expect(cancel.status).toBe(404);
      expect((await read.json() as { error: { message: string } }).error.message).toBe('Turn not found');
      expect((await cancel.json() as { error: { message: string } }).error.message).toBe('Turn not found');
      const own = await app.request(`/api/ai/assistant/turns/${body.turnId}`, { headers: { Cookie: cookie } });
      expect(assistantTurnStatusSchema.parse(await own.json()).status).toBe('completed');
    });
  });

  it('finishes a disconnected stream because the turn promise is registered with waitUntil', async () => {
    let release: () => void = () => undefined;
    const hold = new Promise<void>((resolve) => { release = resolve; });
    const model: AssistantModel = {
      async complete() {
        await hold;
        return { text: 'Noted.', toolCalls: [], inputTokens: 1, outputTokens: 1 };
      },
    };
    await withAssistantClient({ model, timeoutMs: 5_000 }, async ({ app, db, cookie }) => {
      const waited: Promise<unknown>[] = [];
      const execution = {
        waitUntil(promise: Promise<unknown>) { waited.push(promise); },
        passThroughOnException() { /* Records the Durable Object waitUntil hook. */ },
        props: {},
      };
      const controller = new AbortController();
      const pending = Promise.resolve(app.fetch(new Request('http://localhost:8080/api/ai/assistant', {
        method: 'POST',
        signal: controller.signal,
        headers: { ...headers, Cookie: cookie, Accept: 'text/event-stream' },
        body: JSON.stringify({ message: 'Who is owed money?' }),
      }), {}, execution));
      let turnId = '';
      for (let attempt = 0; attempt < 40 && !turnId; attempt += 1) {
        const rows = await db.select().from(assistantTurns);
        if (rows[0]) turnId = rows[0].id;
        else await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(waited.length).toBeGreaterThan(0);
      controller.abort();
      release();
      await waited[0];
      await Promise.race([
        pending.catch(() => undefined),
        new Promise((resolve) => setTimeout(resolve, 1_000)),
      ]);
      const status = assistantTurnStatusSchema.parse(await (await app.request(`/api/ai/assistant/turns/${turnId}`, { headers: { Cookie: cookie } })).json());
      expect(status.status).toBe('completed');
      expect(status.parts.some((part) => part.type === 'text')).toBe(true);
    });
  });

  it('fails a running turn that is older than the budget and lets the same idempotency key terminate', async () => {
    let release: () => void = () => undefined;
    const hold = new Promise<void>((resolve) => { release = resolve; });
    let started: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => { started = resolve; });
    let calls = 0;
    const model: AssistantModel = {
      async complete() {
        calls += 1;
        started();
        await hold;
        return { text: 'Noted.', toolCalls: [], inputTokens: 1, outputTokens: 1 };
      },
    };
    await withAssistantClient({ model, timeoutMs: 5_000 }, async ({ app, db, cookie }) => {
      const pending = app.request('/api/ai/assistant', {
        method: 'POST',
        headers: { ...headers, Cookie: cookie, 'Idempotency-Key': 'stale-turn' },
        body: JSON.stringify({ message: 'Who is owed money?' }),
      });
      await ready;
      await db.update(assistantTurns).set({ createdAt: new Date(Date.now() - 40_000) });
      const [row] = await db.select().from(assistantTurns);
      const read = assistantTurnStatusSchema.parse(await (await app.request(`/api/ai/assistant/turns/${row?.id}`, { headers: { Cookie: cookie } })).json());
      expect(read.status).toBe('failed');
      expect(read.error?.code).toBe('ASSISTANT_TIMEOUT');
      const replay = assistantTurnStatusSchema.parse(await (await app.request('/api/ai/assistant', {
        method: 'POST',
        headers: { ...headers, Cookie: cookie, 'Idempotency-Key': 'stale-turn' },
        body: JSON.stringify({ message: 'Who is owed money?' }),
      })).json());
      expect(replay.status).toBe('failed');
      expect(calls).toBe(1);
      release();
      await pending;
    });
  });

  it('deletes a conversation that already has a turn', async () => {
    await withAssistantClient({ model: notedModel() }, async ({ app, db, cookie, post }) => {
      const sent = await post({ message: 'Who is owed money?' });
      const body = assistantTurnResponseSchema.parse(sent.json);
      const removed = await app.request(`/api/conversations/${body.conversationId}`, {
        method: 'DELETE',
        headers: { Cookie: cookie },
      });
      expect(removed.status).toBe(204);
      expect(await db.select().from(assistantTurns)).toHaveLength(0);
    });
  });

  it('treats a duplicate idempotency insert as the existing turn', async () => {
    await withAssistantClient({ model: notedModel() }, async ({ app, db, cookie, post }) => {
      const sent = await post({ message: 'Who is owed money?' });
      const body = assistantTurnResponseSchema.parse(sent.json);
      const me = await app.request('/api/me', { headers: { Cookie: cookie } });
      const userId = (await me.json() as { user: { id: string } }).user.id;
      let conflict: unknown;
      await withOrganisationTx(db, userId, async (tx, ctx) => {
        await insertAssistantTurn(tx, {
          organisationId: ctx.organisationId,
          userId,
          conversationId: body.conversationId,
          requestId: 'req-dup',
          idempotencyKey: 'dup-key',
        });
        try {
          await insertAssistantTurn(tx, {
            organisationId: ctx.organisationId,
            userId,
            conversationId: body.conversationId,
            requestId: 'req-dup-2',
            idempotencyKey: 'dup-key',
          });
        } catch (error) {
          conflict = error;
        }
      });
      expect(isAssistantTurnIdempotencyConflict(conflict)).toBe(true);
      const replay = await app.request('/api/ai/assistant', {
        method: 'POST',
        headers: { ...headers, Cookie: cookie, 'Idempotency-Key': 'dup-key' },
        body: JSON.stringify({ message: 'Who is owed money?' }),
      });
      const status = assistantTurnStatusSchema.parse(await replay.json());
      expect(status.status).toBe('running');
      expect(replay.status).toBe(200);
    });
  });
});
