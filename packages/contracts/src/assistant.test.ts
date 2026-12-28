import { describe, expect, it } from 'vitest';
import {
  assistantCardKey,
  assistantReminderHtml,
  saveAssistantExpenseRequestSchema,
  assistantPartSchema,
  assistantQuickPickSchema,
  assistantStreamEventSchema,
  assistantSuggestedRepliesSchema,
  assistantTurnRequestSchema,
  assistantTurnResponseSchema,
  previewAssistantProposalRequestSchema,
  previewAssistantProposalResponseSchema,
  saveAssistantDraftRequestSchema,
} from './assistant';

const proposal = {
  id: '11111111-1111-4111-8111-111111111111',
  kind: 'invoice' as const,
  status: 'ready' as const,
  customerId: '22222222-2222-4222-8222-222222222222',
  customerName: 'Sarah Chen',
  date: '2026-11-09',
  dueDate: '2026-11-13',
  taxInclusive: true,
  taxRate: '15',
  currency: 'NZD',
  notes: null,
  lines: [{ description: 'Plumbing', quantity: '3', rate: '120.00', unit: 'h', itemId: null, missing: [] }],
  missing: [],
  totals: { subtotal: '313.04', taxAmount: '46.96', total: '360.00' },
  actions: { saveDraft: true as const, send: false as const },
};

describe('assistant contracts', () => {
  it('accepts a turn with text, quick picks, a link, and a proposal', () => {
    const parsed = assistantTurnResponseSchema.parse({
      conversationId: '33333333-3333-4333-8333-333333333333',
      parts: [
        { type: 'text', text: 'Some invoice details are still missing.' },
        { type: 'quick_picks', field: 'customerId', prompt: 'Which customer?', options: [{ id: proposal.customerId, label: 'Sarah Chen' }] },
        { type: 'link', href: '/invoices', label: 'Invoices' },
        { type: 'proposal', proposal },
      ],
    });
    expect(parsed.parts[3]).toMatchObject({ type: 'proposal', proposal: { actions: { send: false } } });
  });

  it('rejects client totals and a send flag on save', () => {
    expect(saveAssistantDraftRequestSchema.safeParse({
      conversationId: proposal.id,
      proposalId: proposal.customerId,
      edits: { lines: [{ description: 'Parts', quantity: '1', rate: '45.00' }] },
    }).success).toBe(true);
    expect(saveAssistantDraftRequestSchema.safeParse({
      conversationId: proposal.id,
      proposalId: proposal.customerId,
      total: '1.00',
    }).success).toBe(false);
    expect(assistantTurnRequestSchema.safeParse({ message: 'Invoice Sarah', organisationId: proposal.id }).success).toBe(false);
  });

  it('accepts an issue date and a GST rate on the invoice or a line, and keeps them optional', () => {
    const edits = {
      issueDate: '2026-11-01',
      dueDate: '2026-11-20',
      taxRate: '15',
      lines: [
        { description: 'Plumbing', quantity: '1', rate: '100.00', taxRate: '15' },
        { description: 'Exempt supply', quantity: '1', rate: '40.00', taxRate: '0' },
      ],
    };
    expect(saveAssistantDraftRequestSchema.safeParse({
      conversationId: proposal.id,
      proposalId: proposal.customerId,
      edits,
    }).success).toBe(true);
    expect(saveAssistantDraftRequestSchema.safeParse({
      conversationId: proposal.id,
      proposalId: proposal.customerId,
      edits: { dueDate: '2026-11-13' },
    }).success).toBe(true);
    expect(previewAssistantProposalRequestSchema.safeParse({
      conversationId: proposal.id,
      edits,
    }).success).toBe(true);
  });

  it('rejects a GST rate outside 0 to 100 and a date that is not a real calendar day', () => {
    const base = { conversationId: proposal.id, proposalId: proposal.customerId };
    expect(saveAssistantDraftRequestSchema.safeParse({ ...base, edits: { taxRate: '100.01' } }).success).toBe(false);
    expect(saveAssistantDraftRequestSchema.safeParse({ ...base, edits: { taxRate: '-1' } }).success).toBe(false);
    expect(saveAssistantDraftRequestSchema.safeParse({
      ...base,
      edits: { lines: [{ description: 'Plumbing', quantity: '1', rate: '100.00', taxRate: '150' }] },
    }).success).toBe(false);
    expect(saveAssistantDraftRequestSchema.safeParse({ ...base, edits: { issueDate: '2026-02-31' } }).success).toBe(false);
    expect(saveAssistantDraftRequestSchema.safeParse({ ...base, edits: { issueDate: 'Friday' } }).success).toBe(false);
    expect(saveAssistantDraftRequestSchema.safeParse({
      ...base,
      edits: { issueDate: '2026-11-20', dueDate: '2026-11-13' },
    }).success).toBe(false);
    const preview = previewAssistantProposalRequestSchema.safeParse({
      conversationId: proposal.id,
      edits: { issueDate: '2026-02-31', taxRate: '150' },
    });
    expect(preview.success).toBe(false);
  });

  it('returns server totals and field errors, and does not accept a client total', () => {
    const parsed = previewAssistantProposalResponseSchema.parse({
      proposalId: proposal.id,
      date: '2026-11-01',
      dueDate: '2026-11-20',
      taxInclusive: false,
      taxRate: '15',
      lines: [
        { description: 'Plumbing', quantity: '1.00', rate: '100.00', taxRate: '15.00', tax: '15.00', total: '100.00' },
        { description: 'Exempt supply', quantity: '1.00', rate: '40.00', taxRate: '0', tax: '0.00', total: '40.00' },
      ],
      subtotal: '140.00',
      taxAmount: '15.00',
      total: '155.00',
      errors: [{ field: 'dueDate', message: "Due date can't be before the invoice date" }],
    });
    expect(parsed.total).toBe('155.00');
    expect(previewAssistantProposalResponseSchema.safeParse({ ...parsed, total: '1.00', clientTotal: '1.00' }).success).toBe(false);
    expect(previewAssistantProposalRequestSchema.safeParse({
      conversationId: proposal.id,
      edits: { lines: [{ description: 'Parts', quantity: '1', rate: '45.00' }] },
      total: '1.00',
    }).success).toBe(false);
  });

  it('accepts an ordered assistant stream and rejects tool arguments on a tool start', () => {
    const conversationId = '33333333-3333-4333-8333-333333333333';
    const turnId = '44444444-4444-4444-8444-444444444444';
    expect(assistantStreamEventSchema.parse({
      sequence: 1,
      type: 'turn.started',
      conversationId,
      turnId,
    })).toMatchObject({ sequence: 1, type: 'turn.started', turnId });
    const started = assistantStreamEventSchema.parse({
      sequence: 2,
      type: 'tool.started',
      name: 'list_outstanding',
    });
    expect(started.type === 'tool.started' ? started.name : '').toBe('list_outstanding');
    const delta = assistantStreamEventSchema.parse({
      sequence: 3,
      type: 'text.delta',
      text: 'Checking the books',
    });
    expect(delta.type === 'text.delta' ? delta.text : '').toBe('Checking the books');
    const completed = assistantStreamEventSchema.parse({
      sequence: 4,
      type: 'turn.completed',
      conversationId,
      parts: [{ type: 'text', text: 'No outstanding invoices.' }],
    });
    expect(completed.type === 'turn.completed' ? completed.parts : []).toHaveLength(1);
    expect(assistantStreamEventSchema.safeParse({
      sequence: 2,
      type: 'tool.started',
      name: 'list_outstanding',
      arguments: { query: 'Sarah' },
    }).success).toBe(false);
    expect(assistantStreamEventSchema.safeParse({ sequence: 0, type: 'text.delta', text: 'Hi' }).success).toBe(false);
  });

  it('accepts quick pick subtitles and a custom answer row, and rejects unknown custom actions', () => {
    const picks = {
      type: 'quick_picks' as const,
      field: 'customerId' as const,
      prompt: 'Who is this invoice for?',
      options: [{ id: proposal.customerId, label: 'Sarah Chen', subtitle: 'sarah@example.test' }],
      allowCustom: { action: 'new_customer' as const, label: '+ New customer' },
    };
    expect(assistantQuickPickSchema.parse(picks)).toEqual(picks);
    expect(assistantQuickPickSchema.safeParse({ ...picks, options: [{ id: proposal.customerId, label: 'Sarah Chen' }], allowCustom: undefined }).success).toBe(true);
    expect(assistantQuickPickSchema.safeParse({ ...picks, allowCustom: { action: 'delete_customer', label: 'x' } }).success).toBe(false);
    expect(assistantQuickPickSchema.safeParse({ ...picks, allowCustom: { action: 'custom_item', label: '' } }).success).toBe(false);
    expect(assistantQuickPickSchema.safeParse({ ...picks, allowCustom: { ...picks.allowCustom, extra: true } }).success).toBe(false);
    expect(assistantQuickPickSchema.safeParse({ ...picks, options: [{ id: proposal.customerId, label: 'Sarah', subtitle: '' }] }).success).toBe(false);
    expect(assistantQuickPickSchema.safeParse({ ...picks, options: [{ id: proposal.customerId, label: 'Sarah', subtitle: 'x'.repeat(121) }] }).success).toBe(false);
  });

  it('accepts suggested replies that send or prefill, and bounds them', () => {
    const replies = {
      type: 'suggested_replies' as const,
      replies: [
        { label: 'Plus GST', message: 'Plus GST', mode: 'send' as const },
        { label: 'Set price…', message: 'At $', mode: 'prefill' as const },
        { label: 'Draft an invoice', message: 'Draft an invoice' },
      ],
    };
    expect(assistantSuggestedRepliesSchema.parse(replies)).toEqual(replies);
    expect(assistantTurnResponseSchema.safeParse({ conversationId: proposal.id, parts: [replies] }).success).toBe(true);
    expect(assistantSuggestedRepliesSchema.safeParse({ type: 'suggested_replies', replies: [] }).success).toBe(false);
    expect(assistantSuggestedRepliesSchema.safeParse({ ...replies, replies: Array.from({ length: 7 }, () => replies.replies[0]) }).success).toBe(false);
    expect(assistantSuggestedRepliesSchema.safeParse({ ...replies, replies: [{ label: 'Go', message: 'Go', mode: 'save' }] }).success).toBe(false);
    expect(assistantSuggestedRepliesSchema.safeParse({ ...replies, replies: [{ label: 'x'.repeat(81), message: 'Go' }] }).success).toBe(false);
    expect(assistantSuggestedRepliesSchema.safeParse({ ...replies, replies: [{ label: 'Go', message: 'x'.repeat(201) }] }).success).toBe(false);
  });

  it('accepts an empty new customer name for a business with no customers yet', () => {
    expect(assistantPartSchema.safeParse({ type: 'new_customer', name: '' }).success).toBe(true);
    expect(assistantPartSchema.safeParse({ type: 'new_customer', name: 'x'.repeat(201) }).success).toBe(false);
  });

  it('rejects a proposal that tries to enable send', () => {
    expect(assistantTurnResponseSchema.safeParse({
      conversationId: '33333333-3333-4333-8333-333333333333',
      parts: [{ type: 'proposal', proposal: { ...proposal, actions: { saveDraft: true, send: true } } }],
    }).success).toBe(false);
  });

  it('accepts a prepared card of each kind and nothing that says it already acted', () => {
    const id = '33333333-3333-4333-8333-333333333333';
    const invoice = { invoiceId: id, invoiceNumber: 'INV-1', customerName: 'Sarah', balanceDue: '100.00', currency: 'NZD' };
    const cards = [
      { kind: 'expense', description: null, amount: null, date: '2026-11-09', vendorName: null, currency: 'NZD', gst: null, gstRate: '15', categoryId: null, categories: [] },
      { kind: 'payment', ...invoice, amount: '40.50', date: '2026-11-09' },
      { kind: 'reminder', ...invoice, customerEmail: null, dueDate: '2026-11-01', daysOverdue: 8, subject: 'Reminder', message: 'Hi' },
      { kind: 'invoice', invoiceId: id },
    ];
    for (const card of cards) {
      expect(assistantPartSchema.safeParse({ type: 'card', id, card }).success).toBe(true);
      expect(assistantPartSchema.safeParse({ type: 'card', id, card: { ...card, sent: true } }).success).toBe(false);
    }
    expect(assistantPartSchema.safeParse({ type: 'card', id, card: { ...cards[1], amount: '40.505' } }).success).toBe(false);
    expect(assistantPartSchema.safeParse({ type: 'card', id, card: { ...cards[1], date: '2026-02-31' } }).success).toBe(false);
  });

  it('escapes a reminder before it becomes an email body', () => {
    expect(assistantReminderHtml('Hi <b>Sarah</b>,\n\nLine one\nLine "two" & more ')).toBe('<p>Hi &lt;b&gt;Sarah&lt;/b&gt;,</p><p>Line one<br>Line &quot;two&quot; &amp; more</p>');
    expect(assistantCardKey('abc')).toBe('assistant-card-abc');
  });

  it('needs an answer about GST before an expense can be saved, and takes no client tax amount', () => {
    const expense = { description: 'Fuel', amount: '45', date: '2026-11-09', vendorName: null, categoryId: null, gst: 'included' };
    expect(saveAssistantExpenseRequestSchema.safeParse(expense).success).toBe(true);
    expect(saveAssistantExpenseRequestSchema.safeParse({ ...expense, gst: null }).success).toBe(false);
    expect(saveAssistantExpenseRequestSchema.safeParse({ ...expense, amount: '0' }).success).toBe(false);
    expect(saveAssistantExpenseRequestSchema.safeParse({ ...expense, taxAmount: '5' }).success).toBe(false);
  });
});
