import { describe, expect, it, vi } from 'vitest';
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

  it('reads a customer follow-up into a customer search', () => {
    expect(scriptedToolCalls('Use customer Sarah Chen')).toEqual([{ id: 'local-1', name: 'search_customers', arguments: { query: 'Sarah Chen' } }]);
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

  it('calls tools once, then stops after the tool results come back', async () => {
    const model = createScriptedAssistantModel();
    const first = await model.complete({ messages: [{ role: 'user', content: 'Invoice Sarah for 1 hour at $100' }], tools: [], signal });
    expect(first.toolCalls).toHaveLength(2);
    const second = await model.complete({ messages: [{ role: 'user', content: 'Invoice Sarah for 1 hour at $100' }, { role: 'tool', name: 'search_customers', content: '{}' }], tools: [], signal });
    expect(second.toolCalls).toEqual([]);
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
