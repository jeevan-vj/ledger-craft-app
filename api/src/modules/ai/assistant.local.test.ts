import { describe, expect, it, vi } from 'vitest';
import type { AssistantModelMessage } from './assistant.config';
import { createScriptedAssistantModel, localDevRuntime, scriptedToolCalls } from './assistant.local';

const signal = new AbortController().signal;

describe('scripted local assistant model', () => {
  it('reads a tradie invoice prompt into a customer search and an invoice proposal', () => {
    const calls = scriptedToolCalls('Invoice Mike Ross for 2 hours labour at $95 and a mixer at $240 plus GST, due Friday');
    expect(calls.map((call) => call.name)).toEqual(['search_customers', 'prepare_invoice_proposal']);
    expect(calls[0].arguments).toEqual({ query: 'Mike Ross' });
    expect(calls[1].arguments).toEqual({
      customerQuery: 'Mike Ross',
      taxInclusive: false,
      dueDate: 'Friday',
      lines: [
        { description: 'Labour', quantity: '2', itemQuery: 'Labour', rate: '95' },
        { description: 'Mixer', quantity: '1', itemQuery: 'Mixer', rate: '240' },
      ],
    });
  });

  it('leaves price, GST and due date out when the prompt does not say them', () => {
    const [, prepare] = scriptedToolCalls('invoice Sarah for 3h plumbing');
    expect(prepare.arguments).toEqual({ customerQuery: 'Sarah', lines: [{ description: 'Plumbing', quantity: '3', itemQuery: 'Plumbing' }] });
  });

  it('keeps every word of a multi-word item', () => {
    const [, prepare] = scriptedToolCalls('Invoice Hemi Walker for 3 hours labor at $90 and a hot water cylinder');
    expect((prepare.arguments as { lines: { description: string }[] }).lines.map((line) => line.description)).toEqual(['Labor', 'Hot water cylinder']);
  });

  it('reads including GST and an outstanding-balance question', () => {
    expect(scriptedToolCalls('Bill Aroha for a callout at $80 including GST')[1].arguments).toMatchObject({ taxInclusive: true });
    expect(scriptedToolCalls('Who owes me money?').map((call) => call.name)).toEqual(['list_outstanding']);
    expect(scriptedToolCalls('hello')).toEqual([]);
  });

  it('reads overdue, summary, and revenue questions into the business summary tool', () => {
    for (const message of ['What is overdue?', 'Business summary', 'Give me a business summary', 'How is revenue looking?', 'summary']) {
      expect(scriptedToolCalls(message).map((call) => call.name), message).toEqual(['get_business_summary']);
    }
  });

  it('reads a customer pick into a customer search and an item picker', () => {
    expect(scriptedToolCalls('Use customer Sarah Chen')).toEqual([
      { id: 'local-1', name: 'search_customers', arguments: { query: 'Sarah Chen' } },
      { id: 'local-2', name: 'search_catalogue', arguments: { query: '' } },
    ]);
  });

  it('continues a customer follow-up that repeats the invoice details', () => {
    const calls = scriptedToolCalls('Use customer Sarah Chen: 3 hours at $100 plus GST, due 2026-11-13');
    expect(calls.map((call) => call.name)).toEqual(['search_customers', 'prepare_invoice_proposal']);
    expect(calls[1].arguments).toEqual({
      customerQuery: 'Sarah Chen',
      taxInclusive: false,
      dueDate: '2026-11-13',
      lines: [{ description: 'Labour', quantity: '3', itemQuery: 'Labour', rate: '100' }],
    });
  });

  it('starts a guided invoice with a customer picker on a bare invoice request', () => {
    for (const message of ['Invoice', 'Draft an invoice', 'Create invoice', 'create an invoice.', 'New invoice', 'Pick an existing customer']) {
      expect(scriptedToolCalls(message), message).toEqual([{ id: 'local-1', name: 'search_customers', arguments: { query: '' } }]);
    }
  });

  it('searches for a named customer when no work is given yet', () => {
    expect(scriptedToolCalls('Invoice Sarah Chen')).toEqual([{ id: 'local-1', name: 'search_customers', arguments: { query: 'Sarah Chen' } }]);
  });

  it('does not guess a follow-up without a pending invoice', () => {
    expect(scriptedToolCalls('Plus GST')).toEqual([]);
    expect(scriptedToolCalls('Due in 7 days')).toEqual([]);
    expect(scriptedToolCalls('At $95')).toEqual([]);
  });

  it('calls tools once, then stops after the tool results come back', async () => {
    const model = createScriptedAssistantModel();
    const first = await model.complete({ messages: [{ role: 'user', content: 'Invoice Sarah for 1 hour at $100' }], tools: [], signal });
    expect(first.toolCalls).toHaveLength(2);
    const second = await model.complete({ messages: [{ role: 'user', content: 'Invoice Sarah for 1 hour at $100' }, { role: 'tool', name: 'search_customers', content: '{}' }], tools: [], signal });
    expect(second.toolCalls).toEqual([]);
  });
});

const plumbingId = '0b6f5c38-0c64-4f1e-8d3a-2f1b8e9d7c61';
const labourId = '6a3e2d1c-9b8a-4c7d-8e6f-5a4b3c2d1e0f';
const sarahId = '8c0b6a6e-3e3a-4f0e-9a1c-6d5b4a3c2d1e';

/** History as the loop rebuilds it from stored turns (see assistant.history.ts). */
const pickedCustomer: AssistantModelMessage[] = [
  { role: 'user', content: 'Draft an invoice' },
  { role: 'assistant', content: `Assistant reply Quick pick customerId: Sarah Chen (${sarahId})` },
  { role: 'user', content: 'Use customer Sarah Chen' },
  { role: 'assistant', content: `Found customer **Sarah Chen**. Quick pick itemId: Plumbing (${plumbingId}), Labour (${labourId})` },
];

function pendingTurn(fields: { customer?: string; due?: string; tax?: string; lines: string; missing: string }): AssistantModelMessage {
  return {
    role: 'assistant',
    content: `Some invoice details are still missing. Pending proposal 11111111-1111-4111-8111-111111111111. status needs_input. customer ${fields.customer ?? 'Sarah Chen'}. due ${fields.due ?? 'unset'}. taxInclusive ${fields.tax ?? 'unset'}. lines ${fields.lines}. missing ${fields.missing}`,
  };
}

describe('scripted guided invoice flow', () => {
  it('turns a tapped item into a proposal for the customer picked earlier, using the picked item id', () => {
    expect(scriptedToolCalls('Use item Plumbing', pickedCustomer)).toEqual([{
      id: 'local-1',
      name: 'prepare_invoice_proposal',
      arguments: { customerQuery: 'Sarah Chen', lines: [{ description: 'Plumbing', quantity: '1', itemId: plumbingId }] },
    }]);
  });

  it('reads typed work after the item step as invoice lines for the picked customer', () => {
    const [prepare] = scriptedToolCalls('For 2 hours labour at $95 plus GST', pickedCustomer);
    expect(prepare).toMatchObject({
      name: 'prepare_invoice_proposal',
      arguments: { customerQuery: 'Sarah Chen', taxInclusive: false, lines: [{ description: 'Labour', quantity: '2', itemQuery: 'Labour', rate: '95' }] },
    });
  });

  it('carries the pending proposal forward with each tapped reply until nothing is missing', () => {
    const history = [
      ...pickedCustomer,
      { role: 'user' as const, content: 'Use item Plumbing' },
      pendingTurn({ lines: 'Plumbing qty 1 rate 120.00', missing: 'taxInclusive,dueDate' }),
    ];
    expect(scriptedToolCalls('Plus GST', history)).toEqual([{
      id: 'local-1',
      name: 'prepare_invoice_proposal',
      arguments: { customerQuery: 'Sarah Chen', taxInclusive: false, lines: [{ description: 'Plumbing', quantity: '1', itemId: plumbingId, rate: '120.00' }] },
    }]);
    const taxed = [...history, { role: 'user' as const, content: 'Plus GST' }, pendingTurn({ tax: 'false', lines: 'Plumbing qty 1 rate 120.00', missing: 'dueDate' })];
    expect(scriptedToolCalls('Due in 7 days', taxed)[0].arguments).toEqual({
      customerQuery: 'Sarah Chen',
      taxInclusive: false,
      dueDate: 'in 7 days',
      lines: [{ description: 'Plumbing', quantity: '1', itemId: plumbingId, rate: '120.00' }],
    });
    expect(scriptedToolCalls('Including GST', history)[0].arguments).toMatchObject({ taxInclusive: true });
    expect(scriptedToolCalls('Due Friday', taxed)[0].arguments).toMatchObject({ dueDate: 'Friday', taxInclusive: false });
  });

  it('fills the first missing rate from an At reply and keeps the due date already set', () => {
    const history = [
      ...pickedCustomer,
      { role: 'user' as const, content: 'For 2 hours callout' },
      pendingTurn({ due: '2026-11-20', tax: 'true', lines: 'Callout qty 2 rate missing', missing: 'lines.0.rate' }),
    ];
    expect(scriptedToolCalls('At $85.50', history)[0].arguments).toEqual({
      customerQuery: 'Sarah Chen',
      taxInclusive: true,
      dueDate: '2026-11-20',
      lines: [{ description: 'Callout', quantity: '2', itemQuery: 'Callout', rate: '85.50' }],
    });
    expect(scriptedToolCalls('At $', history)).toEqual([]);
  });

  it('finishes a pending invoice when the missing customer is then picked', () => {
    const history: AssistantModelMessage[] = [
      { role: 'user', content: 'Invoice Mike for 1 hour at $90' },
      pendingTurn({ customer: 'unset', lines: 'Labour qty 1 rate 90', missing: 'taxInclusive,customer,dueDate' }),
    ];
    expect(scriptedToolCalls('Use customer Mike Ross', history).map((call) => call.name)).toEqual(['search_customers', 'prepare_invoice_proposal']);
    expect(scriptedToolCalls('Use customer Mike Ross', history)[1].arguments).toMatchObject({ customerQuery: 'Mike Ross' });
    expect(scriptedToolCalls('Plus GST', history)[0].arguments).toMatchObject({ customerQuery: 'Mike', taxInclusive: false });
  });

  it('does not carry a customer from before a new invoice was started', () => {
    const history: AssistantModelMessage[] = [...pickedCustomer.slice(2), { role: 'user', content: 'Draft an invoice' }, { role: 'assistant', content: `Quick pick itemId: Plumbing (${plumbingId})` }];
    expect(scriptedToolCalls('Use item Plumbing', history)[0].arguments).toEqual({ lines: [{ description: 'Plumbing', quantity: '1', itemId: plumbingId }] });
  });

  it('reads the history from the messages the loop sends', async () => {
    const model = createScriptedAssistantModel();
    const reply = await model.complete({
      messages: [{ role: 'system', content: 'You are the assistant.' }, ...pickedCustomer, { role: 'user', content: 'Use item Labour' }],
      tools: [],
      signal,
    });
    expect(reply.toolCalls).toEqual([{
      id: 'local-1',
      name: 'prepare_invoice_proposal',
      arguments: { customerQuery: 'Sarah Chen', lines: [{ description: 'Labour', quantity: '1', itemId: labourId }] },
    }]);
  });
});

describe('local dev runtime', () => {
  it('turns on the scripted assistant and dev outbox only when asked, outside production', () => {
    expect(localDevRuntime({})).toEqual({});
    const runtime = localDevRuntime({ ASSISTANT_LOCAL_MODEL: 'scripted', INVOICE_MAILER: 'dev-outbox' });
    expect(runtime.assistant?.model).toBeDefined();
    expect(runtime.invoiceMailer?.availability).toBe('available');
  });

  it('refuses the scripted model and dev outbox in production', () => {
    expect(() => localDevRuntime({ NODE_ENV: 'production', ASSISTANT_LOCAL_MODEL: 'scripted' })).toThrow(/production/);
    expect(() => localDevRuntime({ APP_ENV: 'production', INVOICE_MAILER: 'dev-outbox' })).toThrow(/production/);
  });

  it('logs only the invoice number and recipient count from the dev outbox', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const { invoiceMailer } = localDevRuntime({ INVOICE_MAILER: 'dev-outbox' });
    await invoiceMailer?.sendInvoice({ invoiceId: 'id', invoiceNumber: 'INV-0005', to: ['mike@example.test'], html: '<p>secret body</p>' });
    const logged = String(info.mock.calls[0]?.[0]);
    expect(logged).toContain('INV-0005');
    expect(logged).not.toContain('mike@example.test');
    expect(logged).not.toContain('secret body');
    info.mockRestore();
  });
});
