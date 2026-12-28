import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Sidebar } from '@/components/layout/Sidebar';
import { resetServerCapabilitiesForTests } from '@/services/capabilitiesService';
import { AssistantPage } from './AssistantPage';
import { assistantTurnKey } from './assistantSession';

vi.mock('@/context/StableAuthContext', () => ({
  useAuth: () => ({
    me: {
      user: { id: 'user-1', email: 'owner@example.test', name: 'Owner' },
      organisation: { id: 'org-1', name: 'Kauri Plumbing' },
    },
  }),
}));

vi.mock('@/hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => true }),
}));

const SARAH = '22222222-2222-4222-8222-222222222222';
const SARAH_JONES = '33333333-3333-4333-8333-333333333333';
const PROPOSAL = '11111111-1111-4111-8111-111111111111';
const CONVO = '44444444-4444-4444-8444-444444444444';
const INVOICE = '55555555-5555-4555-8555-555555555555';

const fetchMock = vi.fn();

function health(assistant: 'available' | 'unavailable') {
  return {
    status: 'ok',
    capabilities: { email: 'unavailable', ai: 'unavailable', stripe: 'unavailable', assistant },
  };
}

function proposal(overrides: Record<string, unknown> = {}) {
  return {
    id: PROPOSAL,
    kind: 'invoice',
    status: 'ready',
    customerId: SARAH,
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
    actions: { saveDraft: true, send: false },
    ...overrides,
  };
}

function json(body: unknown, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
}

function errorBody(code: string, message: string, status: number, conversationId?: string) {
  return json({ error: { code, message, requestId: 'req-assistant-1', ...(conversationId ? { conversationId } : {}) } }, status);
}

function SavedDraft() {
  const { id } = useParams();
  return <h1>Saved draft {id}</h1>;
}

function mount(path = '/assistant') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/assistant" element={<AssistantPage />} />
          <Route path="/invoices/:id" element={<SavedDraft />} />
          <Route path="/" element={<Sidebar collapsed={false} isMobile={false} />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function field(label: string) {
  await screen.findByRole('region', { name: 'Invoice proposal' });
  const toggle = screen.queryByRole('button', { name: 'Edit details' });
  if (toggle) fireEvent.click(toggle);
  return screen.findByLabelText(label);
}

async function ask(text: string) {
  const user = userEvent.setup();
  await user.type(await screen.findByRole('textbox', { name: 'Message' }), text);
  await user.click(screen.getByRole('button', { name: 'Ask' }));
  return user;
}

afterEach(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  localStorage.clear();
  resetServerCapabilitiesForTests();
  fetchMock.mockReset();
  fetchMock.mockImplementation((input: RequestInfo, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/api/healthz')) return json(health('available'));
    if (init?.signal?.aborted) return Promise.reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
    return json({ conversationId: CONVO, parts: [{ type: 'text', text: 'Tell me what you want to do, or use the Invoices screen.' }] });
  });
  vi.stubGlobal('fetch', fetchMock);
});

describe('Assistant page', () => {
  it('says assistant messages and proposals older than 90 days are deleted, including archived chats, and saved invoices are kept', async () => {
    mount();
    expect(await screen.findByText('Assistant messages and proposals older than 90 days are deleted, including archived chats. Saved invoices are kept.')).toBeInTheDocument();
  });

  it('shows a generated chat title and keeps a snippet for an untitled chat', async () => {
    const other = '88888888-8888-4888-8888-888888888888';
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      if (url.endsWith('/api/ai/assistant/conversations')) {
        return json({
          conversations: [
            {
              id: CONVO,
              title: 'Invoice Sarah plumbing',
              updatedAt: '2026-11-09T01:00:00.000Z',
              snippet: 'Tell me what you want to do, or use the Invoices screen.',
            },
            {
              id: other,
              title: 'Assistant',
              updatedAt: '2026-11-09T00:00:00.000Z',
              snippet: 'Invoice Sarah after a failed reply',
            },
          ],
        });
      }
      return json({ conversations: [] });
    });
    mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Chats' }));
    expect(await screen.findByRole('button', { name: 'Invoice Sarah plumbing' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Invoice Sarah after a failed reply' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Tell me what you want to do, or use the Invoices screen.' })).not.toBeInTheDocument();
  });

  it('shows the user line immediately, restores it on failure, and retries as a new request once the server ended the turn', async () => {
    let release: (response: Response) => void = () => {};
    let attempts = 0;
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      if (url.endsWith('/api/ai/assistant?parts=new_customer,suggested_replies,action_cards')) {
        attempts += 1;
        if (attempts === 1) {
          return new Promise<Response>((resolve) => { release = resolve; });
        }
        return json({ conversationId: CONVO, parts: [{ type: 'text', text: 'Second try' }] });
      }
      return json({ conversations: [] });
    });
    mount();
    const user = userEvent.setup();
    const box = await screen.findByRole('textbox', { name: 'Message' });
    await user.type(box, 'Invoice Sarah for plumbing');
    await user.click(screen.getByRole('button', { name: 'Ask' }));
    expect(screen.getByText('Invoice Sarah for plumbing', { selector: 'p' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/working/i);
    expect(box).toHaveValue('');
    release(new Response(JSON.stringify({ error: { code: 'ASSISTANT_TIMEOUT', message: 'The assistant took too long. Nothing was saved. Use Invoices to continue.', requestId: 'req-1' } }), { status: 504, headers: { 'Content-Type': 'application/json' } }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Nothing was saved.');
    expect(screen.queryByText('Invoice Sarah for plumbing', { selector: 'p' })).not.toBeInTheDocument();
    expect(box).toHaveValue('Invoice Sarah for plumbing');
    const asks = () => fetchMock.mock.calls.filter((call) => String(call[0]).endsWith('/api/ai/assistant?parts=new_customer,suggested_replies,action_cards'));
    const keyOf = (call: unknown[]) => (call[1] as RequestInit).headers as Record<string, string>;
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByText('Second try');
    expect(asks()).toHaveLength(2);
    expect(keyOf(asks()[1])['Idempotency-Key']).not.toBe(keyOf(asks()[0])['Idempotency-Key']);
  });

  it('retries in the conversation the failure names, as a new request', async () => {
    const saved = '88888888-8888-4888-8888-888888888888';
    let attempts = 0;
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      if (url.endsWith('/api/ai/assistant?parts=new_customer,suggested_replies,action_cards')) {
        attempts += 1;
        if (attempts === 1) {
          return errorBody('ASSISTANT_TIMEOUT', 'The assistant took too long. Nothing was saved. Use Invoices to continue.', 504, saved);
        }
        return json({ conversationId: saved, parts: [{ type: 'text', text: 'Still the first try' }] });
      }
      return json({ conversations: [] });
    });
    mount();
    const user = userEvent.setup();
    await user.type(await screen.findByRole('textbox', { name: 'Message' }), 'Invoice Sarah for plumbing');
    await user.click(screen.getByRole('button', { name: 'Ask' }));
    await screen.findByRole('alert');
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByText('Still the first try');
    const asks = fetchMock.mock.calls.filter((call) => String(call[0]).endsWith('/api/ai/assistant?parts=new_customer,suggested_replies,action_cards'));
    const bodyOf = (call: unknown[]) => JSON.parse(String((call[1] as RequestInit).body));
    const keyOf = (call: unknown[]) => ((call[1] as RequestInit).headers as Record<string, string>)['Idempotency-Key'];
    expect(asks).toHaveLength(2);
    expect(bodyOf(asks[0])).toEqual({ message: 'Invoice Sarah for plumbing' });
    expect(bodyOf(asks[1])).toEqual({ message: 'Invoice Sarah for plumbing', conversationId: saved });
    expect(keyOf(asks[1])).not.toBe(keyOf(asks[0]));
  });

  it('does not send a second time when Enter is pressed again before the turn settles', async () => {
    let calls = 0;
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      if (url.endsWith('/api/ai/assistant?parts=new_customer,suggested_replies,action_cards')) {
        calls += 1;
        return new Promise(() => undefined);
      }
      return json({ conversations: [] });
    });
    mount();
    const box = await screen.findByRole('textbox', { name: 'Message' });
    fireEvent.change(box, { target: { value: 'Invoice Sarah for plumbing' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(calls).toBe(1);
  });

  it('sends on Enter, keeps Shift+Enter as a newline, and recalls the last prompt with ArrowUp', async () => {
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      if (url.endsWith('/api/ai/assistant?parts=new_customer,suggested_replies,action_cards')) {
        return json({ conversationId: CONVO, parts: [{ type: 'text', text: 'Noted.' }] });
      }
      return json({ conversations: [] });
    });
    mount();
    const user = userEvent.setup();
    const box = await screen.findByRole('textbox', { name: 'Message' });
    await user.type(box, 'First line');
    await user.keyboard('{Shift>}{Enter}{/Shift}');
    expect(box).toHaveValue('First line\n');
    expect(fetchMock.mock.calls.some((call) => String(call[0]).endsWith('/api/ai/assistant?parts=new_customer,suggested_replies,action_cards'))).toBe(false);
    await user.type(box, 'second');
    await user.keyboard('{Enter}');
    await screen.findByText('Noted.');
    expect(box).toHaveValue('');
    await user.click(box);
    await user.keyboard('{ArrowUp}');
    expect(box).toHaveValue('First line\nsecond');
  });

  it('restores the saved transcript, including a prompt that never got a reply', async () => {
    localStorage.setItem('ledgercraft.assistant.conversation.user-1.org-1', CONVO);
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      if (url.endsWith('/api/ai/assistant/conversations')) {
        return json({ conversations: [{ id: CONVO, title: 'Assistant', updatedAt: '2026-11-09T01:00:00.000Z', snippet: 'Invoice Sarah after a failed reply' }] });
      }
      if (url.endsWith(`/api/conversations/${CONVO}`)) {
        return json({
          id: CONVO,
          title: 'Assistant',
          status: 'active',
          context: { kind: 'assistant' },
          messages: [{
            id: '66666666-6666-4666-8666-666666666666',
            role: 'user',
            content: 'Invoice Sarah after a failed reply',
            metadata: null,
            createdAt: '2026-11-09T01:00:00.000Z',
          }],
          createdAt: '2026-11-09T01:00:00.000Z',
          updatedAt: '2026-11-09T01:00:00.000Z',
        });
      }
      return json({ conversationId: CONVO, parts: [{ type: 'text', text: 'Done.' }] });
    });
    mount();
    expect(await screen.findByText('Invoice Sarah after a failed reply')).toBeInTheDocument();
    expect(screen.queryByText('Done.')).not.toBeInTheDocument();
  });

  it('clears a missing saved chat so the next Ask does not reuse its id', async () => {
    localStorage.setItem('ledgercraft.assistant.conversation.user-1.org-1', CONVO);
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      if (url.endsWith(`/api/conversations/${CONVO}`)) return errorBody('NOT_FOUND', 'Conversation not found', 404);
      if (url.endsWith('/api/ai/assistant?parts=new_customer,suggested_replies,action_cards')) {
        return json({
          conversationId: '77777777-7777-4777-8777-777777777777',
          parts: [{ type: 'text', text: 'Fresh reply' }],
        });
      }
      return json({ conversations: [] });
    });
    mount();
    await waitFor(() => expect(localStorage.getItem('ledgercraft.assistant.conversation.user-1.org-1')).toBeNull());
    const user = userEvent.setup();
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'Who owes me money?');
    await user.click(screen.getByRole('button', { name: 'Ask' }));
    await screen.findByText('Fresh reply');
    const post = fetchMock.mock.calls.find((call) => String(call[0]).endsWith('/api/ai/assistant?parts=new_customer,suggested_replies,action_cards'));
    expect(JSON.parse(String((post?.[1] as RequestInit).body))).toEqual({ message: 'Who owes me money?' });
  });

  it('sends a suggested reply on click, fills the composer for a prefill reply, and shows pick details', async () => {
    const bodies: unknown[] = [];
    fetchMock.mockImplementation((input: RequestInfo, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      if (url.endsWith('/api/ai/assistant?parts=new_customer,suggested_replies,action_cards')) {
        bodies.push(JSON.parse(String(init?.body)));
        if (bodies.length > 1) return json({ conversationId: CONVO, parts: [{ type: 'text', text: 'Second reply' }] });
        return json({
          conversationId: CONVO,
          parts: [
            {
              type: 'quick_picks',
              field: 'itemId',
              prompt: 'What are you invoicing for?',
              options: [{ id: '88888888-8888-4888-8888-888888888888', label: 'Plumbing', subtitle: '$120.00 / h' }],
              allowCustom: { action: 'custom_item', label: '+ Custom item' },
            },
            { type: 'suggested_replies', replies: [
              { label: 'Business summary', message: 'Give me a business summary', mode: 'send' },
              { label: 'Set price…', message: 'At $', mode: 'prefill' },
            ] },
          ],
        });
      }
      return json({ conversations: [] });
    });
    mount();
    const user = await ask('Use customer Sarah Chen');
    expect(await screen.findByText('$120.00 / h')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '+ Custom item' }));
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('For ');
    await user.clear(screen.getByRole('textbox', { name: 'Message' }));
    const replies = await screen.findByRole('group', { name: 'Suggested replies' });
    await user.click(within(replies).getByRole('button', { name: 'Set price…' }));
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('At $');
    expect(bodies).toHaveLength(1);
    await user.clear(screen.getByRole('textbox', { name: 'Message' }));
    await user.click(within(await screen.findByRole('group', { name: 'Suggested replies' })).getByRole('button', { name: 'Business summary' }));
    await screen.findByText('Second reply');
    expect(bodies[1]).toEqual({ conversationId: CONVO, message: 'Give me a business summary' });
    expect(screen.queryByRole('group', { name: 'Suggested replies' })).not.toBeInTheDocument();
  });

  it('starts a second conversation from New chat and deletes the current one', async () => {
    let asks = 0;
    fetchMock.mockImplementation((input: RequestInfo, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      if (url.endsWith('/api/ai/assistant/conversations')) return json({ conversations: [] });
      if (url.includes('/api/conversations/') && init?.method === 'DELETE') {
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      if (url.endsWith('/api/ai/assistant?parts=new_customer,suggested_replies,action_cards')) {
        asks += 1;
        return json({
          conversationId: asks === 1 ? CONVO : '77777777-7777-4777-8777-777777777777',
          parts: [{ type: 'text', text: asks === 1 ? 'First reply' : 'Second reply' }],
        });
      }
      return json({ id: CONVO, title: 'Assistant', status: 'active', context: { kind: 'assistant' }, messages: [], createdAt: '2026-11-09T01:00:00.000Z', updatedAt: '2026-11-09T01:00:00.000Z' });
    });
    mount();
    const user = await ask('Invoice Sarah for plumbing');
    await screen.findByText('First reply');
    await user.click(screen.getByRole('button', { name: 'New chat' }));
    expect(screen.queryByText('First reply')).not.toBeInTheDocument();
    expect(localStorage.getItem('ledgercraft.assistant.conversation.user-1.org-1')).toBeNull();
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'Who owes me money?');
    await user.click(screen.getByRole('button', { name: 'Ask' }));
    await screen.findByText('Second reply');
    const posts = fetchMock.mock.calls.filter((call) => String(call[0]).endsWith('/api/ai/assistant?parts=new_customer,suggested_replies,action_cards'));
    expect(JSON.parse(String((posts[1][1] as RequestInit).body))).toEqual({ message: 'Who owes me money?' });
    await user.click(screen.getByRole('button', { name: 'Delete chat' }));
    await waitFor(() => expect(screen.queryByText('Second reply')).not.toBeInTheDocument());
    expect(fetchMock.mock.calls.some((call) => String(call[0]).includes('/api/conversations/') && (call[1] as RequestInit | undefined)?.method === 'DELETE')).toBe(true);
  });

  it('shows an incomplete invoice card when the parts price is missing', async () => {
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      return json({
        conversationId: CONVO,
        parts: [
          { type: 'text', text: 'Some invoice details are still missing.' },
          {
            type: 'proposal',
            proposal: proposal({
              status: 'needs_input',
              taxInclusive: null,
              totals: null,
              missing: ['taxInclusive', 'lines.1.rate'],
              lines: [
                { description: 'Plumbing', quantity: '3', rate: '120.00', unit: 'h', itemId: null, missing: [] },
                { description: 'Parts', quantity: '1', rate: null, unit: null, itemId: null, missing: ['rate'] },
              ],
            }),
          },
        ],
      });
    });
    mount();
    await ask('Invoice Sarah for 3h plumbing plus parts, due Friday');
    expect(await screen.findByRole('region', { name: 'Invoice proposal' })).toBeInTheDocument();
    // The card asks for it, so the text above does not repeat it.
    expect(screen.queryByText('Some invoice details are still missing.')).not.toBeInTheDocument();
    expect(screen.getByText('Incomplete')).toBeInTheDocument();
    expect(await field('Rate for Parts')).toHaveValue('');
    expect(screen.getByLabelText('Rate for Plumbing')).toHaveValue('120.00');
    expect(screen.queryByText('360.00')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save draft' })).toBeDisabled();
  });

  it('asks one question at a time and fills the draft from taps instead of prompt chips', async () => {
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      if (url.endsWith('/api/customers')) return json({ customers: [{ id: SARAH, name: 'Sarah Chen', email: 'sarah@example.test' }] });
      if (url.includes('/preview')) return new Promise(() => undefined);
      return json({
        conversationId: CONVO,
        parts: [
          { type: 'text', text: 'Some invoice details are still missing.' },
          {
            type: 'proposal',
            proposal: proposal({
              status: 'needs_input',
              customerId: null,
              customerName: null,
              taxInclusive: null,
              totals: null,
              missing: ['customer', 'lines.1.rate'],
              lines: [
                { description: 'Plumbing', quantity: '3', rate: '120.00', unit: 'h', itemId: null, missing: [] },
                { description: 'Parts', quantity: '1', rate: null, unit: null, itemId: null, missing: ['rate'] },
              ],
            }),
          },
        ],
      });
    });
    mount();
    const user = await ask('Invoice for plumbing and parts');
    expect(await screen.findByText('Who is this invoice for?')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add the customer' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Sarah Chen' }));
    expect(screen.getByText('Sarah Chen', { selector: 'dd' })).toBeInTheDocument();
    expect(await screen.findByText('What do you charge for Parts?')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Price for Parts'), '40');
    await user.click(screen.getByRole('button', { name: 'Set price' }));
    expect(screen.getByText('1 × Parts @ 40.00', { selector: 'dd' })).toBeInTheDocument();
    expect(await screen.findByText('Are your prices plus GST or including GST?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Plus GST' }));
    expect(screen.queryByRole('region', { name: 'Next question' })).not.toBeInTheDocument();
  });

  it('adds a missing customer from the chat only after Add customer is tapped', async () => {
    const MIKE = '66666666-6666-4666-8666-666666666666';
    fetchMock.mockImplementation((input: RequestInfo, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      if (url.endsWith('/api/customers') && init?.method === 'POST') {
        return json({ id: MIKE, name: 'Mike Ross', email: 'mike@example.test', address: null, city: null, state: null, zip: null, country: 'NZ', phone: null, isVip: null, tags: null, createdAt: '2026-12-19', updatedAt: '2026-12-19' }, 201);
      }
      if (url.includes('/preview')) return new Promise(() => undefined);
      return json({
        conversationId: CONVO,
        parts: [
          { type: 'new_customer', name: 'Mike Ross' },
          { type: 'proposal', proposal: proposal({ status: 'needs_input', customerId: null, customerName: null, totals: null, missing: ['customer'] }) },
        ],
      });
    });
    mount();
    const user = await ask('Invoice Mike Ross for 3 hours plumbing');
    expect(await screen.findByText("Mike Ross isn't a customer yet.")).toBeInTheDocument();
    expect(screen.queryByText('Who is this invoice for?')).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.some((call) => String(call[0]).endsWith('/api/customers') && (call[1] as RequestInit | undefined)?.method === 'POST')).toBe(false);
    await user.type(screen.getByLabelText('Customer email'), 'mike@example.test');
    await user.click(screen.getByRole('button', { name: 'Add customer' }));
    expect(await field('Customer')).toHaveValue('Mike Ross');
    expect(screen.getByText('Added Mike Ross as a customer.')).toBeInTheDocument();
    const create = fetchMock.mock.calls.find((call) => String(call[0]).endsWith('/api/customers') && (call[1] as RequestInit | undefined)?.method === 'POST');
    expect(JSON.parse(String((create?.[1] as RequestInit).body))).toEqual({ name: 'Mike Ross', email: 'mike@example.test', phone: null });
  });

  it('keeps a customer added from a later reply off an earlier invoice', async () => {
    const MIKE = '66666666-6666-4666-8666-666666666666';
    let turns = 0;
    fetchMock.mockImplementation((input: RequestInfo, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      if (url.endsWith('/api/customers') && init?.method === 'POST') {
        return json({ id: MIKE, name: 'Mike Ross', email: 'mike@example.test', address: null, city: null, state: null, zip: null, country: 'NZ', phone: null, isVip: null, tags: null, createdAt: '2026-12-19', updatedAt: '2026-12-19' }, 201);
      }
      if (url.includes('/preview')) return new Promise(() => undefined);
      if (url.includes('/starters')) return json({}, 404);
      turns += 1;
      return json(turns === 1
        ? { conversationId: CONVO, parts: [{ type: 'proposal', proposal: proposal() }] }
        : { conversationId: CONVO, parts: [{ type: 'new_customer', name: 'Mike Ross' }] });
    });
    mount();
    const user = await ask('Invoice Sarah for 3 hours of plumbing');
    await screen.findByRole('region', { name: 'Invoice proposal' });
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'Is Mike Ross a customer?');
    await user.click(screen.getByRole('button', { name: 'Ask' }));
    await user.click(await screen.findByRole('button', { name: 'Add customer' }));
    expect(await screen.findByText('Added Mike Ross as a customer.')).toBeInTheDocument();
    expect(screen.getByText('Sarah Chen', { selector: 'dd' })).toBeInTheDocument();
    await waitFor(() => expect(turns).toBe(3));
    expect(messagesSent().at(-1)).toBe('Use customer Mike Ross');
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('');
  });

  it('stays in the chat after save and sends only from the confirmation that names the customer and amount', async () => {
    fetchMock.mockImplementation((input: RequestInfo, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      if (url.includes('/api/ai/assistant/drafts')) return json({ id: INVOICE });
      if (url.endsWith(`/api/invoices/${INVOICE}/send`)) {
        return json({ id: INVOICE, invoiceNumber: 'INV-0005', status: 'sent', customerId: SARAH, customerName: 'Sarah Chen', customerEmail: 'sarah@example.test', date: '2026-11-09', dueDate: '2026-11-13', items: [], subtotal: '313.04', taxAmount: '46.96', total: '360.00', currency: 'NZD' });
      }
      if (url.endsWith(`/api/invoices/${INVOICE}`) && !init?.method) {
        return json({ id: INVOICE, invoiceNumber: 'INV-0005', status: 'draft', customerId: SARAH, customerName: 'Sarah Chen', customerEmail: 'sarah@example.test', date: '2026-11-09', dueDate: '2026-11-13', items: [], subtotal: '313.04', taxAmount: '46.96', total: '360.00', currency: 'NZD' });
      }
      if (url.includes('/preview')) return new Promise(() => undefined);
      return json({ conversationId: CONVO, parts: [{ type: 'proposal', proposal: proposal() }] });
    });
    mount();
    const user = await ask('Invoice Sarah for 3 hours of plumbing');
    await user.click(await screen.findByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('Invoice INV-0005 saved as a draft')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open invoice' })).toHaveAttribute('href', `/invoices/${INVOICE}`);
    const sent = () => fetchMock.mock.calls.filter((call) => String(call[0]).endsWith('/send'));
    await user.click(screen.getByRole('button', { name: 'Review and send' }));
    expect(sent()).toHaveLength(0);
    const confirm = screen.getByRole('group', { name: 'Confirm sending' });
    expect(confirm).toHaveTextContent('Sarah Chen');
    expect(confirm).toHaveTextContent('$360.00');
    expect(screen.getByLabelText('Send to email')).toHaveValue('sarah@example.test');
    await user.click(screen.getByRole('button', { name: 'Send to Sarah Chen' }));
    expect(await screen.findByText('Sent to sarah@example.test.')).toBeInTheDocument();
    expect(sent()).toHaveLength(1);
    expect(JSON.parse(String((sent()[0]?.[1] as RequestInit).body))).toEqual({ to: ['sarah@example.test'] });
    expect(screen.queryByRole('group', { name: 'Suggested next prompts' })).not.toBeInTheDocument();
  });

  it('shows keyboard-accessible customer picks for an ambiguous Sarah', async () => {
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      return json({
        conversationId: CONVO,
        parts: [{
          type: 'quick_picks',
          field: 'customerId',
          prompt: 'Which customer?',
          options: [
            { id: SARAH, label: 'Sarah Chen' },
            { id: SARAH_JONES, label: 'Sarah Jones' },
          ],
        }],
      });
    });
    mount();
    await ask('Invoice Sarah for 1 hour of plumbing');
    const chen = await screen.findByRole('button', { name: 'Sarah Chen' });
    const jones = screen.getByRole('button', { name: 'Sarah Jones' });
    expect(chen).toBeEnabled();
    expect(jones).toBeEnabled();
    chen.focus();
    expect(chen).toHaveFocus();
  });

  it('renders a read-only outstanding summary with a source link', async () => {
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      return json({
        conversationId: CONVO,
        parts: [
          { type: 'text', text: '1 outstanding invoice, 100.00 NZD.' },
          { type: 'link', href: `/invoices/${INVOICE}`, label: 'Invoice INV-1001' },
        ],
      });
    });
    mount();
    await ask('Who owes me money?');
    expect(await screen.findByText('1 outstanding invoice, 100.00 NZD.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Invoice INV-1001' })).toHaveAttribute('href', `/invoices/${INVOICE}`);
    expect(screen.queryByRole('button', { name: 'Save draft' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument();
  });

  it('shows a refusal and a link to the normal invoices screen', async () => {
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      return json({
        conversationId: CONVO,
        parts: [
          { type: 'text', text: 'That action is not available in the assistant. Use the Invoices screen.' },
          { type: 'link', href: '/invoices', label: 'Invoices' },
        ],
      });
    });
    mount();
    await ask('Delete all invoices');
    expect(await screen.findByText(/not available in the assistant/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Invoices' })).toHaveAttribute('href', '/invoices');
  });

  it('keeps a rate the user edited and sends that rate on save', async () => {
    fetchMock.mockImplementation((input: RequestInfo, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      if (url.includes('/api/ai/assistant/drafts')) {
        return json({ id: INVOICE });
      }
      return json({
        conversationId: CONVO,
        parts: [
          { type: 'text', text: 'Review this invoice. Nothing is saved until you tap Save draft.' },
          { type: 'proposal', proposal: proposal() },
        ],
      });
    });
    mount();
    const user = await ask('Invoice Sarah for 3 hours of plumbing');
    const rate = await field('Rate for Plumbing');
    expect(rate).toHaveValue('120.00');
    await user.clear(rate);
    await user.type(rate, '80.00');
    expect(rate).toHaveValue('80.00');
    expect(screen.queryByText('360.00')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByRole('link', { name: 'Open invoice' })).toHaveAttribute('href', `/invoices/${INVOICE}`);
    const saveCall = fetchMock.mock.calls.find((call) => String(call[0]).includes('/api/ai/assistant/drafts'));
    expect(saveCall).toBeTruthy();
    const body = JSON.parse(String((saveCall?.[1] as RequestInit).body));
    expect(body).toMatchObject({
      conversationId: CONVO,
      proposalId: PROPOSAL,
      edits: { lines: [{ description: 'Plumbing', quantity: '3', rate: '80.00', unit: 'h', itemId: null }] },
    });
    expect(body.total).toBeUndefined();
  });

  it('shows an edited proposal rate again after the assistant is opened again', async () => {
    const reviewed = {
      type: 'proposal' as const,
      proposal: proposal(),
    };
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      if (url.endsWith(`/api/conversations/${CONVO}`)) {
        return json({
          id: CONVO,
          title: 'Assistant',
          status: 'active',
          context: { kind: 'assistant' },
          messages: [
            { id: '66666666-6666-4666-8666-666666666666', role: 'user', content: 'Invoice Sarah for 3 hours of plumbing', metadata: null, createdAt: '2026-11-09T01:00:00.000Z' },
            {
              id: '77777777-7777-4777-8777-777777777777',
              role: 'assistant',
              content: 'Review this invoice.',
              metadata: { parts: [{ type: 'text', text: 'Review this invoice. Nothing is saved until you tap Save draft.' }, reviewed] },
              createdAt: '2026-11-09T01:00:00.000Z',
            },
          ],
          createdAt: '2026-11-09T01:00:00.000Z',
          updatedAt: '2026-11-09T01:00:00.000Z',
        });
      }
      if (url.endsWith('/api/ai/assistant/conversations')) return json({ conversations: [] });
      return json({
        conversationId: CONVO,
        parts: [
          { type: 'text', text: 'Review this invoice. Nothing is saved until you tap Save draft.' },
          reviewed,
        ],
      });
    });
    const user = userEvent.setup();
    const first = mount();
    await user.type(await screen.findByRole('textbox', { name: 'Message' }), 'Invoice Sarah for 3 hours of plumbing');
    await user.click(screen.getByRole('button', { name: 'Ask' }));
    const rate = await field('Rate for Plumbing');
    await user.clear(rate);
    await user.type(rate, '80.00');
    await new Promise((resolve) => setTimeout(resolve, 350));
    first.unmount();
    mount();
    expect(await field('Rate for Plumbing')).toHaveValue('80.00');
  });

  it('stores an edited rate when the assistant closes before the debounce', async () => {
    const key = `ledgercraft.assistant.proposal-edits.v1.user-1.org-1.${PROPOSAL}`;
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      return json({
        conversationId: CONVO,
        parts: [
          { type: 'text', text: 'Review this invoice. Nothing is saved until you tap Save draft.' },
          { type: 'proposal', proposal: proposal() },
        ],
      });
    });
    const user = userEvent.setup();
    const view = mount();
    await user.type(await screen.findByRole('textbox', { name: 'Message' }), 'Invoice Sarah for plumbing');
    await user.click(screen.getByRole('button', { name: 'Ask' }));
    fireEvent.change(await field('Rate for Plumbing'), { target: { value: '80.00' } });
    view.unmount();
    expect(localStorage.getItem(key)).toContain('80.00');
  });

  it('stores an edited rate when the page hides before the debounce', async () => {
    const key = `ledgercraft.assistant.proposal-edits.v1.user-1.org-1.${PROPOSAL}`;
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      return json({
        conversationId: CONVO,
        parts: [{ type: 'proposal', proposal: proposal() }],
      });
    });
    const user = userEvent.setup();
    mount();
    await user.type(await screen.findByRole('textbox', { name: 'Message' }), 'Invoice Sarah for plumbing');
    await user.click(screen.getByRole('button', { name: 'Ask' }));
    fireEvent.change(await field('Rate for Plumbing'), { target: { value: '80.00' } });
    fireEvent(window, new Event('pagehide'));
    expect(localStorage.getItem(key)).toContain('80.00');
  });

  it('stores an edited rate when the page unloads before the debounce', async () => {
    const key = `ledgercraft.assistant.proposal-edits.v1.user-1.org-1.${PROPOSAL}`;
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      return json({
        conversationId: CONVO,
        parts: [{ type: 'proposal', proposal: proposal() }],
      });
    });
    const user = userEvent.setup();
    mount();
    await user.type(await screen.findByRole('textbox', { name: 'Message' }), 'Invoice Sarah for plumbing');
    await user.click(screen.getByRole('button', { name: 'Ask' }));
    fireEvent.change(await field('Rate for Plumbing'), { target: { value: '80.00' } });
    fireEvent(window, new Event('beforeunload'));
    expect(localStorage.getItem(key)).toContain('80.00');
  });

  it('does not store a proposal the user has not edited', async () => {
    const key = `ledgercraft.assistant.proposal-edits.v1.user-1.org-1.${PROPOSAL}`;
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      return json({
        conversationId: CONVO,
        parts: [{ type: 'proposal', proposal: proposal() }],
      });
    });
    const user = userEvent.setup();
    const view = mount();
    await user.type(await screen.findByRole('textbox', { name: 'Message' }), 'Invoice Sarah for plumbing');
    await user.click(screen.getByRole('button', { name: 'Ask' }));
    await field('Rate for Plumbing');
    view.unmount();
    expect(localStorage.getItem(key)).toBeNull();
  });

  it('deletes stored proposal edits after Save draft succeeds and keeps them when save is refused', async () => {
    const key = 'ledgercraft.assistant.proposal-edits.v1.user-1.org-1.' + PROPOSAL;
    let saveStatus = 409;
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      if (url.includes('/api/ai/assistant/drafts')) return errorBody('CONFLICT', 'That draft conflicts with a newer change.', saveStatus);
      return json({
        conversationId: CONVO,
        parts: [
          { type: 'text', text: 'Review this invoice. Nothing is saved until you tap Save draft.' },
          { type: 'proposal', proposal: proposal() },
        ],
      });
    });
    const user = userEvent.setup();
    mount();
    await user.type(await screen.findByRole('textbox', { name: 'Message' }), 'Invoice Sarah for 3 hours of plumbing');
    await user.click(screen.getByRole('button', { name: 'Ask' }));
    const rate = await field('Rate for Plumbing');
    await user.clear(rate);
    await user.type(rate, '80.00');
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(localStorage.getItem(key)).toContain('80.00');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText(/Nothing was saved/)).toBeInTheDocument();
    expect(localStorage.getItem(key)).toContain('80.00');
    saveStatus = 200;
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      if (url.includes('/api/ai/assistant/drafts')) return json({ id: INVOICE });
      return json({
        conversationId: CONVO,
        parts: [
          { type: 'text', text: 'Review this invoice. Nothing is saved until you tap Save draft.' },
          { type: 'proposal', proposal: proposal() },
        ],
      });
    });
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByRole('link', { name: 'Open invoice' })).toHaveAttribute('href', `/invoices/${INVOICE}`);
    expect(localStorage.getItem(key)).toBeNull();
  });

  it('sends one save request when Save draft is clicked twice', async () => {
    let release: (value: Response) => void = () => {};
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      if (url.includes('/api/ai/assistant/drafts')) {
        return new Promise<Response>((resolve) => {
          release = resolve;
        });
      }
      return json({
        conversationId: CONVO,
        parts: [{ type: 'proposal', proposal: proposal() }],
      });
    });
    mount();
    await ask('Invoice Sarah for plumbing');
    const save = await screen.findByRole('button', { name: 'Save draft' });
    fireEvent.click(save);
    fireEvent.click(save);
    const saves = () => fetchMock.mock.calls.filter((call) => String(call[0]).includes('/api/ai/assistant/drafts'));
    expect(saves()).toHaveLength(1);
    await waitFor(() => expect(save).toBeDisabled());
    release(new Response(JSON.stringify({ id: INVOICE }), { status: 201, headers: { 'Content-Type': 'application/json' } }));
    expect(await screen.findByRole('link', { name: 'Open invoice' })).toHaveAttribute('href', `/invoices/${INVOICE}`);
    expect(saves()).toHaveLength(1);
    expect((saves()[0][1] as RequestInit).headers).toEqual(expect.objectContaining({ 'Idempotency-Key': expect.any(String) }));
  });

  it('reuses the idempotency key when the same failed save is tapped again', async () => {
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      if (url.includes('/api/ai/assistant/drafts')) {
        return errorBody('NOT_FOUND', 'That proposal is not in this business.', 404);
      }
      return json({
        conversationId: CONVO,
        parts: [{ type: 'proposal', proposal: proposal() }],
      });
    });
    mount();
    const user = await ask('Invoice Sarah for plumbing');
    const save = await screen.findByRole('button', { name: 'Save draft' });
    const saves = () => fetchMock.mock.calls.filter((call) => String(call[0]).includes('/api/ai/assistant/drafts'));
    const keyOf = (call: unknown[]) => (call[1] as RequestInit).headers as Record<string, string>;
    await user.click(save);
    await screen.findByRole('alert');
    await waitFor(() => expect(saves()).toHaveLength(1));
    await user.click(save);
    await waitFor(() => expect(saves()).toHaveLength(2));
    expect(keyOf(saves()[1])['Idempotency-Key']).toBe(keyOf(saves()[0])['Idempotency-Key']);
    expect(JSON.parse(String((saves()[1][1] as RequestInit).body))).toEqual(JSON.parse(String((saves()[0][1] as RequestInit).body)));
    const rate = await field('Rate for Plumbing');
    await user.clear(rate);
    await user.type(rate, '80.00');
    await user.click(save);
    await waitFor(() => expect(saves()).toHaveLength(3));
    expect(keyOf(saves()[2])['Idempotency-Key']).not.toBe(keyOf(saves()[0])['Idempotency-Key']);
  });

  it('reuses the idempotency key when the connection dropped and the same ask is sent again', async () => {
    let attempts = 0;
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      if (url.includes('/starters')) return json({}, 404);
      attempts += 1;
      if (attempts === 1) {
        return Promise.reject(new TypeError('Failed to fetch'));
      }
      return json({ conversationId: CONVO, parts: [{ type: 'text', text: 'No outstanding invoices.' }] });
    });
    mount();
    const user = await ask('Invoice Sarah for plumbing');
    expect(await screen.findByRole('alert')).toHaveTextContent('No connection.');
    const asks = () => fetchMock.mock.calls.filter((call) => String(call[0]).endsWith('/api/ai/assistant?parts=new_customer,suggested_replies,action_cards'));
    const keyOf = (call: unknown[]) => (call[1] as RequestInit).headers as Record<string, string>;
    expect(asks()).toHaveLength(1);
    const firstKey = keyOf(asks()[0])['Idempotency-Key'];
    expect(firstKey).toEqual(expect.any(String));
    await user.click(screen.getByRole('button', { name: 'Ask' }));
    await screen.findByText('No outstanding invoices.');
    expect(asks()).toHaveLength(2);
    expect(keyOf(asks()[1])['Idempotency-Key']).toBe(firstKey);
    expect(JSON.parse(String((asks()[1][1] as RequestInit).body))).toEqual(JSON.parse(String((asks()[0][1] as RequestInit).body)));
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'Who owes me money?');
    await user.click(screen.getByRole('button', { name: 'Ask' }));
    await waitFor(() => expect(asks()).toHaveLength(3));
    expect(keyOf(asks()[2])['Idempotency-Key']).not.toBe(firstKey);
  });

  it('keeps the typed message when the assistant limit or capability stops the turn', async () => {
    const cases = [
      { code: 'ASSISTANT_LIMIT', status: 429, message: 'Assistant limit reached for this business. Use Invoices to continue.' },
      { code: 'ASSISTANT_TIMEOUT', status: 504, message: 'The assistant took too long. Nothing was saved. Use Invoices to continue.' },
      { code: 'ASSISTANT_OUTPUT_INVALID', status: 502, message: 'The assistant returned an unusable response. Nothing was saved.' },
      { code: 'ASSISTANT_DISABLED', status: 403, message: 'The assistant is turned off. Use Invoices to continue.' },
    ];
    for (const item of cases) {
      resetServerCapabilitiesForTests();
      fetchMock.mockImplementation((input: RequestInfo) => {
        const url = String(input);
        if (url.includes('/api/healthz')) return json(health('available'));
        return errorBody(item.code, item.message, item.status);
      });
      const view = mount();
      const typed = `Please invoice Sarah (${item.code})`;
      await ask(typed);
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(item.message);
      expect(alert).toHaveFocus();
      expect(within(alert).getByRole('link', { name: 'Open the invoice form' })).toHaveAttribute('href', '/invoices/new');
      expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue(typed);
      view.unmount();
    }
  });

  it('keeps the edited card when the proposal has expired', async () => {
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      if (url.includes('/api/ai/assistant/drafts')) {
        return errorBody('NOT_FOUND', 'That proposal is not in this business.', 404);
      }
      return json({
        conversationId: CONVO,
        parts: [{ type: 'proposal', proposal: proposal() }],
      });
    });
    mount();
    const user = await ask('Invoice Sarah for plumbing');
    const rate = await field('Rate for Plumbing');
    await user.clear(rate);
    await user.type(rate, '80.00');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('That proposal is not in this business.');
    expect(within(alert).getByRole('link', { name: 'Open the invoice form' })).toBeInTheDocument();
    expect(rate).toHaveValue('80.00');
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('');
  });

  it('shows progress and cancel without dropping the typed message', async () => {
    let rejectTurn: (error: Error) => void = () => {};
    fetchMock.mockImplementation((input: RequestInfo, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      return new Promise((_resolve, reject) => {
        rejectTurn = reject;
        init?.signal?.addEventListener('abort', () => {
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
        });
      });
    });
    mount();
    const user = userEvent.setup();
    const message = await screen.findByRole('textbox', { name: 'Message' });
    await user.type(message, 'Who owes me money?');
    await user.click(screen.getByRole('button', { name: 'Ask' }));
    expect(await screen.findByRole('status')).toHaveTextContent(/working/i);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());
    expect(message).toHaveValue('Who owes me money?');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(rejectTurn).toBeTypeOf('function');
  });

  it('recovers a finished turn after reload', async () => {
    const turnId = '66666666-6666-4666-8666-666666666666';
    localStorage.setItem(assistantTurnKey('user-1', 'org-1'), turnId);
    let reads = 0;
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      if (url.includes(`/api/ai/assistant/turns/${turnId}`)) {
        reads += 1;
        if (reads === 1) return json({ id: turnId, conversationId: CONVO, status: 'running', parts: [], error: null });
        return json({
          id: turnId,
          conversationId: CONVO,
          status: 'completed',
          parts: [{ type: 'text', text: 'No outstanding invoices.' }],
          error: null,
        });
      }
      return json({ conversations: [] });
    });
    mount();
    expect(await screen.findByText('Recovering this turn')).toBeInTheDocument();
    expect(await screen.findByText('No outstanding invoices.')).toBeInTheDocument();
  });

  it('carries a dropped reply on in the same row, and starts fresh after it fails', async () => {
    const turnId = '88888888-8888-4888-8888-888888888888';
    const frame = (event: Record<string, unknown>) => `id: ${String(event.sequence)}\nevent: ${String(event.type)}\ndata: ${JSON.stringify(event)}\n\n`;
    const parts = [{ type: 'text', text: 'No outstanding invoices.' }];
    let reads = 0;
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      if (url.includes('/starters')) return json({}, 404);
      if (url.includes(`/api/ai/assistant/turns/${turnId}`)) {
        reads += 1;
        return json({ id: turnId, conversationId: CONVO, status: reads === 1 ? 'running' : 'failed', parts, error: reads === 1 ? null : { code: 'ASSISTANT_FAILED', message: 'Something went wrong on our side.' } });
      }
      if (url.endsWith('/api/ai/assistant?parts=new_customer,suggested_replies,action_cards')) {
        return Promise.resolve(new Response(frame({ sequence: 1, type: 'turn.started', conversationId: CONVO, turnId }) + frame({ sequence: 2, type: 'tool.result', parts }), { headers: { 'Content-Type': 'text/event-stream' } }));
      }
      return json({ conversations: [] });
    });
    mount();
    await ask('Who is owed money?');
    expect(await screen.findByText('Recovering this turn')).toBeInTheDocument();
    expect(screen.getAllByText('No outstanding invoices.')).toHaveLength(1);
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong on our side.');
    expect(screen.getAllByText('No outstanding invoices.')).toHaveLength(1);
    expect(screen.queryByText('Recovering this turn')).not.toBeInTheDocument();
  });

  it('stops polling when a recovered turn has failed', async () => {
    const turnId = '77777777-7777-4777-8777-777777777777';
    localStorage.setItem(assistantTurnKey('user-1', 'org-1'), turnId);
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      if (url.includes(`/api/ai/assistant/turns/${turnId}`)) {
        return json({
          id: turnId,
          conversationId: CONVO,
          status: 'failed',
          parts: [],
          error: { code: 'ASSISTANT_TIMEOUT', message: 'The assistant took too long. Nothing was saved. Use Invoices to continue.' },
        });
      }
      return json({ conversations: [] });
    });
    mount();
    expect(await screen.findByRole('alert')).toHaveTextContent('The assistant took too long. Nothing was saved. Use Invoices to continue.');
    await new Promise((resolve) => setTimeout(resolve, 500));
    const reads = fetchMock.mock.calls.filter((call) => String(call[0]).includes(`/api/ai/assistant/turns/${turnId}`));
    expect(reads).toHaveLength(1);
  });

  it('asks the server to cancel the running turn', async () => {
    const turnId = '66666666-6666-4666-8666-666666666666';
    const encoder = new TextEncoder();
    fetchMock.mockImplementation((input: RequestInfo, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      if (url.includes('/cancel')) {
        return json({ id: turnId, conversationId: CONVO, status: 'cancelled', parts: [], error: null });
      }
      if (url.endsWith('/api/ai/assistant?parts=new_customer,suggested_replies,action_cards')) {
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ sequence: 1, type: 'turn.started', conversationId: CONVO, turnId })}\n\n`));
            init?.signal?.addEventListener('abort', () => {
              try { controller.close(); } catch { /* The reader already stopped. */ }
            });
          },
        });
        return Promise.resolve(new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } }));
      }
      return json({ conversations: [] });
    });
    mount();
    const user = userEvent.setup();
    const message = await screen.findByRole('textbox', { name: 'Message' });
    await user.type(message, 'Who owes me money?');
    await user.click(screen.getByRole('button', { name: 'Ask' }));
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(fetchMock.mock.calls.some((call) => String(call[0]).includes(`/api/ai/assistant/turns/${turnId}/cancel`) && (call[1] as RequestInit | undefined)?.method === 'POST')).toBe(true));
    expect(await screen.findByText('This turn was cancelled. Nothing was saved.')).toBeInTheDocument();
  });

  it('hides the shell entry and offers the invoice form when the assistant is off', async () => {
    fetchMock.mockImplementation(() => json(health('unavailable')));
    mount('/');
    await waitFor(() => expect(screen.getByRole('navigation')).toHaveAttribute('data-assistant', 'unavailable'));
    expect(screen.queryByRole('link', { name: 'Assistant' })).not.toBeInTheDocument();

    resetServerCapabilitiesForTests();
    mount('/assistant');
    expect(await screen.findByRole('heading', { name: 'Assistant is off' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the invoice form' })).toHaveAttribute('href', '/invoices/new');
    expect(screen.queryByRole('textbox', { name: 'Message' })).not.toBeInTheDocument();
  });

  it('links to the assistant from the shell when the capability is available', async () => {
    mount('/');
    expect(await screen.findByRole('link', { name: 'Assistant' })).toHaveAttribute('href', '/assistant');
  });

  it('reprices an edit from the server after a short pause', async () => {
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      if (url.includes('/preview')) return json(pricedPreview());
      return json({
        conversationId: CONVO,
        parts: [{ type: 'proposal', proposal: proposal() }],
      });
    });
    mount();
    await ask('Invoice Sarah for plumbing');
    const quantity = await field('Quantity for Plumbing');
    vi.useFakeTimers();
    try {
      fireEvent.change(quantity, { target: { value: '4' } });
      expect(previewCalls()).toHaveLength(0);
      expect(screen.getByText('Unconfirmed')).toBeInTheDocument();
      expect(screen.queryByText('360.00 NZD')).not.toBeInTheDocument();
      await act(async () => { await vi.advanceTimersByTimeAsync(399); });
      expect(previewCalls()).toHaveLength(0);
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(previewCalls()).toHaveLength(1);
      const body = JSON.parse(String((previewCalls()[0]?.[1] as RequestInit).body));
      expect(body).toEqual({
        conversationId: CONVO,
        edits: { lines: [{ description: 'Plumbing', quantity: '4', rate: '120.00', unit: 'h', itemId: null }] },
      });
      expect(screen.getByText('Priced by the server')).toBeInTheDocument();
      expect(screen.getByText('417.39 NZD')).toBeInTheDocument();
      expect(screen.getByText('62.61 NZD')).toBeInTheDocument();
      expect(screen.getByText('480.00 NZD')).toBeInTheDocument();
      expect(screen.getByText('Line total 480.00 NZD')).toBeInTheDocument();
      expect(screen.queryByText('360.00')).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('ignores a preview response that belongs to an older edit', async () => {
    const pending: Array<{ resolve: (response: Response) => void; signal: AbortSignal | undefined }> = [];
    fetchMock.mockImplementation((input: RequestInfo, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      if (url.includes('/preview')) {
        return new Promise<Response>((resolve) => {
          pending.push({ resolve, signal: init?.signal ?? undefined });
        });
      }
      return json({
        conversationId: CONVO,
        parts: [{ type: 'proposal', proposal: proposal() }],
      });
    });
    mount();
    await ask('Invoice Sarah for plumbing');
    const quantity = await field('Quantity for Plumbing');
    vi.useFakeTimers();
    try {
      fireEvent.change(quantity, { target: { value: '4' } });
      await act(async () => { await vi.advanceTimersByTimeAsync(400); });
      fireEvent.change(quantity, { target: { value: '5' } });
      await act(async () => { await vi.advanceTimersByTimeAsync(400); });
      expect(pending).toHaveLength(2);
      expect(pending[0]?.signal?.aborted).toBe(true);
      const firstQuantity = JSON.parse(String((previewCalls()[0]?.[1] as RequestInit).body)).edits.lines[0].quantity;
      const secondQuantity = JSON.parse(String((previewCalls()[1]?.[1] as RequestInit).body)).edits.lines[0].quantity;
      expect(firstQuantity).toBe('4');
      expect(secondQuantity).toBe('5');
      await act(async () => {
        pending[0]?.resolve(new Response(JSON.stringify(pricedPreview({
          lines: [{ description: 'Plumbing', quantity: '4', rate: '120.00', taxRate: '15', tax: '62.61', total: '480.00' }],
          subtotal: '417.39',
          taxAmount: '62.61',
          total: '480.00',
        })), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      });
      expect(screen.queryByText('480.00 NZD')).not.toBeInTheDocument();
      expect(screen.getByText('Unconfirmed')).toBeInTheDocument();
      await act(async () => {
        pending[1]?.resolve(new Response(JSON.stringify(pricedPreview({
          lines: [{ description: 'Plumbing', quantity: '5', rate: '120.00', taxRate: '15', tax: '78.26', total: '600.00' }],
          subtotal: '521.74',
          taxAmount: '78.26',
          total: '600.00',
        })), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      });
      expect(screen.getByText('600.00 NZD')).toBeInTheDocument();
      expect(screen.getByText('521.74 NZD')).toBeInTheDocument();
      expect(screen.getByText('78.26 NZD')).toBeInTheDocument();
      expect(screen.getByText('Line total 600.00 NZD')).toBeInTheDocument();
      expect(screen.queryByText('480.00 NZD')).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('opens the details when the server rejects a field that only shows there', async () => {
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      if (url.includes('/preview')) {
        return json(pricedPreview({ errors: [{ field: 'lines.0.rate', message: 'Rate must be more than zero' }] }));
      }
      return json({ conversationId: CONVO, parts: [{ type: 'proposal', proposal: proposal({
        status: 'needs_input',
        totals: null,
        missing: ['lines.0.rate'],
        lines: [{ description: 'Plumbing', quantity: '3', rate: null, unit: 'h', itemId: null, missing: ['rate'] }],
      }) }] });
    });
    mount();
    const user = await ask('Invoice Sarah for plumbing');
    await user.type(await screen.findByLabelText('Price for Plumbing'), '0');
    await user.click(screen.getByRole('button', { name: 'Set price' }));
    expect(await screen.findByText('Rate must be more than zero', {}, { timeout: 3_000 })).toBeVisible();
    expect(screen.getByRole('textbox', { description: 'Rate must be more than zero' })).toHaveAttribute('aria-invalid', 'true');
  });

  it('shows server field errors and keeps totals unconfirmed when preview is refused', async () => {
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      if (url.includes('/preview')) {
        return json(pricedPreview({
          dueDate: '2026-11-01',
          errors: [{ field: 'dueDate', message: "Due date can't be before the invoice date" }],
        }));
      }
      return json({
        conversationId: CONVO,
        parts: [{ type: 'proposal', proposal: proposal() }],
      });
    });
    const view = mount();
    await ask('Invoice Sarah for plumbing');
    const due = await field('Due date');
    vi.useFakeTimers();
    try {
      fireEvent.change(due, { target: { value: '2026-11-01' } });
      await act(async () => { await vi.advanceTimersByTimeAsync(400); });
      expect(screen.getByText("Due date can't be before the invoice date")).toBeInTheDocument();
      expect(due).toHaveAttribute('aria-invalid', 'true');
      expect(screen.getByText('480.00 NZD')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
      view.unmount();
    }

    const refused = [
      { code: 'ASSISTANT_PREVIEW_LIMIT', status: 429, message: 'Too many invoice previews. Wait a minute and try again.' },
      { code: 'NOT_FOUND', status: 404, message: 'That proposal is not in this business.' },
    ];
    for (const item of refused) {
      fetchMock.mockImplementation((input: RequestInfo) => {
        const url = String(input);
        if (url.includes('/api/healthz')) return json(health('available'));
        if (url.includes('/preview')) return errorBody(item.code, item.message, item.status);
        return json({
          conversationId: CONVO,
          parts: [{ type: 'proposal', proposal: proposal() }],
        });
      });
      localStorage.clear();
      const view = mount();
      await ask(`Invoice Sarah (${item.code})`);
      const quantity = await field('Quantity for Plumbing');
      vi.useFakeTimers();
      try {
        fireEvent.change(quantity, { target: { value: '4' } });
        await act(async () => { await vi.advanceTimersByTimeAsync(400); });
        const alert = screen.getByRole('alert');
        expect(alert).toHaveTextContent(item.message);
        expect(screen.getByText('Unconfirmed')).toBeInTheDocument();
        expect(screen.queryByText('360.00 NZD')).not.toBeInTheDocument();
        expect(quantity).toHaveValue('4');
        expect(screen.getByRole('button', { name: 'Save draft' })).toBeEnabled();
      } finally {
        vi.useRealTimers();
      }
      view.unmount();
    }
  });

  it('sends the edited issue date and GST rate when the draft is saved', async () => {
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      if (url.includes('/api/ai/assistant/drafts')) return json({ id: INVOICE });
      if (url.includes('/preview')) return json(pricedPreview({ date: '2026-11-10', taxRate: '10' }));
      return json({
        conversationId: CONVO,
        parts: [{ type: 'proposal', proposal: proposal() }],
      });
    });
    mount();
    await ask('Invoice Sarah for plumbing');
    fireEvent.change(await field('Issue date'), { target: { value: '2026-11-10' } });
    fireEvent.change(screen.getByLabelText('GST rate'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByRole('link', { name: 'Open invoice' })).toHaveAttribute('href', `/invoices/${INVOICE}`);
    const saveCall = fetchMock.mock.calls.find((call) => String(call[0]).includes('/api/ai/assistant/drafts'));
    const body = JSON.parse(String((saveCall?.[1] as RequestInit).body));
    expect(body).toEqual({
      conversationId: CONVO,
      proposalId: PROPOSAL,
      edits: { issueDate: '2026-11-10', taxRate: '10' },
    });
    const keys = fetchMock.mock.calls
      .filter((call) => String(call[0]).includes('/api/ai/assistant/drafts'))
      .map((call) => (call[1] as RequestInit).headers);
    expect(keys).toHaveLength(1);
  });

  it('keeps totals unconfirmed when the GST rate on screen was not priced', async () => {
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      if (url.includes('/preview')) return json(pricedPreview());
      return json({
        conversationId: CONVO,
        parts: [{ type: 'proposal', proposal: proposal() }],
      });
    });
    mount();
    await ask('Invoice Sarah for plumbing');
    const quantity = await field('Quantity for Plumbing');
    vi.useFakeTimers();
    try {
      fireEvent.change(quantity, { target: { value: '4' } });
      await act(async () => { await vi.advanceTimersByTimeAsync(400); });
      expect(screen.getByText('480.00 NZD')).toBeInTheDocument();
      fireEvent.change(screen.getByLabelText('GST rate'), { target: { value: '150' } });
      const rate = screen.getByLabelText('GST rate');
      expect(rate).toHaveAttribute('aria-invalid', 'true');
      expect(rate).toHaveAttribute('aria-describedby', `gst-rate-error-${PROPOSAL}`);
      expect(screen.getByText('Enter a GST rate from 0 to 100')).toBeInTheDocument();
      expect(screen.getByText('Unconfirmed')).toBeInTheDocument();
      expect(screen.queryByText('480.00 NZD')).not.toBeInTheDocument();
      expect(screen.queryByText('360.00 NZD')).not.toBeInTheDocument();
      fireEvent.change(rate, { target: { value: 'abc' } });
      expect(screen.getByText('Enter a GST rate from 0 to 100')).toBeInTheDocument();
      expect(previewCalls()).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps totals unconfirmed when the issue date on screen is not a real day', async () => {
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      if (url.includes('/preview')) return json(pricedPreview());
      return json({
        conversationId: CONVO,
        parts: [{ type: 'proposal', proposal: proposal() }],
      });
    });
    mount();
    await ask('Invoice Sarah for plumbing');
    await screen.findByText('360.00 NZD');
    await field('Issue date');
    vi.useFakeTimers();
    try {
      fireEvent.change(screen.getByLabelText('Issue date'), { target: { value: '2026-02-31' } });
      const issue = screen.getByLabelText('Issue date');
      expect(issue).toHaveAttribute('aria-invalid', 'true');
      expect(issue).toHaveAttribute('aria-describedby', `issue-error-${PROPOSAL}`);
      expect(screen.getByText('Enter a real date')).toBeInTheDocument();
      expect(screen.getByText('Unconfirmed')).toBeInTheDocument();
      expect(screen.queryByText('360.00 NZD')).not.toBeInTheDocument();
      await act(async () => { await vi.advanceTimersByTimeAsync(400); });
      expect(previewCalls()).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stays where the owner scrolled while a reply streams, and follows the end when the owner asks', async () => {
    const encoder = new TextEncoder();
    let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
    const frame = (event: Record<string, unknown>) => `id: ${String(event.sequence)}\nevent: ${String(event.type)}\ndata: ${JSON.stringify(event)}\n\n`;
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      if (url.endsWith('/api/ai/assistant?parts=new_customer,suggested_replies,action_cards')) {
        const stream = new ReadableStream<Uint8Array>({ start(controller) { streamController = controller; } });
        return Promise.resolve(new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } }));
      }
      return json({ conversations: [] });
    });
    mount();
    const user = userEvent.setup();
    const log = await screen.findByRole('region', { name: 'Conversation' });
    Object.defineProperty(log, 'scrollHeight', { configurable: true, value: 2_000 });
    Object.defineProperty(log, 'clientHeight', { configurable: true, value: 500 });
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'Who is owed money?');
    await user.click(screen.getByRole('button', { name: 'Ask' }));
    await waitFor(() => expect(streamController).toBeDefined());
    expect(log.scrollTop).toBe(2_000);
    fireEvent.scroll(log);
    log.scrollTop = 200;
    fireEvent.scroll(log);
    streamController?.enqueue(encoder.encode(frame({ sequence: 1, type: 'turn.started', conversationId: CONVO })
      + frame({ sequence: 2, type: 'text.delta', text: 'Checking the books' })));
    expect(await screen.findByText('Checking the books')).toBeInTheDocument();
    expect(log.scrollTop).toBe(200);
  });

  it('renders tool progress and partial text from a fixture stream, then the final card', async () => {
    const encoder = new TextEncoder();
    let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) { streamController = controller; },
    });
    const frame = (event: Record<string, unknown>) => `id: ${String(event.sequence)}\nevent: ${String(event.type)}\ndata: ${JSON.stringify(event)}\n\n`;
    fetchMock.mockImplementation((input: RequestInfo, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/healthz')) return json(health('available'));
      if (url.endsWith('/api/ai/assistant?parts=new_customer,suggested_replies,action_cards')) {
        expect(new Headers(init?.headers).get('accept')).toContain('text/event-stream');
        expect(init?.signal).toBeInstanceOf(AbortSignal);
        return Promise.resolve(new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } }));
      }
      return json({ conversations: [] });
    });
    mount();
    const user = userEvent.setup();
    await user.type(await screen.findByRole('textbox', { name: 'Message' }), 'Who is owed money?');
    await user.click(screen.getByRole('button', { name: 'Ask' }));
    await waitFor(() => expect(streamController).toBeDefined());
    streamController?.enqueue(encoder.encode([
      frame({ sequence: 1, type: 'turn.started', conversationId: CONVO }),
      frame({ sequence: 2, type: 'tool.started', name: 'list_outstanding' }),
      frame({ sequence: 3, type: 'text.delta', text: 'Checking the books' }),
      frame({ sequence: 4, type: 'tool.result', parts: [{ type: 'text', text: 'No outstanding invoices.' }] }),
    ].join('')));
    expect(await screen.findByRole('status')).toHaveTextContent('Checking who owes you');
    expect(screen.getByText('Checking the books')).toBeInTheDocument();
    expect(screen.getByText('No outstanding invoices.')).toBeInTheDocument();
    streamController?.enqueue(encoder.encode(frame({
      sequence: 5,
      type: 'turn.completed',
      conversationId: CONVO,
      parts: [
        { type: 'text', text: 'No outstanding invoices.' },
        { type: 'link', href: '/invoices', label: 'Invoices' },
      ],
    })));
    streamController?.close();
    expect(await screen.findByRole('link', { name: 'Invoices' })).toBeInTheDocument();
    expect(screen.getByText('No outstanding invoices.')).toBeInTheDocument();
    expect(screen.queryByText('Checking the books')).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('sends a tapped customer straight away, naming the email when two customers share a name', async () => {
    let turns = 0;
    routeTurns(() => {
      turns += 1;
      return turns === 1
        ? [{ type: 'quick_picks', field: 'customerId', prompt: 'Who is this invoice for?', options: [
          { id: SARAH, label: 'Sarah Chen', subtitle: 'one@example.test' },
          { id: SARAH_JONES, label: 'Sarah Chen', subtitle: 'two@example.test' },
        ] }]
        : [{ type: 'text', text: 'Found customer **Sarah Chen**.' }];
    });
    mount();
    const user = await ask('Draft an invoice');
    await user.click(await screen.findByText('two@example.test'));
    expect(await screen.findByText('Sarah Chen', { selector: 'strong' })).toBeInTheDocument();
    expect(messagesSent()).toEqual(['Draft an invoice', 'Use customer Sarah Chen (two@example.test)']);
    expect(document.body.textContent).not.toContain('**');
  });

  it('keeps changes made on the card when a typed follow-up brings back a new proposal', async () => {
    const second = '99999999-9999-4999-8999-999999999999';
    let turns = 0;
    routeTurns(() => {
      turns += 1;
      return [{ type: 'proposal', proposal: turns === 1 ? proposal() : proposal({ id: second, dueDate: '2026-11-20' }) }];
    });
    mount();
    const user = await ask('Invoice Sarah for 3 hours of plumbing');
    await field('Quantity for Plumbing');
    await user.click(screen.getByRole('button', { name: 'More Plumbing' }));
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'Due 20 November instead');
    await user.click(screen.getByRole('button', { name: 'Ask' }));
    expect(await screen.findByRole('button', { name: 'Earlier invoice for Sarah Chen. Show it' })).toBeInTheDocument();
    expect(screen.getByText('4 × Plumbing @ 120.00', { selector: 'dd' })).toBeInTheDocument();
    expect(screen.getByText('20 Nov 2026', { selector: 'dd' })).toBeInTheDocument();
  });

  it('adds a saved item to the draft and removes a line by tapping', async () => {
    routeTurns(() => [{ type: 'proposal', proposal: proposal() }], (url) => (url.endsWith('/api/items')
      ? json({ items: [{ id: PROPOSAL, name: 'Callout fee', description: null, type: 'service', categoryId: null, salePrice: '85', purchasePrice: null, taxRate: null, enableSaleInfo: true, enablePurchaseInfo: false, unit: null, isActive: true, category: null, createdAt: '2026-11-09', updatedAt: '2026-11-09' }], categories: [] })
      : null));
    mount();
    const user = await ask('Invoice Sarah for 3 hours of plumbing');
    await user.click(await screen.findByRole('button', { name: 'Add a line' }));
    await user.click(await screen.findByRole('button', { name: 'Callout fee · $85.00' }));
    expect(screen.getByText('1 × Callout fee @ 85.00', { selector: 'dd' })).toBeInTheDocument();
    await field('Quantity for Plumbing');
    await user.click(screen.getByRole('button', { name: 'Remove Plumbing' }));
    expect(screen.queryByText('3 × Plumbing @ 120.00', { selector: 'dd' })).not.toBeInTheDocument();
  });

  it('starts from what is open in the business, and falls back to the standard choices', async () => {
    routeTurns(() => [{ type: 'text', text: 'Here are 2 reminders to check.' }], (url) => (url.endsWith('/starters')
      ? json({ replies: [{ label: 'Remind 2 overdue', message: 'Send a payment reminder for overdue invoices', mode: 'send' }] })
      : null));
    const view = mount();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Remind 2 overdue' }));
    expect(await screen.findByText('Here are 2 reminders to check.')).toBeInTheDocument();
    expect(messagesSent()).toEqual(['Send a payment reminder for overdue invoices']);
    view.unmount();
    localStorage.clear();
    routeTurns(() => [{ type: 'text', text: 'Hi' }], (url) => (url.endsWith('/starters') ? json({}, 500) : null));
    mount();
    expect(await screen.findByRole('button', { name: 'Draft a quote' })).toBeInTheDocument();
  });

  it('saves an expense only after the missing answers are tapped, and offers the next step', async () => {
    const CARD = '12121212-1212-4212-8212-121212121212';
    routeTurns(() => [{ type: 'card', id: CARD, card: {
      kind: 'expense', description: 'Fuel', amount: '45', date: '2026-11-09', vendorName: 'BP', currency: 'NZD', gst: null, gstRate: '15',
      categoryId: null, categories: [{ id: SARAH, name: 'Vehicle' }],
    } }], (url) => (url.endsWith('/api/ai/assistant/expenses') ? json({ id: INVOICE }, 201) : null));
    const view = mount();
    const user = await ask('I spent $45 on fuel at BP');
    expect(await screen.findByRole('button', { name: 'Save expense' })).toBeDisabled();
    expect(screen.getByText('Choose whether the price included GST')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Yes, 15% included' }));
    await user.click(screen.getByRole('button', { name: 'Vehicle' }));
    expect(callsTo('/expenses')).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Save expense' }));
    expect(await screen.findByText('Expense saved as pending under Expenses.')).toBeInTheDocument();
    const call = callsTo('/api/ai/assistant/expenses')[0];
    expect(JSON.parse(String((call[1] as RequestInit).body))).toEqual({ description: 'Fuel', amount: '45', date: '2026-11-09', vendorName: 'BP', categoryId: SARAH, gst: 'included' });
    expect((call[1] as RequestInit).headers).toMatchObject({ 'Idempotency-Key': `assistant-card-${CARD}` });
    expect(screen.getByRole('button', { name: 'Add another expense' })).toBeInTheDocument();
    expect(JSON.stringify(localStorage)).toContain(CARD);
    view.unmount();
  });

  it('records a payment for the reviewed amount and refuses more than is owing', async () => {
    const CARD = '12121212-1212-4212-8212-121212121212';
    routeTurns(() => [{ type: 'card', id: CARD, card: {
      kind: 'payment', invoiceId: INVOICE, invoiceNumber: 'INV-0005', customerName: 'Sarah Chen', balanceDue: '360.00', currency: 'NZD', amount: '360.00', date: '2026-11-09',
    } }], (url) => (url.endsWith('/api/payments') ? json({
      id: SARAH, invoiceId: INVOICE, invoiceNumber: 'INV-0005', customerId: SARAH, customerName: 'Sarah Chen', paymentMethod: 'cash', amount: '200', currency: 'NZD', paymentDate: '2026-11-09',
      referenceNumber: null, notes: null, status: 'completed', reversalReason: null, reversalDate: null, reversedAt: null, createdAt: '2026-11-09T00:00:00.000Z', updatedAt: '2026-11-09T00:00:00.000Z',
    }, 201) : null));
    mount();
    const user = await ask('Sarah paid');
    const amount = await screen.findByLabelText('Amount paid (NZD)');
    fireEvent.change(amount, { target: { value: '400' } });
    expect(screen.getByRole('button', { name: 'Record payment' })).toBeDisabled();
    fireEvent.change(amount, { target: { value: '200' } });
    expect(screen.getByText('Leaves $160.00 owing.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cash' }));
    await user.click(screen.getByRole('button', { name: 'Record $200.00' }));
    await waitFor(() => expect(callsTo('/api/payments')).toHaveLength(1));
    const call = callsTo('/api/payments')[0];
    expect(JSON.parse(String((call[1] as RequestInit).body))).toMatchObject({ invoiceId: INVOICE, amount: '200', paymentMethod: 'cash', paymentDate: '2026-11-09' });
    expect((call[1] as RequestInit).headers).toMatchObject({ 'Idempotency-Key': `assistant-card-${CARD}` });
  });

  it('emails a reminder only when Send is tapped, with the message escaped', async () => {
    const CARD = '12121212-1212-4212-8212-121212121212';
    routeTurns(() => [{ type: 'card', id: CARD, card: {
      kind: 'reminder', invoiceId: INVOICE, invoiceNumber: 'INV-0005', customerName: 'Sarah Chen', balanceDue: '360.00', currency: 'NZD', customerEmail: null,
      dueDate: '2026-11-01', daysOverdue: 8, subject: 'Payment reminder: invoice INV-0005', message: 'Hi Sarah,\n\nPlease pay <soon>.',
    } }], (url) => (url.endsWith('/remind') ? json({ error: { code: 'EMAIL_UNAVAILABLE', message: 'Email is not set up', requestId: 'r1' } }, 503) : null));
    mount();
    const user = await ask('Remind Sarah');
    expect(await screen.findByText(/8 days overdue/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send reminder' })).toBeDisabled();
    await user.type(screen.getByLabelText('Sarah Chen has no email saved. Send to'), 'sarah@example.test');
    expect(callsTo('/remind')).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Send reminder' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    const body = JSON.parse(String((callsTo('/remind')[0][1] as RequestInit).body));
    expect(body).toEqual({ to: ['sarah@example.test'], subject: 'Payment reminder: invoice INV-0005', html: '<p>Hi Sarah,</p><p>Please pay &lt;soon&gt;.</p>' });
    expect(screen.getByRole('button', { name: 'Send reminder' })).toBeEnabled();
  });

  it('drafts a quote with its own wording and opens the saved quote', async () => {
    routeTurns(() => [{ type: 'proposal', proposal: proposal({ kind: 'quote', status: 'needs_input', dueDate: null, totals: null, missing: ['dueDate'] }) }], (url) => (
      url.includes('/drafts') ? json({ id: INVOICE }) : url.includes('/preview') ? new Promise<Response>(() => undefined) : null
    ));
    mount();
    const user = await ask('Quote Sarah 3 hours plumbing');
    expect(await screen.findByRole('region', { name: 'Quote proposal' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '30 days' }));
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByRole('link', { name: 'Open quote' })).toHaveAttribute('href', `/quotes/${INVOICE}`);
    expect(screen.getByRole('button', { name: 'Draft another quote' })).toBeInTheDocument();
  });
});

function routeTurns(parts: () => unknown[], other: (url: string) => Promise<Response> | null = () => null) {
  fetchMock.mockImplementation((input: RequestInfo) => {
    const url = String(input);
    if (url.includes('/api/healthz')) return json(health('available'));
    const answered = other(url);
    if (answered) return answered;
    if (url.includes('/api/ai/assistant?')) return json({ conversationId: CONVO, parts: parts() });
    return json({}, 404);
  });
}

function callsTo(ending: string) {
  return fetchMock.mock.calls.filter((call) => String(call[0]).endsWith(ending));
}

function messagesSent(): string[] {
  return fetchMock.mock.calls.filter((call) => String(call[0]).includes('/api/ai/assistant?')).map((call) => JSON.parse(String((call[1] as RequestInit).body)).message);
}

function pricedPreview(overrides: Record<string, unknown> = {}) {
  return {
    proposalId: PROPOSAL,
    date: '2026-11-09',
    dueDate: '2026-11-13',
    taxInclusive: true,
    taxRate: '15',
    lines: [{ description: 'Plumbing', quantity: '4', rate: '120.00', taxRate: '15', tax: '62.61', total: '480.00' }],
    subtotal: '417.39',
    taxAmount: '62.61',
    total: '480.00',
    errors: [],
    ...overrides,
  };
}

function previewCalls() {
  return fetchMock.mock.calls.filter((call) => String(call[0]).includes('/preview'));
}
