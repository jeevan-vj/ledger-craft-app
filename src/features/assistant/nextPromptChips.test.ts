import { describe, expect, it } from 'vitest';
import type { AssistantPart, AssistantProposal } from '@ledgercraft/contracts';
import { nextPromptChips, suggestedRepliesOf } from './nextPromptChips';

describe('suggested replies of a turn', () => {
  it('reads the last suggested_replies part and ignores everything else', () => {
    const first = { type: 'suggested_replies' as const, replies: [{ label: 'Business summary', message: 'Give me a business summary' }] };
    const last = { type: 'suggested_replies' as const, replies: [{ label: 'Set price…', message: 'At $', mode: 'prefill' as const }] };
    expect(suggestedRepliesOf([{ type: 'text', text: 'Hi' }, first, last])).toEqual(last.replies);
    expect(suggestedRepliesOf([{ type: 'text', text: 'Hi' }])).toEqual([]);
  });
});

const proposalId = '11111111-1111-4111-8111-111111111111';

function proposal(overrides: Partial<AssistantProposal> = {}): AssistantProposal {
  return {
    id: proposalId,
    kind: 'invoice',
    status: 'needs_input',
    customerId: null,
    customerName: null,
    date: '2026-11-09',
    dueDate: null,
    taxInclusive: null,
    taxRate: '15',
    currency: 'NZD',
    notes: null,
    lines: [
      { description: 'Plumbing', quantity: '3', rate: '120.00', unit: 'h', itemId: null, missing: [] },
      { description: 'Parts', quantity: '1', rate: null, unit: null, itemId: null, missing: ['rate'] },
    ],
    missing: ['customer', 'taxInclusive', 'lines.1.rate'],
    totals: null,
    actions: { saveDraft: true, send: false },
    ...overrides,
  };
}

describe('next prompt chips', () => {
  it('suggests customer and price prompts for a needs_input proposal and never a save or send', () => {
    const chips = nextPromptChips([
      { type: 'text', text: 'Some invoice details are still missing.' },
      { type: 'proposal', proposal: proposal() },
    ]);
    const texts = chips.map((chip) => chip.text);
    expect(texts).toContain('Add the customer');
    expect(texts).toContain('Add a price for Parts');
    expect(texts).toContain('Choose GST treatment');
    expect(texts.join(' ').toLowerCase()).not.toMatch(/save|send|pay|delete|post/);
    expect(chips.length).toBeLessThanOrEqual(5);
  });

  it('drops a prompt once the unsaved draft already has that field', () => {
    const chips = nextPromptChips(
      [{ type: 'proposal', proposal: proposal() }],
      {
        [proposalId]: {
          customerId: '22222222-2222-4222-8222-222222222222',
          dueDate: '',
          taxInclusive: null,
          lines: [
            { description: 'Plumbing', rate: '120.00' },
            { description: 'Parts', rate: '40' },
          ],
        },
      },
    );
    const texts = chips.map((chip) => chip.text);
    expect(texts).not.toContain('Add the customer');
    expect(texts).not.toContain('Add a price for Parts');
    expect(texts).toContain('Choose GST treatment');
  });

  it('does not invent a follow-up for a text reply that already links invoices', () => {
    const parts: AssistantPart[] = [
      { type: 'text', text: '1 outstanding invoice, 100.00 NZD.' },
      { type: 'link', href: '/invoices', label: 'Open invoices' },
    ];
    const chips = nextPromptChips(parts);
    expect(chips).toEqual([]);
    expect(chips.map((chip) => chip.text).join(' ')).not.toMatch(/list_outstanding|prepare_expense|save|send/i);
  });

  it('does not offer save on a ready proposal', () => {
    const chips = nextPromptChips([{
      type: 'proposal',
      proposal: proposal({
        status: 'ready',
        customerId: '22222222-2222-4222-8222-222222222222',
        customerName: 'Sarah Chen',
        dueDate: '2026-11-13',
        taxInclusive: true,
        missing: [],
        lines: [{ description: 'Plumbing', quantity: '3', rate: '120.00', unit: 'h', itemId: null, missing: [] }],
        totals: { subtotal: '313.04', taxAmount: '46.96', total: '360.00' },
      }),
    }]);
    expect(chips).toEqual([]);
  });
});
