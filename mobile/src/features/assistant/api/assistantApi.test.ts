import type { AssistantStreamEvent } from '@ledgercraft/contracts';
import { apiFetch, apiRequest } from '@/features/auth/api/http';
import { askAssistant, previewAssistantProposal, saveAssistantDraft } from './assistantApi';

jest.mock('@/features/auth/api/http', () => {
  const actual = jest.requireActual('@/features/auth/api/http');
  return {
    ...actual,
    apiRequest: jest.fn(),
    apiFetch: jest.fn(),
  };
});

function jsonResponse(body: unknown) {
  return {
    ok: true,
    status: 200,
    headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? 'application/json' : null) },
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

const conversationId = '33333333-3333-4333-8333-333333333333';
const proposalId = '22222222-2222-4222-8222-222222222222';

describe('assistant API', () => {
  beforeEach(() => {
    jest.mocked(apiRequest).mockReset();
    jest.mocked(apiFetch).mockReset();
  });

  it('posts a turn and parses the structured reply', async () => {
    jest.mocked(apiFetch).mockResolvedValue(jsonResponse({
      conversationId,
      parts: [{ type: 'text', text: 'No outstanding invoices.' }],
    }) as never);
    const signal = new AbortController().signal;
    await expect(askAssistant({ message: 'Who owes me money?' }, signal, 'ask-1')).resolves.toEqual({
      conversationId,
      parts: [{ type: 'text', text: 'No outstanding invoices.' }],
    });
    expect(apiFetch).toHaveBeenCalledWith('/api/ai/assistant?parts=new_customer,suggested_replies,action_cards', {
      method: 'POST',
      body: JSON.stringify({ message: 'Who owes me money?' }),
      signal,
      headers: { Accept: 'text/event-stream', 'Idempotency-Key': 'ask-1' },
    });
    expect(apiRequest).not.toHaveBeenCalled();
  });

  it('renders a fixture event stream before the final parts', async () => {
    const finalParts = [
      { type: 'text' as const, text: 'No outstanding invoices.' },
      { type: 'link' as const, href: '/invoices', label: 'Invoices' },
    ];
    const events: AssistantStreamEvent[] = [
      { sequence: 1, type: 'turn.started', conversationId },
      { sequence: 2, type: 'tool.started', name: 'list_outstanding' },
      { sequence: 3, type: 'text.delta', text: 'Checking the books' },
      { sequence: 4, type: 'tool.result', parts: [{ type: 'text', text: 'No outstanding invoices.' }] },
      { sequence: 5, type: 'turn.completed', conversationId, parts: finalParts },
    ];
    const payload = events.map((event) => `id: ${event.sequence}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join('');
    const splitAt = payload.indexOf('text.delta') + 4;
    const chunks = [payload.slice(0, splitAt), payload.slice(splitAt)];
    let index = 0;
    jest.mocked(apiFetch).mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => 'text/event-stream' },
      body: {
        getReader: () => ({
          read: async () => (index < chunks.length
            ? { done: false, value: new TextEncoder().encode(chunks[index++]) }
            : { done: true, value: undefined }),
        }),
      },
    } as never);
    const seen: string[] = [];
    await expect(askAssistant({ message: 'Who owes me money?' }, undefined, 'ask-stream', (event) => {
      seen.push(event.type);
    })).resolves.toEqual({ conversationId, parts: finalParts });
    expect(seen).toEqual(['turn.started', 'tool.started', 'text.delta', 'tool.result', 'turn.completed']);
  });

  it('saves a draft with one idempotency key and returns the invoice id', async () => {
    const invoiceId = '44444444-4444-4444-8444-444444444444';
    jest.mocked(apiRequest).mockResolvedValue({ id: invoiceId, status: 'draft' });
    const body = {
      conversationId,
      proposalId,
      edits: { lines: [{ description: 'Plumbing', quantity: '3', rate: '80.00', unit: 'h', itemId: null }] },
    };
    await expect(saveAssistantDraft(body, 'tap-1')).resolves.toEqual({ id: invoiceId, status: 'draft' });
    expect(apiRequest).toHaveBeenCalledWith('/api/ai/assistant/drafts', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'tap-1' },
      body: JSON.stringify(body),
    });
  });

  it('posts a proposal preview and parses the server totals', async () => {
    const preview = {
      proposalId,
      date: '2026-11-10',
      dueDate: '2026-11-13',
      taxInclusive: true,
      taxRate: '10',
      lines: [{ description: 'Plumbing', quantity: '3', rate: '80.00', taxRate: '10', tax: '20.87', total: '240.00' }],
      subtotal: '219.13',
      taxAmount: '20.87',
      total: '240.00',
      errors: [],
    };
    jest.mocked(apiRequest).mockResolvedValue(preview);
    const signal = new AbortController().signal;
    const body = { conversationId, edits: { issueDate: '2026-11-10', taxRate: '10' } };
    await expect(previewAssistantProposal(proposalId, body, signal)).resolves.toEqual(preview);
    expect(apiRequest).toHaveBeenCalledWith(`/api/ai/assistant/proposals/${proposalId}/preview`, {
      method: 'POST',
      body: JSON.stringify(body),
      signal,
    });
  });
});
