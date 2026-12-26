import type { AssistantPart, AssistantTurnResponse } from '@ledgercraft/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { assertLocalDatabaseReachable } from '../../test/harness';
import { ASSISTANT_DEFAULTS, resolveAssistantTurnBudget, type AssistantModel } from './assistant.config';
import { arrangeSuggestedReplies, assistantToolCallKey, dedupeAssistantParts } from './assistant.loop';
import { createScriptedAssistantModel } from './assistant.local';
import { isExpenseRequest } from './assistant.shortcuts';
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

describe('assistant suggested replies in a turn', () => {
  const plusGst = { type: 'suggested_replies' as const, replies: [{ label: 'Plus GST', message: 'Plus GST', mode: 'send' as const }] };
  const summary = { type: 'suggested_replies' as const, replies: [{ label: 'Business summary', message: 'Give me a business summary', mode: 'send' as const }] };
  const text = { type: 'text' as const, text: 'Some invoice details are still missing.' };
  const proposal = (status: 'ready' | 'needs_input') => ({
    type: 'proposal' as const,
    proposal: {
      id: '11111111-1111-4111-8111-111111111111',
      kind: 'invoice' as const,
      status,
      customerId: null,
      customerName: null,
      date: '2026-11-09',
      dueDate: null,
      taxInclusive: null,
      taxRate: '15',
      currency: 'NZD',
      notes: null,
      lines: [{ description: 'Labour', quantity: '1', rate: '90.00', unit: null, itemId: null, missing: [] }],
      missing: [],
      totals: null,
      actions: { saveDraft: true as const, send: false as const },
    },
  });

  it('keeps only the latest suggested replies, after everything else', () => {
    expect(arrangeSuggestedReplies([summary, text, plusGst, proposal('needs_input')])).toEqual([text, proposal('needs_input'), plusGst]);
    expect(arrangeSuggestedReplies([text])).toEqual([text]);
  });

  it('drops needs-input replies once the proposal is ready', () => {
    expect(arrangeSuggestedReplies([text, plusGst, proposal('ready')])).toEqual([text, proposal('ready')]);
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
      const body = { message: 'Is anyone late paying me?' };
      const first = await post(body, 'turn-replay-1');
      expect(first.status).toBe(200);
      expect(first.json.parts).toEqual(outstandingParts);
      expect(calls.n).toBe(1);
      const replay = await post(body, 'turn-replay-1');
      expect(replay.status).toBe(200);
      expect(calls.n, 'model calls after replay').toBe(1);
      expect(replay.json).toEqual(first.json);
      expect(seen).toEqual([[body.message]]);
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
      const first = await post({ message: 'Is anyone late paying me?' }, 'turn-conflict-1');
      expect(first.status).toBe(200);
      const conflict = await post({ message: 'Invoice Sarah for 1 hour' }, 'turn-conflict-1');
      expect(conflict.status).toBe(409);
      expect(conflict.json.error?.code).toBe('IDEMPOTENCY_CONFLICT');
      expect(calls.n, 'model calls after a conflicting replay').toBe(1);
      const rows = await assistantRows(db);
      expect(rows.messages.filter((message) => message.role === 'user')).toHaveLength(1);
      expect(rows.events.filter((event) => event.action === 'turn')).toHaveLength(1);
    });
  });

  it('starts a new turn when Idempotency-Key is omitted', () => {
    const calls = { n: 0 };
    const seen: string[][] = [];
    return withAssistantClient({ model: replyModel(calls, seen) }, async ({ post, db }) => {
      const first = await post({ message: 'Is anyone late paying me?' });
      const second = await post({ message: 'Is anyone late paying me?' });
      expect(first.status).toBe(200);
      expect(second.status).toBe(200);
      expect(calls.n).toBe(2);
      const rows = await assistantRows(db);
      expect(rows.messages.filter((message) => message.role === 'user')).toHaveLength(2);
      expect(rows.messages.filter((message) => message.role === 'assistant')).toHaveLength(2);
      expect(rows.events.filter((event) => event.action === 'turn')).toHaveLength(2);
    });
  });
});

type GuidedReply = AssistantTurnResponse & { error?: { code: string; message: string } };
type AssistantApp = Parameters<Parameters<typeof withAssistantClient>[1]>[0]['app'];

function guidedClient(app: AssistantApp, cookie: string) {
  const jsonHeaders = { Origin: 'http://localhost:8080', 'Content-Type': 'application/json', Cookie: cookie };
  let conversationId: string | undefined;
  const call = async (path: string, body: unknown) => {
    const response = await app.request(path, { method: 'POST', headers: jsonHeaders, body: JSON.stringify(body) });
    return { status: response.status, json: await response.json() as unknown };
  };
  const ask = async (message: string): Promise<GuidedReply> => {
    const reply = await call('/api/ai/assistant?parts=new_customer,suggested_replies', conversationId ? { conversationId, message } : { message });
    expect(reply.status, message).toBe(200);
    const json = reply.json as GuidedReply;
    conversationId = json.conversationId;
    return json;
  };
  return { call, ask };
}

function partsOfType<T extends AssistantPart['type']>(reply: GuidedReply, type: T): Array<Extract<AssistantPart, { type: T }>> {
  return reply.parts.filter((part): part is Extract<AssistantPart, { type: T }> => part.type === type);
}

describe('assistant guided invoice flow with the scripted model', () => {
  beforeAll(async () => { await assertLocalDatabaseReachable(); });

  it('walks from a bare request to a ready proposal by taps alone, saving nothing', () => (
    withAssistantClient({ model: createScriptedAssistantModel() }, async ({ app, cookie, db }) => {
      const { call, ask } = guidedClient(app, cookie);
      expect((await call('/api/customers', { name: 'Sarah Chen', email: 'sarah@example.test' })).status).toBe(201);
      expect((await call('/api/items', { name: 'Plumbing', type: 'service', salePrice: '120.00', unit: 'h' })).status).toBe(201);

      const start = await ask('Draft an invoice');
      const [customers] = partsOfType(start, 'quick_picks');
      expect(customers).toMatchObject({
        field: 'customerId',
        prompt: 'Who is this invoice for?',
        options: [{ label: 'Sarah Chen', subtitle: 'sarah@example.test' }],
        allowCustom: { action: 'new_customer', label: '+ New customer' },
      });

      const picked = await ask('Use customer Sarah Chen');
      expect(partsOfType(picked, 'text').map((part) => part.text)).toContain('Found customer **Sarah Chen**.');
      const [items] = partsOfType(picked, 'quick_picks');
      expect(items).toMatchObject({ field: 'itemId', prompt: 'What are you invoicing for?', allowCustom: { action: 'custom_item', label: '+ Custom item' } });
      expect(items.options[0]).toMatchObject({ label: 'Plumbing' });
      expect(items.options[0].subtitle).toMatch(/^\$120(\.00)? \/ h$/);

      const item = await ask('Use item Plumbing');
      const [first] = partsOfType(item, 'proposal');
      expect(first.proposal).toMatchObject({ status: 'needs_input', customerName: 'Sarah Chen', taxInclusive: null });
      expect(first.proposal.lines[0]).toMatchObject({ description: 'Plumbing', itemId: items.options[0].id });
      expect(first.proposal.lines[0].rate).toMatch(/^120(\.00)?$/);
      expect(item.parts.at(-1)).toEqual({
        type: 'suggested_replies',
        replies: [{ label: 'Plus GST', message: 'Plus GST', mode: 'send' }, { label: 'Including GST', message: 'Including GST', mode: 'send' }],
      });

      const taxed = await ask('Plus GST');
      const [second] = partsOfType(taxed, 'proposal');
      expect(second.proposal).toMatchObject({ status: 'needs_input', taxInclusive: false, missing: ['dueDate'] });
      expect(taxed.parts.at(-1)).toMatchObject({ type: 'suggested_replies', replies: [{ message: 'Due in 7 days' }, { message: 'Due in 14 days' }, { message: 'Due Friday' }] });

      const due = await ask('Due in 7 days');
      const [ready] = partsOfType(due, 'proposal');
      const expectedDue = new Date(Date.parse(`${ready.proposal.date}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);
      expect(ready.proposal).toMatchObject({ status: 'ready', customerName: 'Sarah Chen', taxInclusive: false, dueDate: expectedDue, missing: [] });
      expect(ready.proposal.totals).not.toBeNull();
      expect(partsOfType(due, 'suggested_replies')).toEqual([]);

      const rows = await assistantRows(db);
      expect(rows.invoices).toBe(0);
      expect(rows.journals).toBe(0);
    })
  ));

  it('offers the add-customer card to a business with no customers, and plain text to older apps', () => (
    withAssistantClient({ model: createScriptedAssistantModel() }, async ({ app, cookie, post }) => {
      const { ask } = guidedClient(app, cookie);
      const reply = await ask('Draft an invoice');
      expect(reply.parts).toEqual([{ type: 'new_customer', name: '' }]);
      const older = await post({ message: 'Draft an invoice' });
      expect(older.json.parts).toEqual([{ type: 'text', text: "You don't have any customers yet. Add one under Customers, then ask again." }]);
    })
  ));

  it('offers to add an unknown customer with a way back to the picker, without creating one', () => (
    withAssistantClient({ model: createScriptedAssistantModel() }, async ({ app, cookie, db }) => {
      const { ask } = guidedClient(app, cookie);
      const reply = await ask('Invoice Mike Ross');
      expect(reply.parts).toEqual([
        { type: 'new_customer', name: 'Mike Ross' },
        { type: 'suggested_replies', replies: [{ label: 'Pick existing customer', message: 'Pick an existing customer', mode: 'send' }] },
      ]);
      const rows = await assistantRows(db);
      expect(rows.invoices).toBe(0);
    })
  ));
});
