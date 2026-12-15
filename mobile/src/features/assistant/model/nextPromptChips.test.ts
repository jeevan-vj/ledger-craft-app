import type { AssistantPart, AssistantProposal } from '@ledgercraft/contracts';
import { nextPromptChips } from './nextPromptChips';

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

  it('does not invent a follow-up for a text reply that already links invoices', () => {
    const parts: AssistantPart[] = [
      { type: 'text', text: '1 outstanding invoice, 100.00 NZD.' },
      { type: 'link', href: '/invoices', label: 'Open invoices' },
    ];
    expect(nextPromptChips(parts)).toEqual([]);
  });
});
