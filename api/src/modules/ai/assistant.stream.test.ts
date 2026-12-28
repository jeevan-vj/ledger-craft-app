import { describe, expect, it } from 'vitest';
import type { AssistantTurnResponse } from '@ledgercraft/contracts';
import { assistantTurnResponseSchema } from '@ledgercraft/contracts';
import { eq } from 'drizzle-orm';
import { beforeAll } from 'vitest';
import { assistantTurns } from '../../db/schema/assistant-turns';
import { conversationMessages } from '../../db/schema/conversations';
import { apiError } from '../../http-error';
import { assertLocalDatabaseReachable } from '../../test/harness';
import type { AssistantModel } from './assistant.config';
import { completeAssistantForUser } from './assistant.service';
import { assistantRows, withAssistantClient } from './assistant.turn.fixture';

const STREAM = { Accept: 'text/event-stream' };

function twoToolModel(): AssistantModel {
  let calls = 0;
  return {
    async complete() {
      calls += 1;
      if ((calls - 1) % 2 === 1) return { text: '', toolCalls: [], inputTokens: 1, outputTokens: 1 };
      return {
        text: 'Checking the books for Sarah.',
        toolCalls: [
          { id: 'call-outstanding', name: 'list_outstanding', arguments: {} },
          { id: 'call-customers', name: 'search_customers', arguments: { query: 'Sarah' } },
        ],
        inputTokens: 12,
        outputTokens: 8,
      };
    },
  };
}

function timeoutOnAbortModel(): AssistantModel {
  return {
    async complete({ signal }) {
      return await new Promise<never>((_, reject) => {
        const fail = () => reject(apiError(504, 'ASSISTANT_TIMEOUT', 'The assistant took too long. Nothing was saved. Use Invoices to continue.'));
        if (signal.aborted) fail();
        else signal.addEventListener('abort', fail, { once: true });
      });
    },
  };
}

function proposalModel(customerId: string): AssistantModel {
  let calls = 0;
  return {
    async complete() {
      calls += 1;
      if (calls > 1) return { text: 'Review this invoice.', toolCalls: [], inputTokens: 1, outputTokens: 1 };
      return {
        text: 'Review this invoice.',
        toolCalls: [{
          id: 'call-proposal',
          name: 'prepare_invoice_proposal',
          arguments: {
            customerId,
            dueDate: '2026-11-13',
            taxInclusive: true,
            lines: [{ description: 'Plumbing', quantity: '1', rate: '100.00' }],
          },
        }],
        inputTokens: 8,
        outputTokens: 6,
      };
    },
  };
}

function hangingModel(): AssistantModel {
  return {
    async complete({ signal }) {
      await new Promise<void>((_, reject) => {
        const timer = setTimeout(() => reject(new Error('still running')), 30_000);
        signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
      });
      return { text: 'should not be used', toolCalls: [], inputTokens: 0, outputTokens: 0 };
    },
  };
}

function parseSse(body: string): Array<Record<string, unknown>> {
  return body.split(/\r?\n\r?\n/).flatMap((block) => {
    const data = block.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('\n');
    if (!data) return [];
    return [JSON.parse(data) as Record<string, unknown>];
  });
}

describe('assistant event stream', () => {
  beforeAll(async () => { await assertLocalDatabaseReachable(); });

  it('streams tool and text events in order and finishes with the same parts as JSON', async () => {
    await withAssistantClient({ model: twoToolModel() }, async ({ app, cookie, post }) => {
      const headers = { Origin: 'http://localhost:8080', 'Content-Type': 'application/json', Cookie: cookie };
      const sarah = await app.request('/api/customers', {
        method: 'POST', headers, body: JSON.stringify({ name: 'Sarah Plumbing', email: `sarah-${crypto.randomUUID()}@example.test` }),
      });
      const electrical = await app.request('/api/customers', {
        method: 'POST', headers, body: JSON.stringify({ name: 'Sarah Electrical', email: `power-${crypto.randomUUID()}@example.test` }),
      });
      expect(sarah.status).toBe(201);
      expect(electrical.status).toBe(201);

      const streamed = await app.request('/api/ai/assistant', {
        method: 'POST',
        headers: { ...headers, ...STREAM },
        body: JSON.stringify({ message: 'Who is owed money, and which Sarah?' }),
      });
      expect(streamed.headers.get('content-type') ?? '').toContain('text/event-stream');
      const events = parseSse(await streamed.text());
      expect(events.map((event) => event.type)).toEqual([
        'turn.started',
        'tool.started',
        'tool.result',
        'tool.started',
        'tool.result',
        'turn.completed',
      ]);
      expect(events.map((event) => event.sequence)).toEqual([1, 2, 3, 4, 5, 6]);
      expect(events[1]).toEqual({ sequence: 2, type: 'tool.started', name: 'list_outstanding' });
      expect(events[3]).toEqual({ sequence: 4, type: 'tool.started', name: 'search_customers' });
      expect(JSON.stringify(events[1])).not.toContain('query');
      expect(JSON.stringify(events[3])).not.toContain('Sarah');
      expect(events.some((event) => event.type === 'text.delta')).toBe(false);

      const completed = events[5] as { conversationId: string; parts: AssistantTurnResponse['parts'] };
      const json = await post({ message: 'Who is owed money, and which Sarah?', conversationId: completed.conversationId });
      expect(json.status).toBe(200);
      const parsed = assistantTurnResponseSchema.parse(json.json);
      expect(completed.parts).toEqual(parsed.parts);
      expect(completed.conversationId).toBe(parsed.conversationId);
      expect(parsed.parts.some((part) => part.type === 'text' && part.text === 'No outstanding invoices.')).toBe(true);
      expect(parsed.parts.some((part) => part.type === 'quick_picks')).toBe(true);
      expect(parsed.parts.some((part) => part.type === 'text' && part.text === 'Checking the books for Sarah.')).toBe(false);
    });
  });

  it('keeps the JSON contract when the client does not ask for an event stream', async () => {
    await withAssistantClient({ model: twoToolModel() }, async ({ app, cookie }) => {
      const response = await app.request('/api/ai/assistant', {
        method: 'POST',
        headers: { Origin: 'http://localhost:8080', 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ message: 'Who is owed money?' }),
      });
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type') ?? '').toContain('application/json');
      expect(response.headers.get('content-type') ?? '').not.toContain('text/event-stream');
      const body = assistantTurnResponseSchema.parse(await response.json());
      expect(body.parts.some((part) => part.type === 'text' && part.text === 'No outstanding invoices.')).toBe(true);
    });
  });

  it('ends a timed-out stream with ASSISTANT_TIMEOUT and writes no invoice or proposal', async () => {
    await withAssistantClient({ model: hangingModel(), timeoutMs: 200 }, async ({ app, db, cookie }) => {
      const response = await app.request('/api/ai/assistant', {
        method: 'POST',
        headers: { Origin: 'http://localhost:8080', 'Content-Type': 'application/json', Cookie: cookie, ...STREAM },
        body: JSON.stringify({ message: 'Invoice Sarah for plumbing' }),
      });
      expect(response.headers.get('content-type') ?? '').toContain('text/event-stream');
      const events = parseSse(await response.text());
      const failed = events.at(-1);
      expect(failed).toMatchObject({ type: 'turn.failed', code: 'ASSISTANT_TIMEOUT' });
      expect(events.map((event) => event.sequence)).toEqual(events.map((_, index) => index + 1));
      const rows = await assistantRows(db);
      expect(rows.invoices).toBe(0);
      expect(rows.proposals).toHaveLength(0);
      expect(rows.journals).toBe(0);
      const messages = await db.select().from(conversationMessages).where(eq(conversationMessages.role, 'assistant'));
      expect(messages).toHaveLength(0);
    });
  });

  it('ends the turn straight away when something unexpected breaks, without the details', async () => {
    const saved = { proposal: process.env.ASSISTANT_PROPOSAL_SECRET, auth: process.env.BETTER_AUTH_SECRET };
    await withAssistantClient({ model: { async complete() { throw new Error('unused'); } } }, async ({ app, db, cookie }) => {
      const headers = { Origin: 'http://localhost:8080', 'Content-Type': 'application/json', Cookie: cookie };
      await app.request('/api/customers', { method: 'POST', headers, body: JSON.stringify({ name: 'Sarah Chen', email: 'sarah@example.test' }) });
      await app.request('/api/items', { method: 'POST', headers, body: JSON.stringify({ name: 'Plumbing', type: 'service', salePrice: '95' }) });
      const ask = async (message: string, conversationId?: string) => parseSse(await (await app.request('/api/ai/assistant?parts=suggested_replies,action_cards', {
        method: 'POST', headers: { ...headers, ...STREAM }, body: JSON.stringify({ message, ...(conversationId ? { conversationId } : {}) }),
      })).text());
      const first = (await ask('Draft an invoice')).at(-1);
      expect(first?.type).toBe('turn.completed');
      const conversationId = (first as { conversationId: string }).conversationId;
      expect((await ask('Use customer Sarah Chen', conversationId)).at(-1)?.type).toBe('turn.completed');
      // Signing the proposal fails after the tools have run.
      delete process.env.ASSISTANT_PROPOSAL_SECRET;
      Reflect.deleteProperty(process.env, 'BETTER_AUTH_SECRET');
      try {
        const failed = (await ask('Use item Plumbing', conversationId)).find((event) => event.type === 'turn.failed');
        expect(failed).toMatchObject({ code: 'ASSISTANT_FAILED', message: expect.stringContaining('Nothing was saved'), conversationId });
        expect(JSON.stringify(failed)).not.toContain('configured');
      } finally {
        if (saved.proposal !== undefined) process.env.ASSISTANT_PROPOSAL_SECRET = saved.proposal;
        if (saved.auth !== undefined) process.env.BETTER_AUTH_SECRET = saved.auth;
      }
      const statuses = (await db.select().from(assistantTurns)).map((turn) => turn.status);
      expect(statuses.sort()).toEqual(['completed', 'completed', 'failed']);
    });
  });

  it('finishes the turn after the client disconnects', async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const model: AssistantModel = {
      async complete() {
        await held;
        return { text: 'Noted.', toolCalls: [], inputTokens: 1, outputTokens: 1 };
      },
    };
    await withAssistantClient({ model, timeoutMs: 5_000 }, async ({ app, db, cookie }) => {
      const controller = new AbortController();
      const pending = Promise.resolve(app.fetch(new Request('http://localhost:8080/api/ai/assistant', {
        method: 'POST',
        signal: controller.signal,
        headers: { Origin: 'http://localhost:8080', 'Content-Type': 'application/json', Cookie: cookie, ...STREAM },
        body: JSON.stringify({ message: 'Who is owed money?' }),
      })));
      await new Promise((resolve) => setTimeout(resolve, 40));
      controller.abort();
      await pending.catch(() => undefined);
      release();
      let turnId = '';
      for (let attempt = 0; attempt < 40 && !turnId; attempt += 1) {
        const rows = await db.select().from(assistantTurns);
        const completed = rows.find((row) => row.status === 'completed');
        if (completed) turnId = completed.id;
        else await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(turnId).toMatch(/^[0-9a-f-]{36}$/i);
      const status = await app.request(`/api/ai/assistant/turns/${turnId}`, { headers: { Cookie: cookie } });
      expect(status.status).toBe(200);
      const body = await status.json() as { status: string; parts: Array<{ type: string; text?: string }> };
      expect(body.status).toBe('completed');
      expect(body.parts.some((part) => part.type === 'text')).toBe(true);
      const rows = await assistantRows(db);
      expect(rows.invoices).toBe(0);
      expect(rows.proposals).toHaveLength(0);
      expect(rows.events.some((event) => event.outcome === 'timeout')).toBe(false);
    });
  });

  it('emits a proposal only after the proposal row is stored', async () => {
    await withAssistantClient({ model: timeoutOnAbortModel() }, async ({ app, db, cookie }) => {
      const me = await app.request('/api/me', { headers: { Cookie: cookie } });
      expect(me.status).toBe(200);
      const userId = (await me.json() as { user: { id: string } }).user.id;
      const created = await app.request('/api/customers', {
        method: 'POST',
        headers: { Origin: 'http://localhost:8080', 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ name: 'Sarah Plumbing', email: `sarah-${crypto.randomUUID()}@example.test` }),
      });
      expect(created.status).toBe(201);
      const customerId = (await created.json() as { id: string }).id;
      let textBeforeStore = false;
      let proposalAfterStore = false;
      await completeAssistantForUser(
        db,
        userId,
        { message: 'Invoice Sarah for plumbing' },
        {
          model: proposalModel(customerId),
          now: new Date('2026-11-09T01:00:00.000Z'),
          timeoutMs: 2_000,
          limits: { dailyMessages: 100, perMinute: 100, dailyCostUsd: '50.00' },
        },
        { email: 'unavailable', ai: 'unavailable', stripe: 'unavailable', assistant: 'available' },
        'req-proposal-stream',
        undefined,
        undefined,
        undefined,
        async (event) => {
          if (event.type !== 'tool.result') return;
          const rows = await assistantRows(db);
          const hasProposal = event.parts.some((part) => part.type === 'proposal');
          if (hasProposal) {
            expect(rows.proposals.length).toBeGreaterThan(0);
            proposalAfterStore = true;
          } else if (rows.proposals.length === 0) {
            textBeforeStore = true;
          }
        },
      );
      expect(textBeforeStore).toBe(true);
      expect(proposalAfterStore).toBe(true);
    });
  });
});
