import { describe, expect, it } from 'vitest';
import type { AssistantTurnResponse } from '@ledgercraft/contracts';
import { assistantTurnResponseSchema } from '@ledgercraft/contracts';
import { eq } from 'drizzle-orm';
import { beforeAll } from 'vitest';
import { conversationMessages } from '../../db/schema/conversations';
import { assertLocalDatabaseReachable } from '../../test/harness';
import type { AssistantModel } from './assistant.config';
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
        'text.delta',
        'turn.completed',
      ]);
      expect(events.map((event) => event.sequence)).toEqual([1, 2, 3, 4, 5, 6, 7]);
      expect(events[1]).toEqual({ sequence: 2, type: 'tool.started', name: 'list_outstanding' });
      expect(events[3]).toEqual({ sequence: 4, type: 'tool.started', name: 'search_customers' });
      expect(JSON.stringify(events[1])).not.toContain('query');
      expect(JSON.stringify(events[3])).not.toContain('Sarah');
      expect(events[5]).toMatchObject({ type: 'text.delta', text: 'Checking the books for Sarah.' });

      const completed = events[6] as { conversationId: string; parts: AssistantTurnResponse['parts'] };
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
});
