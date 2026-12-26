import { assistantCardKey, assistantReminderHtml, assistantTurnResponseSchema, type AssistantCard, type AssistantPart, type AssistantTurnResponse } from '@ledgercraft/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import type { createApp } from '../../app';
import { assertLocalDatabaseReachable } from '../../test/harness';
import type { AssistantModel, AssistantModelMessage, AssistantModelTurn } from './assistant.config';
import { createScriptedAssistantModel } from './assistant.local';
import { assistantRows, withAssistantClient } from './assistant.turn.fixture';

/**
 * Whole conversations an owner would have, checked end to end against the real API and database.
 * `noModel` fails the test when a tap reaches the model: a tap must never cost a model call or be misread.
 * The clock is Monday 9 November 2026 in Auckland.
 */
const PARTS = 'parts=new_customer,suggested_replies,action_cards';
const headers = { Origin: 'http://localhost:8080', 'Content-Type': 'application/json' };

const noModel: AssistantModel = { async complete() { throw new Error('A tap must not call the model'); } };
const silentModel: AssistantModel = { async complete() { return { text: 'I think you should call them.', toolCalls: [], inputTokens: 1, outputTokens: 1 }; } };
function stepModel(steps: AssistantModelTurn[]): AssistantModel {
  let index = 0;
  return { async complete() { return steps[index++] ?? { toolCalls: [], inputTokens: 1, outputTokens: 1 }; } };
}
const step = (...calls: Array<[name: string, args: unknown]>): AssistantModelTurn => ({
  toolCalls: calls.map(([name, args], index) => ({ id: `c${index}`, name, arguments: args })), inputTokens: 1, outputTokens: 1,
});

type PartOf<T extends AssistantPart['type']> = Extract<AssistantPart, { type: T }>;
const partsOf = <T extends AssistantPart['type']>(reply: AssistantTurnResponse, type: T) => reply.parts.filter((part): part is PartOf<T> => part.type === type);
const cardsOf = <K extends AssistantCard['kind']>(reply: AssistantTurnResponse, kind: K) => partsOf(reply, 'card')
  .flatMap((part) => (part.card.kind === kind ? [{ id: part.id, card: part.card as Extract<AssistantCard, { kind: K }> }] : []));
const textOf = (reply: AssistantTurnResponse) => partsOf(reply, 'text').map((part) => part.text).join('\n');

type Client = Awaited<ReturnType<typeof clientOf>>;

async function clientOf(app: ReturnType<typeof createApp>, cookie: string, db: Parameters<typeof assistantRows>[0]) {
  const call = async (path: string, method = 'GET', body?: unknown, key?: string) => {
    const response = await app.request(path, {
      method,
      headers: { ...headers, Cookie: cookie, ...(key ? { 'Idempotency-Key': key } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const raw = await response.text();
    return { status: response.status, json: (raw ? JSON.parse(raw) : {}) as Record<string, never> & { id: string; [key: string]: unknown } };
  };
  let conversationId: string | undefined;
  const say = async (message: string, pickedCustomerId?: string) => {
    const { status, json } = await call(`/api/ai/assistant?${PARTS}`, 'POST', { message, ...(conversationId ? { conversationId } : {}), ...(pickedCustomerId ? { pickedCustomerId } : {}) });
    expect(status, `${message}: ${JSON.stringify(json)}`).toBe(200);
    // Strict parse: every reply must be one the clients can show, and must leave something to do or read.
    const reply = assistantTurnResponseSchema.parse(json);
    conversationId = reply.conversationId;
    return reply;
  };
  /** Sends exactly what the app sends for a tapped chip, and only if that chip is on screen. */
  const tap = async (reply: AssistantTurnResponse, label: string | RegExp) => {
    const chips = partsOf(reply, 'suggested_replies').flatMap((part) => part.replies);
    const chip = chips.find((item) => (typeof label === 'string' ? item.label === label : label.test(item.label)));
    expect(chip, `no chip ${String(label)} in ${JSON.stringify(chips.map((item) => item.label))}`).toBeDefined();
    expect(chip!.mode ?? 'prefill').toBe('send');
    return say(chip!.message);
  };
  const pick = async (reply: AssistantTurnResponse, label: string, subtitle?: string) => {
    const [picker] = partsOf(reply, 'quick_picks');
    const rows = picker.options.filter((option) => option.label === label && (!subtitle || option.subtitle === subtitle));
    expect(rows, JSON.stringify(picker.options)).toHaveLength(1);
    const shared = picker.options.filter((option) => option.label === label).length > 1;
    return say(`Use ${picker.field === 'customerId' ? 'customer' : 'item'} ${label}${shared ? ` (${rows[0].subtitle})` : ''}`);
  };
  const customer = async (name: string, email = `${name.toLowerCase().replace(/\W+/g, '.')}@example.test`) => (await call('/api/customers', 'POST', { name, email })).json.id;
  const item = async (name: string, salePrice: string | null, unit = 'h') => (await call('/api/items', 'POST', { name, type: 'service', ...(salePrice ? { salePrice } : {}), unit })).json.id;
  const invoice = async (customerId: string, rate: string, options: { date?: string; dueDate?: string; status?: string; items?: unknown[]; extra?: object } = {}) => {
    const created = await call('/api/invoices', 'POST', {
      customerId, date: options.date ?? '2026-10-01', dueDate: options.dueDate ?? '2026-10-20', status: 'draft',
      taxInclusive: false, taxRate: '15', items: options.items ?? [{ description: 'Plumbing', quantity: '1', rate, unit: 'h', taxCode: 'standard_15' }], ...options.extra,
    });
    expect(created.status, JSON.stringify(created.json)).toBe(201);
    if (options.status !== 'draft') expect((await call(`/api/invoices/${created.json.id}`, 'PATCH', { status: 'sent' })).status).toBe(200);
    return created.json as unknown as { id: string; invoiceNumber: string; balanceDue: string; total: string };
  };
  return { call, say, tap, pick, customer, item, invoice, conversation: () => conversationId!, restart: () => { conversationId = undefined; }, rows: () => assistantRows(db) };
}

function scenario(model: AssistantModel, run: (client: Client) => Promise<void>) {
  return withAssistantClient({ model }, async ({ app, cookie, db }) => run(await clientOf(app, cookie, db)));
}

describe('assistant scenarios: tapping only', () => {
  beforeAll(async () => { await assertLocalDatabaseReachable(); });

  it('drafts, prices and saves an invoice without a typed word or a model call', () => scenario(noModel, async (c) => {
    await c.customer('Sarah Chen');
    await c.item('Plumbing', '120.00');
    const start = await c.say('Draft an invoice');
    const items = await c.pick(start, 'Sarah Chen');
    expect(partsOf(items, 'quick_picks')[0]).toMatchObject({ field: 'itemId', prompt: 'What are you invoicing for?' });
    const gst = await c.pick(items, 'Plumbing');
    expect(textOf(gst)).toBe('Is the price plus GST, or does it include GST?');
    const due = await c.tap(gst, 'Plus GST');
    expect(textOf(due)).toBe('When is it due?');
    const ready = await c.tap(due, 'Due in 14 days');
    const [{ proposal }] = partsOf(ready, 'proposal');
    expect(proposal).toMatchObject({ kind: 'invoice', status: 'ready', dueDate: '2026-11-23', totals: { subtotal: '120.00', taxAmount: '18.00', total: '138.00' } });
    expect((await c.rows()).invoices).toBe(0);
    const saved = await c.call('/api/ai/assistant/drafts', 'POST', { conversationId: c.conversation(), proposalId: proposal.id });
    expect(saved).toMatchObject({ status: 201, json: { status: 'draft', total: '138.00' } });
    expect(await c.rows()).toMatchObject({ invoices: 1, journals: 0 });
  }));

  it('drafts and saves a quote, filling in how long it is valid', () => scenario(noModel, async (c) => {
    await c.customer('Sarah Chen');
    await c.item('Painting', '60.00');
    const start = await c.say('Draft a quote');
    expect(partsOf(start, 'quick_picks')[0].prompt).toBe('Who is this quote for?');
    const items = await c.pick(start, 'Sarah Chen');
    expect(partsOf(items, 'quick_picks')[0].prompt).toBe('What are you quoting for?');
    const gst = await c.pick(items, 'Painting');
    const ready = await c.tap(gst, 'Including GST');
    const [{ proposal }] = partsOf(ready, 'proposal');
    expect(proposal).toMatchObject({ kind: 'quote', status: 'ready', dueDate: '2026-12-09', totals: { total: '60.00' } });
    const body = { conversationId: c.conversation(), proposalId: proposal.id };
    const saved = await c.call('/api/ai/assistant/drafts', 'POST', body, 'quote-save-1');
    expect(saved).toMatchObject({ status: 201, json: { status: 'draft', total: '60.00', expiryDate: '2026-12-09' } });
    expect(saved.json.quoteNumber).toBeTruthy();
    // A repeat with the same key, and one with none, both return the same quote.
    expect((await c.call('/api/ai/assistant/drafts', 'POST', body, 'quote-save-1')).json.id).toBe(saved.json.id);
    expect((await c.call('/api/ai/assistant/drafts', 'POST', body)).json.id).toBe(saved.json.id);
    expect((await c.call('/api/quotes')).json.quotes).toHaveLength(1);
    expect(await c.rows()).toMatchObject({ invoices: 0, journals: 0 });
  }));

  it('keeps two customers with one name apart', () => scenario(noModel, async (c) => {
    await c.customer('Sarah Chen', 'north@example.test');
    const south = await c.customer('Sarah Chen', 'south@example.test');
    await c.item('Plumbing', '120.00');
    const items = await c.pick(await c.say('Draft an invoice'), 'Sarah Chen', 'south@example.test');
    const gst = await c.pick(items, 'Plumbing');
    expect(partsOf(gst, 'proposal')[0].proposal.customerId).toBe(south);
  }));

  it('picks a customer whose whole name is part of another name', () => scenario(noModel, async (c) => {
    const sarah = await c.customer('Sarah');
    await c.customer('Sarah Chen');
    await c.item('Plumbing', '120.00');
    const items = await c.pick(await c.say('Draft an invoice'), 'Sarah');
    const gst = await c.pick(items, 'Plumbing');
    expect(partsOf(gst, 'proposal')[0].proposal.customerId).toBe(sarah);
  }));

  it('chases an overdue invoice from the starters, and emails nothing by itself', () => scenario(noModel, async (c) => {
    const sarah = await c.customer('Sarah Chen');
    await c.invoice(sarah, '100');
    await c.invoice(sarah, '50', { dueDate: '2026-12-01' });
    const starters = (await c.call('/api/ai/assistant/starters')).json as unknown as { replies: Array<{ label: string; message: string }> };
    expect(starters.replies[0]).toMatchObject({ label: 'Remind 1 overdue' });
    expect(starters.replies.length).toBeLessThanOrEqual(6);
    const reply = await c.say(starters.replies[0].message);
    const cards = cardsOf(reply, 'reminder');
    expect(cards).toHaveLength(1);
    expect(cards[0].card).toMatchObject({ customerName: 'Sarah Chen', customerEmail: 'sarah.chen@example.test', balanceDue: '115.00', dueDate: '2026-10-20', daysOverdue: 20 });
    expect(cards[0].card.message).toContain('$115.00 was due on 20 Oct 2026');
    expect(cards[0].card.message).toContain('Kauri Plumbing');
  }));

  it('records a payment from "who owes me", once, however often it is tapped', () => scenario(noModel, async (c) => {
    const sarah = await c.customer('Sarah Chen');
    const mike = await c.customer('Mike Ross');
    const first = await c.invoice(sarah, '100');
    await c.invoice(mike, '50');
    const owes = await c.say('Who owes me money?');
    const which = await c.tap(owes, 'Record a payment');
    expect(textOf(which)).toBe('Which invoice was paid?');
    const reply = await c.tap(which, /Sarah Chen/);
    const [{ id, card }] = cardsOf(reply, 'payment');
    expect(card).toMatchObject({ invoiceId: first.id, amount: '115.00', balanceDue: '115.00', date: '2026-11-09' });
    const before = await c.rows();
    const body = { invoiceId: card.invoiceId, amount: card.amount, paymentDate: card.date, paymentMethod: 'bank_transfer' };
    const paid = await c.call('/api/payments', 'POST', body, assistantCardKey(id));
    expect(paid.status, JSON.stringify(paid.json)).toBe(201);
    expect((await c.call('/api/payments', 'POST', body, assistantCardKey(id))).status).toBe(201);
    expect((await c.call(`/api/invoices/${first.id}`)).json).toMatchObject({ balanceDue: '0.00' });
    expect((await c.rows()).journals).toBe(before.journals + 1);
  }));

  it('opens a draft to send, straight away when there is only one', () => scenario(noModel, async (c) => {
    const sarah = await c.customer('Sarah Chen');
    const draft = await c.invoice(sarah, '100', { status: 'draft' });
    expect(cardsOf(await c.say('Show my draft invoices'), 'invoice')[0].card.invoiceId).toBe(draft.id);
    const second = await c.invoice(sarah, '70', { status: 'draft' });
    const list = await c.say('Show my draft invoices');
    expect(cardsOf(await c.tap(list, new RegExp(second.invoiceNumber)), 'invoice')[0].card.invoiceId).toBe(second.id);
  }));

  it('repeats the last invoice with the same lines, GST and terms, dated today', () => scenario(noModel, async (c) => {
    const sarah = await c.customer('Sarah Chen');
    await c.customer('Mike Ross');
    await c.invoice(sarah, '1', { date: '2026-09-01', dueDate: '2026-09-15' });
    await c.invoice(sarah, '95', { date: '2026-10-01', dueDate: '2026-10-15', items: [
      { description: 'Plumbing', quantity: '2', rate: '95', unit: 'h', taxCode: 'standard_15' },
      { description: 'Callout', quantity: '1', rate: '40', unit: 'ea', taxCode: 'standard_15' },
    ] });
    const reply = await c.say('Repeat the last invoice for Sarah Chen');
    const [{ proposal }] = partsOf(reply, 'proposal');
    expect(proposal).toMatchObject({ status: 'ready', date: '2026-11-09', dueDate: '2026-11-23', totals: { subtotal: '230.00', taxAmount: '34.50', total: '264.50' } });
    expect(proposal.lines).toHaveLength(2);
  }));

  it('does not quietly drop a discount or a zero-rated line when repeating', () => scenario(noModel, async (c) => {
    const sarah = await c.customer('Sarah Chen');
    await c.invoice(sarah, '100', { extra: { discountType: 'fixed', discount: '10' } });
    expect(textOf(await c.say('Repeat the last invoice for Sarah Chen'))).toContain('discount and extra charges were not copied');
    await c.invoice(sarah, '100', { date: '2026-10-05', items: [{ description: 'Export', quantity: '1', rate: '100', taxCode: 'zero_rated', taxes: [{ id: 'gst', name: 'GST', rate: '0' }] }] });
    const reply = await c.say('Repeat the last invoice for Sarah Chen');
    expect(partsOf(reply, 'proposal')).toEqual([]);
    expect(partsOf(reply, 'link')[0].href).toMatch(/^\/invoices\//);
  }));

  it('runs every report follow-up without the model', () => scenario(noModel, async (c) => {
    const reply = await c.say('Show my profit and loss this month');
    for (const label of ['Last month P&L', 'Cash flow', 'GST summary']) {
      expect(partsOf(await c.tap(reply, label), 'suggested_replies')).toHaveLength(1);
    }
  }));

  it('leaves no chip in any first reply that goes nowhere', () => scenario(noModel, async (c) => {
    const sarah = await c.customer('Sarah Chen');
    await c.item('Plumbing', '120.00');
    await c.invoice(sarah, '100');
    const seen = new Set<string>();
    const queue = ['Hi', 'Who owes me money?', 'Give me a business summary'];
    while (queue.length && seen.size < 40) {
      const message = queue.shift()!;
      if (seen.has(message)) continue;
      seen.add(message);
      c.restart();
      const reply = await c.say(message);
      expect(textOf(reply), message).not.toContain("I can't help with that one here");
      for (const part of partsOf(reply, 'suggested_replies')) queue.push(...part.replies.filter((chip) => chip.mode === 'send').map((chip) => chip.message));
    }
    expect(seen.size).toBeGreaterThanOrEqual(8);
  }), 60_000);
});

describe('assistant scenarios: typed requests', () => {
  beforeAll(async () => { await assertLocalDatabaseReachable(); });

  it('asks only for what is missing when the customer is unclear and a price is unknown', () => scenario(createScriptedAssistantModel(), async (c) => {
    await c.customer('Sarah Chen');
    await c.customer('Sarah Jones');
    await c.item('Plumbing', '120.00');
    const who = await c.say('Invoice Sarah for 3h plumbing plus parts, due Friday');
    expect(partsOf(who, 'suggested_replies')).toEqual([]);
    const gst = await c.pick(who, 'Sarah Jones');
    const [{ proposal: pending }] = partsOf(gst, 'proposal');
    expect(pending).toMatchObject({ customerName: 'Sarah Jones', dueDate: '2026-11-13', missing: ['taxInclusive', 'lines.1.rate'] });
    expect(pending.lines.map((line) => [line.description, line.quantity, line.rate])).toEqual([['Plumbing', '3', '120.00'], ['Parts', '1', null]]);
    const price = await c.tap(gst, 'Plus GST');
    expect(textOf(price)).toBe('What do you charge for **Parts**?');
    const ready = await c.say('At $85');
    expect(partsOf(ready, 'proposal')[0].proposal).toMatchObject({ status: 'ready', totals: { subtotal: '445.00', taxAmount: '66.75', total: '511.75' } });
  }));

  it('does not ask which item when the price was already given', () => scenario(createScriptedAssistantModel(), async (c) => {
    await c.customer('Sarah Chen');
    await c.item('Plumbing labour', '120.00');
    await c.item('Painting labour', '60.00');
    const reply = await c.say('Invoice Sarah Chen for 3 hours labour at $95 plus GST, due in 2 weeks');
    expect(partsOf(reply, 'quick_picks')).toEqual([]);
    expect(partsOf(reply, 'proposal')[0].proposal).toMatchObject({ status: 'ready', dueDate: '2026-11-23', totals: { total: '327.75' } });
  }));

  it('quotes in one sentence', () => scenario(createScriptedAssistantModel(), async (c) => {
    await c.customer('Sarah Chen');
    const reply = await c.say('Quote Sarah Chen for 3 hours painting at $60 plus GST');
    expect(partsOf(reply, 'proposal')[0].proposal).toMatchObject({ kind: 'quote', status: 'ready', totals: { total: '207.00' } });
  }));

  it('changes a ready invoice with one more message', () => scenario(createScriptedAssistantModel(), async (c) => {
    await c.customer('Sarah Chen');
    await c.say('Invoice Sarah Chen for 2 hours plumbing at $95 plus GST, due Friday');
    const changed = await c.say('Due end of next month');
    expect(partsOf(changed, 'proposal')[0].proposal).toMatchObject({ status: 'ready', dueDate: '2026-12-31', totals: { total: '218.50' } });
  }));

  it('turns "$45 fuel at BP yesterday" into one pending expense with server GST', () => scenario(silentModel, async (c) => {
    const reply = await c.say('I spent $45 on fuel at BP yesterday');
    const [{ id, card }] = cardsOf(reply, 'expense');
    expect(card).toMatchObject({ description: 'Fuel', amount: '45.00', vendorName: 'BP', date: '2026-11-08', gst: null, gstRate: '15' });
    const body = { description: 'Fuel', amount: '45.00', date: card.date, vendorName: 'BP', categoryId: null, gst: 'included' };
    const saved = await c.call('/api/ai/assistant/expenses', 'POST', body, assistantCardKey(id));
    expect(saved).toMatchObject({ status: 201, json: { status: 'pending', amount: '45.00', taxAmount: '5.87', vendorName: 'BP', expenseDate: '2026-11-08' } });
    expect((await c.call('/api/ai/assistant/expenses', 'POST', body, assistantCardKey(id))).json.id).toBe(saved.json.id);
    expect((await c.call('/api/expenses')).json.expenses).toHaveLength(1);
    expect((await c.rows()).journals).toBe(0);
    expect((await c.call('/api/ai/assistant/expenses', 'POST', { ...body, amount: '-1' })).status).toBe(400);
  }));

  it('works out which invoice "Sarah paid $115" means', () => scenario(silentModel, async (c) => {
    const sarah = await c.customer('Sarah Chen');
    const exact = await c.invoice(sarah, '100');
    await c.invoice(sarah, '50');
    expect(cardsOf(await c.say('Sarah paid $115'), 'payment')[0].card).toMatchObject({ invoiceId: exact.id, amount: '115.00' });
    const part = await c.say('Sarah paid $20 yesterday');
    expect(textOf(part)).toBe('Which invoice was paid?');
    const card = cardsOf(await c.tap(part, new RegExp(exact.invoiceNumber)), 'payment')[0].card;
    expect(card).toMatchObject({ amount: '20.00', date: '2026-11-08' });
  }));

  it('never records more than is owed', () => scenario(silentModel, async (c) => {
    await c.invoice(await c.customer('Sarah Chen'), '100');
    const reply = await c.say('Sarah paid $500');
    expect(textOf(reply)).toContain('more than the $115.00 still owing');
    expect(cardsOf(reply, 'payment')[0].card.amount).toBe('115.00');
  }));

  it('says plainly when there is nothing to chase or record', () => scenario(silentModel, async (c) => {
    const reply = await c.say('Remind Sarah');
    expect(textOf(reply)).toContain("couldn't find an unpaid invoice for **Sarah**");
    expect(partsOf(reply, 'suggested_replies')[0].replies.length).toBeGreaterThan(0);
  }));

  it('does several things in one message', () => scenario(stepModel([step(
    ['prepare_payment', { customerQuery: 'Sarah Chen', amount: null }],
    ['prepare_expense', { description: 'Fuel', amount: '$45', date: 'yesterday', vendor: '' }],
  )]), async (c) => {
    await c.invoice(await c.customer('Sarah Chen'), '100');
    const reply = await c.say('Sarah paid, and I spent $45 on fuel yesterday');
    expect(cardsOf(reply, 'payment')).toHaveLength(1);
    expect(cardsOf(reply, 'expense')[0].card).toMatchObject({ amount: '45.00', vendorName: null });
    expect((await c.rows()).journals).toBe(1);
  }));

  it('moves on to the work when the model only looks the customer up', () => scenario(stepModel([step(['search_customers', { query: 'Sarah' }])]), async (c) => {
    await c.customer('Sarah Chen');
    await c.item('Plumbing', '120.00');
    const reply = await c.say('Invoice Sarah');
    expect(partsOf(reply, 'quick_picks')[0]).toMatchObject({ field: 'itemId' });
  }));

  it('shows a plainly asked report, and never swaps the period for another', () => scenario(silentModel, async (c) => {
    const year = await c.say('Show my GST report for this year');
    expect(textOf(year)).toContain('GST');
    expect(textOf(await c.say('How much profit did I make last month?'))).toContain('Last month');
    expect(textOf(await c.say('What was my profit last quarter?'))).toContain("can't help");
  }));

  it('gives the model each tool result right after the call it answers', () => {
    const steps: AssistantModelMessage[][] = [];
    const model: AssistantModel = {
      async complete({ messages }) {
        steps.push([...messages]);
        return steps.length === 1 ? step(['search_customers', { query: 'Sarah' }]) : { toolCalls: [], inputTokens: 1, outputTokens: 1 };
      },
    };
    return scenario(model, async (c) => {
      await c.customer('Sarah Chen');
      await c.say('Look up Sarah');
      const [call, result] = steps[1].slice(-2);
      expect(call).toMatchObject({ role: 'assistant', toolCalls: [{ name: 'search_customers' }] });
      expect(result).toMatchObject({ role: 'tool', toolCallId: call.toolCalls![0].id });
      expect(result.content).toContain('Sarah Chen');
    });
  });

  it('reminds the model once when it only describes the card', () => {
    let steps = 0;
    const model: AssistantModel = {
      async complete() {
        steps += 1;
        return steps === 1
          ? { text: 'Check this expense. Card expense: Fuel, 46.00.', toolCalls: [], inputTokens: 1, outputTokens: 1 }
          : step(['prepare_expense', { description: 'Fuel', vendor: 'BP', amount: '46', date: 'yesterday' }]);
      },
    };
    return scenario(model, async (c) => {
      expect(cardsOf(await c.say('got fuel at bp yesterday, 46 dollars'), 'expense')[0].card).toMatchObject({ amount: '46.00', vendorName: 'BP', date: '2026-11-08' });
      expect(steps).toBe(2);
    });
  });

  it('prices a line from the list by its name, and drops the question once a newer draft answers it', () => scenario(stepModel([
    step(['prepare_invoice_proposal', { customerQuery: 'Sarah', lines: [{ description: 'Mystery work', quantity: '1' }], taxInclusive: false, dueDate: '2026-11-20' }], ['prepare_invoice_proposal', { customerQuery: 'Sarah', lines: [{ description: 'callout', quantity: '1' }], taxInclusive: false, dueDate: '2026-11-20' }]),
  ]), async (c) => {
    await c.customer('Sarah Chen');
    await c.item('Callout fee', '85.00');
    const reply = await c.say('Bill Sarah for a callout plus GST due on the 20th');
    expect(partsOf(reply, 'proposal')[0].proposal).toMatchObject({ status: 'ready', totals: { total: '97.75' } });
    expect(textOf(reply)).not.toContain('What do you charge');
  }));

  it('keeps the date the owner gave when the model leaves it out', () => scenario(stepModel([
    step(['prepare_expense', { description: 'Fuel', vendor: 'BP', amount: '46' }]),
    step(['prepare_expense', { description: 'Fuel', amount: '46' }], ['prepare_expense', { description: 'Lunch', amount: '20' }]),
  ]), async (c) => {
    expect(cardsOf(await c.say('got fuel at bp yesterday, 46 dollars'), 'expense')[0].card).toMatchObject({ date: '2026-11-08' });
    const two = cardsOf(await c.say('fuel 46 yesterday and lunch 20'), 'expense');
    // Which one was yesterday is not certain, so nothing is filled in.
    expect(two.map((part) => part.card.date)).toEqual(['2026-11-09', '2026-11-09']);
  }));

  it('never lets the model choose between two customers', () => {
    const ids: string[] = [];
    const lines = (quantity: string) => [{ description: 'Plumbing', quantity, rate: '95', unit: 'h' }];
    // This model always guesses Sarah Chen, as the real one did.
    const guess: AssistantModel = {
      async complete({ messages }) {
        return messages.at(-1)?.role === 'tool' ? { toolCalls: [], inputTokens: 1, outputTokens: 1 }
          : step(['prepare_invoice_proposal', { customerId: ids[0], lines: lines('4'), taxInclusive: false, dueDate: '2026-11-23' }]);
      },
    };
    return scenario(guess, async (c) => {
      ids.push(await c.customer('Sarah Chen'), await c.customer('Sarah Jones'));
      const first = await c.say('bill sarah for 3 hours plumbing at 95');
      expect(partsOf(first, 'proposal')[0].proposal).toMatchObject({ customerId: null, status: 'needs_input' });
      expect(partsOf(first, 'quick_picks')[0].options.map((option) => option.label).sort()).toEqual(['Sarah Chen', 'Sarah Jones']);
      const changed = await c.say('actually make it 4 hours and add gst on top, due in 2 weeks', ids[1]);
      expect(partsOf(changed, 'proposal')[0].proposal).toMatchObject({ customerId: ids[1], customerName: 'Sarah Jones', status: 'ready' });
      const later = await c.say('make it 4 hours');
      expect(partsOf(later, 'proposal')[0].proposal).toMatchObject({ customerId: ids[1] });
      const other = await c.say('make it for Sarah Chen instead');
      expect(partsOf(other, 'proposal')[0].proposal).toMatchObject({ customerId: ids[0] });
    });
  });

  it('ignores a tapped customer from another business', () => scenario(stepModel([
    step(['prepare_invoice_proposal', { lines: [{ description: 'Plumbing', quantity: '1', rate: '95' }], taxInclusive: false, dueDate: '2026-11-23' }]),
  ]), async (c) => {
    await c.customer('Sarah Chen');
    const reply = await c.say('invoice 1 hour plumbing at 95', crypto.randomUUID());
    expect(partsOf(reply, 'proposal')[0].proposal).toMatchObject({ customerId: null });
  }));

  it('keeps the card it already made when a further step fails', () => {
    let steps = 0;
    const model: AssistantModel = {
      async complete() {
        steps += 1;
        if (steps > 1) throw new Error('model went away');
        return step(['prepare_expense', { description: 'Fuel', amount: '45' }]);
      },
    };
    return scenario(model, async (c) => {
      const reply = await c.say('Fuel was 45 and tell me something else');
      expect(steps).toBe(2);
      expect(cardsOf(reply, 'expense')).toHaveLength(1);
    });
  });

  it('offers a way on for something it cannot do', () => scenario(silentModel, async (c) => {
    const reply = await c.say('Tell me a joke');
    expect(partsOf(reply, 'suggested_replies')[0].replies).toHaveLength(6);
    expect(JSON.stringify(reply)).not.toContain('call them');
  }));

  it('keeps another business out of cards, lists and starters', () => scenario(silentModel, async (c) => {
    const invoiceId = crypto.randomUUID();
    expect(textOf(await c.say(`Show invoice ${invoiceId}`))).toContain("couldn't find");
    expect((await c.call('/api/ai/assistant/expenses', 'POST', { description: 'x', amount: '1', date: '2026-11-09', vendorName: null, categoryId: crypto.randomUUID(), gst: 'none' })).status).toBe(400);
  }));

  it('gives an older app the screen instead of a card it cannot read', () => withAssistantClient({ model: silentModel }, async ({ post }) => {
    const { json } = await post({ message: 'Add an expense' });
    expect(json.parts.map((part) => part.type)).toEqual(['text', 'text', 'link']);
    expect(json.parts.at(-1)).toMatchObject({ href: '/expenses' });
  }));
});

describe('assistant reminder text', () => {
  it('escapes what the owner typed', () => {
    expect(assistantReminderHtml('Hi <b>Sarah</b>,\n\nPay & smile\nThanks')).toBe('<p>Hi &lt;b&gt;Sarah&lt;/b&gt;,</p><p>Pay &amp; smile<br>Thanks</p>');
  });
});
