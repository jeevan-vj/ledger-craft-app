import { assistantPartSchema, type AssistantPart } from '@ledgercraft/contracts';
import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { clientPartsFromQuery, partsForClient, withPartsForClient } from './assistant.compat';

const offer = { type: 'new_customer' as const, name: 'Mike Ross' };
const customerId = '8c0b6a6e-3e3a-4f0e-9a1c-6d5b4a3c2d1e';
const picks: AssistantPart = {
  type: 'quick_picks',
  field: 'customerId',
  prompt: 'Who is this invoice for?',
  options: [{ id: customerId, label: 'Sarah Chen', subtitle: 'sarah@example.test' }],
  allowCustom: { action: 'new_customer', label: '+ New customer' },
};
const replies: AssistantPart = {
  type: 'suggested_replies',
  replies: [{ label: 'Plus GST', message: 'Plus GST', mode: 'send' }],
};

/**
 * The quick-pick and new-customer shapes an installed app shipped with before
 * subtitles, custom rows and suggested replies existed. Both are strict.
 */
const legacyPartSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), text: z.string().min(1).max(500) }).strict(),
  z.object({
    type: z.literal('quick_picks'),
    field: z.enum(['customerId', 'itemId']),
    prompt: z.string().min(1).max(200),
    options: z.array(z.object({ id: z.string().uuid(), label: z.string().min(1).max(200) }).strict()).max(8),
  }).strict(),
  z.object({ type: z.literal('new_customer'), name: z.string().min(1).max(200) }).strict(),
  z.object({ type: z.literal('link'), href: z.string(), label: z.string().min(1).max(80) }).strict(),
]);

describe('assistant parts for older clients', () => {
  it('reads each newer part the client lists', () => {
    expect(clientPartsFromQuery('new_customer')).toEqual({ newCustomer: true, suggestedReplies: false, actionCards: false });
    expect(clientPartsFromQuery('foo, new_customer')).toEqual({ newCustomer: true, suggestedReplies: false, actionCards: false });
    expect(clientPartsFromQuery('new_customer,suggested_replies')).toEqual({ newCustomer: true, suggestedReplies: true, actionCards: false });
    expect(clientPartsFromQuery('new_customer,suggested_replies,action_cards')).toEqual({ newCustomer: true, suggestedReplies: true, actionCards: true });
    expect(clientPartsFromQuery(undefined)).toEqual({ newCustomer: false, suggestedReplies: false, actionCards: false });
  });

  it('rewrites parts on stream events and turn statuses, and leaves other bodies alone', () => {
    const old = clientPartsFromQuery(undefined);
    const event = withPartsForClient({ sequence: 2, type: 'tool.result', parts: [offer] }, old);
    expect(event.parts).toEqual([{ type: 'text', text: "Mike Ross isn't a customer yet. Add them under Customers, then ask again." }]);
    expect(withPartsForClient({ sequence: 3, type: 'text.delta', text: 'Hi' }, old)).toEqual({ sequence: 3, type: 'text.delta', text: 'Hi' });
    expect(withPartsForClient({ parts: [offer] }, clientPartsFromQuery('new_customer')).parts).toEqual([offer]);
  });

  it('passes every part through untouched for a current client', () => {
    const current = clientPartsFromQuery('new_customer,suggested_replies,action_cards');
    const parts = [picks, replies, { type: 'new_customer' as const, name: '' }];
    expect(partsForClient(parts, current)).toBe(parts);
  });

  it('drops suggested replies and strips subtitles and the custom row for a client without suggested_replies', () => {
    const client = clientPartsFromQuery('new_customer');
    const out = partsForClient([picks, replies, { type: 'text', text: 'Some invoice details are still missing.' }], client);
    expect(out).toEqual([
      { type: 'quick_picks', field: 'customerId', prompt: 'Who is this invoice for?', options: [{ id: customerId, label: 'Sarah Chen' }] },
      { type: 'text', text: 'Some invoice details are still missing.' },
    ]);
    for (const part of out) expect(legacyPartSchema.safeParse(part).success, JSON.stringify(part)).toBe(true);
  });

  it('turns an empty new customer offer into text for clients that require a name', () => {
    const empty = { type: 'new_customer' as const, name: '' };
    for (const query of ['new_customer', undefined]) {
      const out = partsForClient([empty], clientPartsFromQuery(query));
      expect(out).toEqual([{ type: 'text', text: "You don't have any customers yet. Add one under Customers, then ask again." }]);
      expect(legacyPartSchema.safeParse(out[0]).success).toBe(true);
    }
    expect(partsForClient([empty], clientPartsFromQuery('new_customer,suggested_replies'))).toEqual([empty]);
  });

  it('never leaves a stream result empty after dropping suggested replies', () => {
    const event = withPartsForClient({ sequence: 2, type: 'tool.result', parts: [replies] }, clientPartsFromQuery('new_customer'));
    expect(event.parts).toHaveLength(1);
    expect(assistantPartSchema.safeParse(event.parts[0]).success).toBe(true);
    expect(legacyPartSchema.safeParse(event.parts[0]).success).toBe(true);
  });

  it('gives a client without action cards one update note and a link for each card', () => {
    const reminder = (invoiceId: string, invoiceNumber: string) => assistantPartSchema.parse({
      type: 'card', id: crypto.randomUUID(), card: {
        kind: 'reminder', invoiceId, invoiceNumber, customerName: 'Sarah Chen', balanceDue: '115.00', currency: 'NZD', customerEmail: null,
        dueDate: '2026-10-20', daysOverdue: 20, subject: 'Reminder', message: 'Hi',
      },
    });
    const [a, b] = [crypto.randomUUID(), crypto.randomUUID()];
    const out = partsForClient([reminder(a, 'INV-1'), reminder(b, 'INV-2')], clientPartsFromQuery('new_customer,suggested_replies'));
    expect(out.map((part) => part.type)).toEqual(['text', 'link', 'link']);
    expect(out.slice(1)).toEqual([
      { type: 'link', href: `/invoices/${a}`, label: 'INV-1 · Sarah Chen' }, { type: 'link', href: `/invoices/${b}`, label: 'INV-2 · Sarah Chen' },
    ]);
    for (const part of out) expect(legacyPartSchema.safeParse(part).success).toBe(true);
  });
});
