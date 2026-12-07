import { beforeAll, describe, expect, it } from 'vitest';
import { assertLocalDatabaseReachable } from '../../test/harness';
import { ASSISTANT_DEFAULTS, resolveAssistantTurnBudget, type AssistantModel } from './assistant.config';
import { assistantToolCallKey, dedupeAssistantParts, isExpenseRequest } from './assistant.loop';
import { assistantRows, withAssistantClient } from './assistant.turn.fixture';

describe('assistant turn budget', () => {
  it('defaults to 30 seconds and keeps a shorter configured timeout', () => {
    expect(ASSISTANT_DEFAULTS.timeoutMs).toBe(30_000);
    expect(resolveAssistantTurnBudget(undefined).timeoutMs).toBe(30_000);
    expect(resolveAssistantTurnBudget({ timeoutMs: 20_000 }).timeoutMs).toBe(20_000);
    expect(resolveAssistantTurnBudget({ timeoutMs: 45_000 }).timeoutMs).toBe(30_000);
  });

  it('caps a turn at four model steps', () => {
    expect(ASSISTANT_DEFAULTS.maxSteps).toBe(4);
    expect(resolveAssistantTurnBudget({ maxSteps: 6 }).maxSteps).toBe(4);
    expect(resolveAssistantTurnBudget({ maxSteps: 2 }).maxSteps).toBe(2);
  });
});

describe('assistant expense intent', () => {
  it('treats an expense request as an expense and leaves invoice prompts alone', () => {
    expect(isExpenseRequest('Add a $45 fuel expense')).toBe(true);
    expect(isExpenseRequest('ADD AN EXPENSE for fuel')).toBe(true);
    expect(isExpenseRequest('Invoice Sarah for 3 hours at $100 including GST, due 2026-11-13')).toBe(false);
    expect(isExpenseRequest('invoice Sarah for expenses incurred')).toBe(false);
    expect(isExpenseRequest('Invoice Expenses Inc for 2 hours at $100')).toBe(false);
    expect(isExpenseRequest('Quote Sarah for reimbursable expenses')).toBe(false);
    expect(isExpenseRequest('Who owes me money?')).toBe(false);
    expect(isExpenseRequest('The inexpensive filter')).toBe(false);
  });
});

describe('assistant repeated tool results', () => {
  it('keeps the first copy of identical parts', () => {
    const text = { type: 'text' as const, text: 'No outstanding invoices.' };
    const link = { type: 'link' as const, href: '/invoices', label: 'Invoices' };
    const picks = {
      type: 'quick_picks' as const,
      field: 'customerId' as const,
      prompt: 'Which customer?',
      options: [{ id: '8c0b6a6e-3e3a-4f0e-9a1c-6d5b4a3c2d1e', label: 'Sarah Chen' }],
    };
    expect(dedupeAssistantParts([text, link, text, link, picks, picks])).toEqual([text, link, picks]);
  });

  it('treats the same tool arguments as one call regardless of key order', () => {
    expect(assistantToolCallKey('search_customers', { query: 'Sarah', extra: '1' }))
      .toBe(assistantToolCallKey('search_customers', { extra: '1', query: 'Sarah' }));
    expect(assistantToolCallKey('list_outstanding', {}))
      .not.toBe(assistantToolCallKey('search_customers', {}));
    expect(assistantToolCallKey('search_customers', { query: 'Sarah' }))
      .not.toBe(assistantToolCallKey('search_customers', { query: 'Jones' }));
  });
});

const outstandingParts = [
  { type: 'text', text: 'No outstanding invoices.' },
  { type: 'link', href: '/invoices', label: 'Invoices' },
];

function replyModel(calls: { n: number }, seen: string[][]): AssistantModel {
  return {
    async complete({ messages }) {
      calls.n += 1;
      seen.push(messages.filter((message) => message.role === 'user').map((message) => message.content));
      if (messages.some((message) => message.role === 'tool')) {
        return { text: 'No outstanding invoices.', toolCalls: [], inputTokens: 4, outputTokens: 2 };
      }
      return {
        toolCalls: [{ id: 'call_1', name: 'list_outstanding', arguments: {} }],
        inputTokens: 4,
        outputTokens: 2,
      };
    },
  };
}

describe('assistant turn idempotency', () => {
  beforeAll(async () => { await assertLocalDatabaseReachable(); });

  it('replays a completed turn for the same Idempotency-Key without a second model call', () => {
    const calls = { n: 0 };
    const seen: string[][] = [];
    return withAssistantClient({ model: replyModel(calls, seen) }, async ({ post, db }) => {
      const body = { message: 'Who owes me money?' };
      const first = await post(body, 'turn-replay-1');
      expect(first.status).toBe(200);
      expect(first.json.parts).toEqual(outstandingParts);
      expect(calls.n).toBe(2);
      const replay = await post(body, 'turn-replay-1');
      expect(replay.status).toBe(200);
      expect(calls.n, 'model calls after replay').toBe(2);
      expect(replay.json).toEqual(first.json);
      expect(seen).toEqual([[body.message], [body.message]]);
      const rows = await assistantRows(db);
      expect(rows.messages.filter((message) => message.role === 'user').map((message) => message.content)).toEqual([body.message]);
      expect(rows.messages.filter((message) => message.role === 'assistant')).toHaveLength(1);
      expect(rows.events.filter((event) => event.action === 'turn')).toHaveLength(1);
      expect(rows.proposals).toEqual([]);
      expect(rows.invoices).toBe(0);
    });
  });

  it('returns 409 IDEMPOTENCY_CONFLICT when the same key is reused with a different body', () => {
    const calls = { n: 0 };
    const seen: string[][] = [];
    return withAssistantClient({ model: replyModel(calls, seen) }, async ({ post, db }) => {
      const first = await post({ message: 'Who owes me money?' }, 'turn-conflict-1');
      expect(first.status).toBe(200);
      const conflict = await post({ message: 'Invoice Sarah for 1 hour' }, 'turn-conflict-1');
      expect(conflict.status).toBe(409);
      expect(conflict.json.error?.code).toBe('IDEMPOTENCY_CONFLICT');
      expect(calls.n, 'model calls after a conflicting replay').toBe(2);
      const rows = await assistantRows(db);
      expect(rows.messages.filter((message) => message.role === 'user')).toHaveLength(1);
      expect(rows.events.filter((event) => event.action === 'turn')).toHaveLength(1);
    });
  });

  it('starts a new turn when Idempotency-Key is omitted', () => {
    const calls = { n: 0 };
    const seen: string[][] = [];
    return withAssistantClient({ model: replyModel(calls, seen) }, async ({ post, db }) => {
      const first = await post({ message: 'Who owes me money?' });
      const second = await post({ message: 'Who owes me money?' });
      expect(first.status).toBe(200);
      expect(second.status).toBe(200);
      expect(calls.n).toBe(4);
      const rows = await assistantRows(db);
      expect(rows.messages.filter((message) => message.role === 'user')).toHaveLength(2);
      expect(rows.messages.filter((message) => message.role === 'assistant')).toHaveLength(2);
      expect(rows.events.filter((event) => event.action === 'turn')).toHaveLength(2);
    });
  });
});
