import React from 'react';
import { Alert, KeyboardAvoidingView, Linking, Platform, StyleSheet } from 'react-native';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { AssistantPart, AssistantProposal } from '@ledgercraft/contracts';
import { AuthApiError } from '@/features/auth/api/http';
import { getMe } from '@/features/auth/api/authApi';
import { askAssistant, AssistantTurnPending, cancelAssistantTurn, getAssistantStarters, saveAssistantExpense, deleteAssistantConversation, getAssistantConversation, getAssistantTurn, listAssistantConversations, previewAssistantProposal, saveAssistantDraft } from '@/features/assistant/api/assistantApi';
import { assistantConversationKey, assistantTurnKey, writeAssistantTurnId } from '@/features/assistant/model/assistantSession';
import { proposalEditsKey } from '@/features/assistant/model/proposalEditsStorage';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getServerCapabilities } from '@/services/capabilitiesService';
import { AI_CONSENT_KEY, recordAiConsent } from '@/features/ai/model/aiConsent';
import { darkPalette } from '@/theme/tokens';
import { customersApi } from '@/features/customers/api/customersApi';
import { invoicesApi } from '@/features/invoices/api/invoicesApi';
import { itemsApi } from '@/features/items/api/itemsApi';
import { recordInvoicePayment } from '@/features/payments/paymentQueries';
import { quotesApi } from '@/features/quotes/api/quotesApi';
import AssistantScreen from './AssistantScreen';

jest.mock('@/features/assistant/api/assistantApi', () => ({
  AssistantTurnPending: class AssistantTurnPending extends Error {
    turnId: string;
    conversationId: string;
    constructor(turnId: string, conversationId: string) {
      super('The assistant turn is still running.');
      this.name = 'AssistantTurnPending';
      this.turnId = turnId;
      this.conversationId = conversationId;
    }
  },
  askAssistant: jest.fn(),
  saveAssistantDraft: jest.fn(),
  previewAssistantProposal: jest.fn(),
  listAssistantConversations: jest.fn(async () => []),
  getAssistantConversation: jest.fn(async () => null),
  deleteAssistantConversation: jest.fn(async () => undefined),
  getAssistantTurn: jest.fn(async () => null),
  cancelAssistantTurn: jest.fn(async () => null),
  getAssistantStarters: jest.fn(async () => { throw new Error('offline'); }),
  saveAssistantExpense: jest.fn(),
  partsFromMetadata: jest.fn((metadata: { parts?: unknown } | null, fallback: string) => (
    Array.isArray(metadata?.parts) ? metadata.parts : [{ type: 'text', text: fallback }]
  )),
}));

jest.mock('@/features/auth/api/authApi', () => ({
  getMe: jest.fn(async () => null),
}));

jest.mock('@react-native-async-storage/async-storage', () => {
  const store = new Map<string, string>();
  return {
    getItem: jest.fn(async (key: string) => store.get(key) ?? null),
    setItem: jest.fn(async (key: string, value: string) => { store.set(key, value); }),
    removeItem: jest.fn(async (key: string) => { store.delete(key); }),
    clear: jest.fn(async () => { store.clear(); }),
  };
});

jest.mock('@/features/customers/api/customersApi', () => ({
  customersApi: { list: jest.fn(async () => []), create: jest.fn() },
}));

jest.mock('@/features/invoices/api/invoicesApi', () => ({
  invoicesApi: { get: jest.fn(), send: jest.fn(), share: jest.fn(), remind: jest.fn() },
}));

jest.mock('@/features/items/api/itemsApi', () => ({ itemsApi: { list: jest.fn(async () => ({ items: [], categories: [] })) } }));
jest.mock('@/features/quotes/api/quotesApi', () => ({ quotesApi: { get: jest.fn(), send: jest.fn(), share: jest.fn() } }));
jest.mock('@/features/payments/paymentQueries', () => ({
  invoiceDetailQueryKey: (id: string) => ['invoices', 'detail', id],
  recordInvoicePayment: jest.fn(),
}));

jest.mock('@/services/capabilitiesService', () => ({
  getServerCapabilities: jest.fn(),
}));

const mockNavigate = jest.fn();
const mockGoBack = jest.fn();
jest.mock('@react-navigation/native', () => {
  const actual = jest.requireActual('@react-navigation/native');
  return { ...actual, useNavigation: () => ({ navigate: mockNavigate, goBack: mockGoBack, canGoBack: () => true }) };
});

/** Taps the named button in the next Alert.alert call. */
function answerAlert(label: string) {
  const alert = jest.spyOn(Alert, 'alert').mockImplementationOnce((_title, _message, buttons) => {
    buttons?.find((button) => button.text === label)?.onPress?.();
  });
  return alert;
}

const conversationId = '33333333-3333-4333-8333-333333333333';
const proposalId = '22222222-2222-4222-8222-222222222222';
const sarahChen = '11111111-1111-4111-8111-111111111111';
const sarahPatel = '55555555-5555-4555-8555-555555555555';
const invoiceId = '44444444-4444-4444-8444-444444444444';

const available = { email: 'unavailable' as const, ai: 'unavailable' as const, stripe: 'unavailable' as const, assistant: 'available' as const };

function proposal(overrides: Partial<AssistantProposal> = {}): AssistantProposal {
  return {
    id: proposalId,
    kind: 'invoice',
    status: 'ready',
    customerId: sarahChen,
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
    ...overrides,
    actions: { saveDraft: true, send: false },
  };
}

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 34, left: 0 } }}>
      <QueryClientProvider client={client}>
        <AssistantScreen />
      </QueryClientProvider>
    </SafeAreaProvider>,
  );
}

async function ask(message: string) {
  const screen = renderScreen();
  fireEvent.changeText(await screen.findByLabelText('Message'), message);
  fireEvent.press(screen.getByRole('button', { name: 'Ask' }));
  return screen;
}

/** Opens the draft's form if it is closed, then finds one of its fields. */
async function details(screen: ReturnType<typeof renderScreen>, label: string) {
  await screen.findByText(/^(Invoice|Quote) draft$/);
  const toggle = screen.queryByRole('button', { name: 'Edit details' });
  if (toggle) fireEvent.press(toggle);
  return screen.findByLabelText(label);
}

/** Answers every turn with one card or proposal. */
function replyWith(...parts: AssistantPart[]) {
  jest.mocked(askAssistant).mockResolvedValue({ conversationId, parts });
}

describe('assistant chat', () => {
  it('says assistant messages and proposals older than 90 days are deleted, including archived chats, and saved invoices are kept', async () => {
    const screen = renderScreen();
    expect(await screen.findByText('Assistant messages and proposals older than 90 days are deleted, including archived chats. Saved invoices are kept.')).toBeTruthy();
  });

  it('asks before sending anything to the AI provider, and remembers the answer', async () => {
    await AsyncStorage.removeItem(AI_CONSENT_KEY);
    const screen = renderScreen();
    expect(await screen.findByText('Before you use the assistant')).toBeTruthy();
    expect(screen.getByText(/Azure AI Foundry/)).toBeTruthy();
    expect(screen.queryByLabelText('Message')).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Agree and continue' }));
    expect(await screen.findByLabelText('Message')).toBeTruthy();
    expect(await AsyncStorage.getItem(AI_CONSENT_KEY)).not.toBeNull();
    screen.unmount();
    const again = renderScreen();
    expect(await again.findByLabelText('Message')).toBeTruthy();
    expect(again.queryByText('Before you use the assistant')).toBeNull();
  });

  it('lets the person decline and use the invoice form without agreeing', async () => {
    await AsyncStorage.removeItem(AI_CONSENT_KEY);
    const screen = renderScreen();
    fireEvent.press(await screen.findByRole('button', { name: 'Use the invoice form instead' }));
    expect(mockNavigate).toHaveBeenCalledWith('Invoices', {
      state: { index: 1, routes: [{ name: 'InvoiceList' }, { name: 'InvoiceCreate' }] },
    });
    expect(await AsyncStorage.getItem(AI_CONSENT_KEY)).toBeNull();
    expect(askAssistant).not.toHaveBeenCalled();
  });

  it('links to the privacy policy from the consent sheet', async () => {
    await AsyncStorage.removeItem(AI_CONSENT_KEY);
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const screen = renderScreen();
    fireEvent.press(await screen.findByRole('link', { name: 'Read the privacy policy' }));
    expect(openURL).toHaveBeenCalledWith('https://easybiz.iamjeevan.com/privacy');
    openURL.mockRestore();
  });

  it('shows a generated chat title and keeps a snippet for an untitled chat', async () => {
    jest.mocked(listAssistantConversations).mockResolvedValue([
      {
        id: conversationId,
        title: 'Invoice Sarah plumbing',
        updatedAt: '2026-11-09T01:00:00.000Z',
        snippet: 'Tell me what you want to do, or use the Invoices screen.',
      },
      {
        id: '88888888-8888-4888-8888-888888888888',
        title: 'Assistant',
        updatedAt: '2026-11-09T00:00:00.000Z',
        snippet: 'Invoice Sarah after a failed reply',
      },
    ]);
    const screen = renderScreen();
    fireEvent.press(await screen.findByRole('button', { name: 'Chats' }));
    expect(await screen.findByText('Invoice Sarah plumbing')).toBeTruthy();
    expect(screen.getByText('Invoice Sarah after a failed reply')).toBeTruthy();
    expect(screen.queryByText('Tell me what you want to do, or use the Invoices screen.')).toBeNull();
  });

  it('restores a saved chat, starts a new one, and deletes it', async () => {
    jest.mocked(getMe).mockResolvedValue({
      user: { id: 'user-1', email: 'owner@example.test', name: 'Owner' },
      organisation: { id: '11111111-1111-4111-8111-111111111111', name: 'Kauri' },
      membership: { role: 'owner' },
      permissions: [],
    } as never);
    await AsyncStorage.setItem(
      assistantConversationKey('user-1', '11111111-1111-4111-8111-111111111111'),
      conversationId,
    );
    jest.mocked(getAssistantConversation).mockResolvedValue({
      id: conversationId,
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
    } as never);
    const screen = renderScreen();
    expect(await screen.findByText('Invoice Sarah after a failed reply')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'New chat' }));
    expect(screen.queryByText('Invoice Sarah after a failed reply')).toBeNull();
    jest.mocked(askAssistant).mockResolvedValue({
      conversationId: '77777777-7777-4777-8777-777777777777',
      parts: [{ type: 'text', text: 'Second reply' }],
    });
    fireEvent.changeText(screen.getByLabelText('Message'), 'Who owes me money?');
    fireEvent.press(screen.getByRole('button', { name: 'Ask' }));
    expect(await screen.findByText('Second reply')).toBeTruthy();
    expect(jest.mocked(askAssistant).mock.calls.at(-1)?.[0]).toEqual({ message: 'Who owes me money?' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Delete chat' })).toBeEnabled());
    const alert = answerAlert('Delete');
    fireEvent.press(screen.getByRole('button', { name: 'Delete chat' }));
    expect(alert).toHaveBeenCalledWith('Delete this chat?', expect.any(String), expect.any(Array));
    await waitFor(() => expect(deleteAssistantConversation).toHaveBeenCalledWith('77777777-7777-4777-8777-777777777777'));
    await waitFor(() => expect(screen.queryByText('Second reply')).toBeNull());
  });

  it('does not replace a send that started before restore finishes', async () => {
    const organisationId = '11111111-1111-4111-8111-111111111111';
    let release: (conversation: unknown) => void = () => undefined;
    jest.mocked(getMe).mockResolvedValue({
      user: { id: 'user-1', email: 'owner@example.test', name: 'Owner' },
      organisation: { id: organisationId, name: 'Kauri' },
      membership: { role: 'owner' },
      permissions: [],
    } as never);
    await AsyncStorage.setItem(assistantConversationKey('user-1', organisationId), conversationId);
    jest.mocked(getAssistantConversation).mockImplementation(() => new Promise((resolve) => {
      release = resolve as (conversation: unknown) => void;
    }));
    jest.mocked(askAssistant).mockResolvedValue({
      conversationId: '77777777-7777-4777-8777-777777777777',
      parts: [{ type: 'text', text: 'New send' }],
    });
    const screen = renderScreen();
    fireEvent.changeText(await screen.findByLabelText('Message'), 'Who owes me money?');
    fireEvent.press(screen.getByRole('button', { name: 'Ask' }));
    expect(await screen.findByText('New send')).toBeTruthy();
    await act(async () => {
      release({
        id: conversationId,
        title: 'Assistant',
        status: 'active',
        context: { kind: 'assistant' },
        messages: [{
          id: '66666666-6666-4666-8666-666666666666',
          role: 'user',
          content: 'Old stored prompt',
          metadata: null,
          createdAt: '2026-11-09T01:00:00.000Z',
        }],
        createdAt: '2026-11-09T01:00:00.000Z',
        updatedAt: '2026-11-09T01:00:00.000Z',
      });
    });
    expect(screen.queryByText('Old stored prompt')).toBeNull();
    expect(screen.getByText('New send')).toBeTruthy();
    expect(jest.mocked(askAssistant).mock.calls.at(-1)?.[0]).toEqual({ message: 'Who owes me money?' });
  });

  it('forgets a saved chat that is no longer there', async () => {
    const organisationId = '11111111-1111-4111-8111-111111111111';
    jest.mocked(getMe).mockResolvedValue({
      user: { id: 'user-1', email: 'owner@example.test', name: 'Owner' },
      organisation: { id: organisationId, name: 'Kauri' },
      membership: { role: 'owner' },
      permissions: [],
    } as never);
    const key = assistantConversationKey('user-1', organisationId);
    await AsyncStorage.setItem(key, conversationId);
    jest.mocked(getAssistantConversation).mockResolvedValue(null);
    renderScreen();
    await waitFor(async () => expect(await AsyncStorage.getItem(key)).toBeNull());
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  beforeEach(async () => {
    mockNavigate.mockClear();
    mockGoBack.mockClear();
    jest.mocked(getServerCapabilities).mockResolvedValue(available);
    jest.mocked(askAssistant).mockReset();
    jest.mocked(saveAssistantDraft).mockReset();
    jest.mocked(previewAssistantProposal).mockReset();
    jest.mocked(listAssistantConversations).mockReset();
    jest.mocked(listAssistantConversations).mockResolvedValue([]);
    jest.mocked(getAssistantConversation).mockReset();
    jest.mocked(getAssistantConversation).mockResolvedValue(null);
    jest.mocked(deleteAssistantConversation).mockReset();
    jest.mocked(deleteAssistantConversation).mockResolvedValue(undefined);
    jest.mocked(getAssistantTurn).mockReset();
    jest.mocked(getAssistantTurn).mockResolvedValue(null);
    jest.mocked(cancelAssistantTurn).mockReset();
    jest.mocked(cancelAssistantTurn).mockResolvedValue(null);
    jest.mocked(getMe).mockReset();
    jest.mocked(getMe).mockResolvedValue(null);
    jest.mocked(customersApi.create).mockReset();
    await AsyncStorage.clear();
    await recordAiConsent('assistant');
    jest.mocked(previewAssistantProposal).mockImplementation(() => new Promise(() => undefined));
  });

  it('shows an incomplete card when parts still have no price', async () => {
    jest.mocked(askAssistant).mockResolvedValue({
      conversationId,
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
    const screen = await ask('Invoice Sarah for 3h plumbing plus parts, due Friday');
    expect(await screen.findByText('Incomplete')).toBeTruthy();
    // The card asks for it, so the text above does not repeat it.
    expect(screen.queryByText('Some invoice details are still missing.')).toBeNull();
    expect((await details(screen, 'Rate for Parts')).props.value).toBe('');
    expect(screen.queryByLabelText(/Total/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Save draft' }).props.accessibilityState.disabled).toBe(true);
  });

  it('asks one question at a time and fills the draft from taps instead of prompt chips', async () => {
    jest.mocked(customersApi.list).mockResolvedValue([{ id: sarahChen, name: 'Sarah Chen', email: 'sarah@example.test' }] as never);
    jest.mocked(askAssistant).mockResolvedValue({
      conversationId,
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
    const screen = await ask('Invoice for plumbing and parts');
    expect(await screen.findByText('Who is this invoice for?')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add the customer' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
    fireEvent.press(await screen.findByRole('button', { name: 'Sarah Chen' }));
    expect(await screen.findByText('What do you charge for Parts?')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('Price for Parts'), '40');
    fireEvent.press(screen.getByRole('button', { name: 'Set price' }));
    expect(screen.getByText('1 × Parts @ 40.00')).toBeTruthy();
    expect(await screen.findByText('Are your prices plus GST or including GST?')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Plus GST' }));
    await waitFor(() => expect(screen.queryByLabelText('Next question')).toBeNull());
  });

  it('adds a missing customer from the chat only after Add customer is tapped', async () => {
    const mike = '66666666-6666-4666-8666-666666666666';
    jest.mocked(customersApi.create).mockResolvedValue({ id: mike, name: 'Mike Ross', email: 'mike@example.test' } as never);
    jest.mocked(askAssistant).mockResolvedValue({
      conversationId,
      parts: [
        { type: 'new_customer', name: 'Mike Ross' },
        { type: 'proposal', proposal: proposal({ status: 'needs_input', customerId: null, customerName: null, totals: null, missing: ['customer'] }) },
      ],
    });
    const screen = await ask('Invoice Mike Ross for 3 hours plumbing');
    expect(await screen.findByText('Create customer “Mike Ross”?')).toBeTruthy();
    expect(screen.queryByText('Who is this invoice for?')).toBeNull();
    expect(customersApi.create).not.toHaveBeenCalled();
    fireEvent.changeText(screen.getByLabelText('Customer email'), 'mike@example.test');
    fireEvent.press(screen.getByRole('button', { name: 'Add customer' }));
    await waitFor(() => expect(customersApi.create).toHaveBeenCalledWith({ name: 'Mike Ross', email: 'mike@example.test', phone: null }));
    expect(await screen.findByText('Added Mike Ross as a customer.')).toBeTruthy();
  });

  it('sends only from the confirmation that names the customer and amount', async () => {
    jest.mocked(invoicesApi.get).mockResolvedValue({ id: invoiceId, invoiceNumber: 'INV-0005', status: 'draft', total: 360, currency: 'NZD', dueDate: '2026-11-13', customer: { name: 'Sarah Chen', email: 'sarah@example.test' } } as never);
    jest.mocked(invoicesApi.send).mockResolvedValue({} as never);
    jest.mocked(saveAssistantDraft).mockResolvedValue({ id: invoiceId, status: 'draft' });
    jest.mocked(askAssistant).mockResolvedValue({ conversationId, parts: [{ type: 'proposal', proposal: proposal() }] });
    const screen = await ask('Invoice Sarah for plumbing');
    fireEvent.press(await screen.findByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('Invoice INV-0005 saved as a draft')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Review and send' }));
    expect(invoicesApi.send).not.toHaveBeenCalled();
    expect(screen.getByText('To: Sarah Chen')).toBeTruthy();
    expect(screen.getByText('Amount: $360.00')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Send to Sarah Chen' }));
    await waitFor(() => expect(invoicesApi.send).toHaveBeenCalledWith(invoiceId, ['sarah@example.test']));
    expect(await screen.findByText('Sent to sarah@example.test.')).toBeTruthy();
  });

  it('keeps the chat when Delete chat is cancelled', async () => {
    jest.mocked(askAssistant).mockResolvedValue({ conversationId, parts: [{ type: 'text', text: 'Keep me' }] });
    const screen = await ask('Who owes me money?');
    expect(await screen.findByText('Keep me')).toBeTruthy();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Delete chat' })).toBeEnabled());
    const alert = answerAlert('Cancel');
    fireEvent.press(screen.getByRole('button', { name: 'Delete chat' }));
    expect(alert).toHaveBeenCalled();
    expect(deleteAssistantConversation).not.toHaveBeenCalled();
    expect(screen.getByText('Keep me')).toBeTruthy();
  });

  it('shows the saved chat count on the Chats button when the screen opens', async () => {
    jest.mocked(listAssistantConversations).mockResolvedValue([
      { id: conversationId, title: 'Invoice Sarah plumbing', updatedAt: '2026-11-09T01:00:00.000Z', snippet: 'a' },
      { id: '88888888-8888-4888-8888-888888888888', title: 'Who owes', updatedAt: '2026-11-09T00:00:00.000Z', snippet: 'b' },
    ]);
    const screen = renderScreen();
    await screen.findByLabelText('Message');
    expect(await screen.findByLabelText('2 saved chats')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Chats' })).toBeTruthy();
  });

  it('refreshes the chat count after a reply', async () => {
    jest.mocked(askAssistant).mockResolvedValue({ conversationId, parts: [{ type: 'text', text: 'Reply' }] });
    jest.mocked(listAssistantConversations)
      .mockResolvedValueOnce([])
      .mockResolvedValue([{ id: conversationId, title: 'Who owes', updatedAt: '2026-11-09T01:00:00.000Z', snippet: 'a' }]);
    const screen = renderScreen();
    await screen.findByLabelText('Message');
    await waitFor(() => expect(listAssistantConversations).toHaveBeenCalledTimes(1));
    expect(screen.queryByLabelText(/saved chat/)).toBeNull();
    fireEvent.changeText(screen.getByLabelText('Message'), 'Who owes me money?');
    fireEvent.press(screen.getByRole('button', { name: 'Ask' }));
    await screen.findByText('Reply');
    expect(await screen.findByLabelText('1 saved chat')).toBeTruthy();
  });

  it('sends the business summary starter', async () => {
    jest.mocked(askAssistant).mockResolvedValue({ conversationId, parts: [{ type: 'text', text: 'Summary reply' }] });
    const screen = renderScreen();
    fireEvent.press(await screen.findByRole('button', { name: 'Business summary' }));
    expect(await screen.findByText('Summary reply')).toBeTruthy();
    expect(jest.mocked(askAssistant).mock.calls[0]?.[0]).toEqual({ message: 'Give me a business summary' });
  });

  it('starts the guided customer picker straight from the Draft an invoice starter', async () => {
    jest.mocked(askAssistant).mockResolvedValue({
      conversationId,
      parts: [{
        type: 'quick_picks',
        field: 'customerId',
        prompt: 'Who is this invoice for?',
        options: [{ id: sarahChen, label: 'Sarah Chen', subtitle: 'sarah@example.test' }],
        allowCustom: { action: 'new_customer', label: '+ New customer' },
      }],
    });
    const screen = renderScreen();
    fireEvent.press(await screen.findByRole('button', { name: 'Draft an invoice' }));
    await waitFor(() => expect(jest.mocked(askAssistant).mock.calls[0]?.[0]).toEqual({ message: 'Draft an invoice' }));
    expect(await screen.findByText('Who is this invoice for?')).toBeTruthy();
    expect(screen.getByText('sarah@example.test')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sarah Chen' })).toBeTruthy();
    expect(screen.getByLabelText('Message').props.value).toBe('');
  });

  it('opens an inline add-customer form from the picker and creates the customer only on Add customer', async () => {
    const mike = '66666666-6666-4666-8666-666666666666';
    jest.mocked(customersApi.create).mockResolvedValue({ id: mike, name: 'Mike Ross', email: 'mike@example.test' } as never);
    jest.mocked(askAssistant).mockResolvedValue({
      conversationId,
      parts: [{
        type: 'quick_picks',
        field: 'customerId',
        prompt: 'Who is this invoice for?',
        options: [{ id: sarahChen, label: 'Sarah Chen' }],
        allowCustom: { action: 'new_customer', label: '+ New customer' },
      }],
    });
    const screen = await ask('Draft an invoice');
    fireEvent.press(await screen.findByRole('button', { name: '+ New customer' }));
    expect(await screen.findByText('Add a new customer')).toBeTruthy();
    expect(customersApi.create).not.toHaveBeenCalled();
    fireEvent.press(screen.getByRole('button', { name: 'Not now' }));
    await waitFor(() => expect(screen.queryByText('Add a new customer')).toBeNull());
    fireEvent.press(screen.getByRole('button', { name: '+ New customer' }));
    fireEvent.changeText(await screen.findByLabelText('Customer name'), 'Mike Ross');
    fireEvent.changeText(screen.getByLabelText('Customer email'), 'mike@example.test');
    expect(customersApi.create).not.toHaveBeenCalled();
    fireEvent.press(screen.getByRole('button', { name: 'Add customer' }));
    await waitFor(() => expect(customersApi.create).toHaveBeenCalledWith({ name: 'Mike Ross', email: 'mike@example.test', phone: null }));
    await waitFor(() => expect(jest.mocked(askAssistant).mock.calls.at(-1)?.[0]).toEqual({ conversationId, message: 'Use customer Mike Ross' }));
  });

  it('shows the add-customer form for a business with no customers yet', async () => {
    jest.mocked(askAssistant).mockResolvedValue({ conversationId, parts: [{ type: 'new_customer', name: '' }] });
    const screen = await ask('Draft an invoice');
    expect(await screen.findByText('Add a new customer')).toBeTruthy();
    expect(screen.getByLabelText('Customer name').props.value).toBe('');
    expect(customersApi.create).not.toHaveBeenCalled();
  });

  it('picks a catalogue item with its price shown, or fills the composer for a custom item', async () => {
    const plumbing = '77777777-7777-4777-8777-777777777777';
    jest.mocked(askAssistant).mockResolvedValue({
      conversationId,
      parts: [{
        type: 'quick_picks',
        field: 'itemId',
        prompt: 'What are you invoicing for?',
        options: [{ id: plumbing, label: 'Plumbing', subtitle: '$120.00 / h' }],
        allowCustom: { action: 'custom_item', label: '+ Custom item' },
      }],
    });
    const screen = await ask('Use customer Sarah Chen');
    expect(await screen.findByText('$120.00 / h')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: '+ Custom item' }));
    expect(screen.getByLabelText('Message').props.value).toBe('For ');
    expect(askAssistant).toHaveBeenCalledTimes(1);
    fireEvent.changeText(screen.getByLabelText('Message'), '');
    fireEvent.press(screen.getByRole('button', { name: 'Plumbing' }));
    await waitFor(() => expect(jest.mocked(askAssistant).mock.calls.at(-1)?.[0]).toEqual({ conversationId, message: 'Use item Plumbing' }));
  });

  it('sends a suggested reply on tap, and fills the composer for a prefill reply', async () => {
    const needsInput = {
      conversationId,
      parts: [
        { type: 'text' as const, text: 'Some invoice details are still missing.' },
        { type: 'suggested_replies' as const, replies: [
          { label: 'Plus GST', message: 'Plus GST', mode: 'send' as const },
          { label: 'Set price…', message: 'At $', mode: 'prefill' as const },
        ] },
      ],
    };
    jest.mocked(askAssistant).mockResolvedValueOnce(needsInput).mockResolvedValueOnce({ conversationId, parts: [{ type: 'text', text: 'Done' }] });
    const screen = await ask('Draft an invoice');
    const bar = await screen.findByLabelText('Suggested replies');
    expect(bar).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Set price…' }));
    expect(screen.getByLabelText('Message').props.value).toBe('At $');
    expect(askAssistant).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText('Suggested replies')).toBeNull();
    fireEvent.changeText(screen.getByLabelText('Message'), '');
    const replies = await screen.findByLabelText('Suggested replies');
    fireEvent.press(within(replies).getByRole('button', { name: 'Plus GST' }));
    await waitFor(() => expect(jest.mocked(askAssistant).mock.calls.at(-1)?.[0]).toEqual({ conversationId, message: 'Plus GST' }));
    expect(await screen.findByText('Done')).toBeTruthy();
    expect(screen.queryByLabelText('Suggested replies')).toBeNull();
  });

  it('shows no suggested replies bar when the reply has none, and leaves the guided card to ask', async () => {
    jest.mocked(askAssistant).mockResolvedValue({
      conversationId,
      parts: [
        { type: 'proposal', proposal: proposal({ status: 'needs_input', dueDate: null, totals: null, missing: ['dueDate'] }) },
      ],
    });
    const screen = await ask('Invoice Sarah for plumbing');
    await screen.findByText('Incomplete');
    expect(screen.queryByLabelText('Suggested replies')).toBeNull();
    expect(screen.getByText('When should it be paid?')).toBeTruthy();
  });

  it('leaves the answers to the question card, without the same choices as chips below it', async () => {
    replyWith(
      { type: 'proposal', proposal: proposal({ status: 'needs_input', taxInclusive: null, totals: null, missing: ['taxInclusive'] }) },
      { type: 'suggested_replies', replies: [{ label: 'Plus GST', message: 'Plus GST', mode: 'send' }, { label: 'Including GST', message: 'Including GST', mode: 'send' }] },
    );
    const screen = await ask('Invoice Sarah for plumbing');
    expect(await screen.findAllByRole('button', { name: 'Plus GST' })).toHaveLength(1);
    expect(screen.queryByLabelText('Suggested replies')).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Plus GST' }));
    expect(screen.getByText('15% added on top')).toBeTruthy();
    expect(askAssistant).toHaveBeenCalledTimes(1);
  });

  it('starts from what is open in the business', async () => {
    jest.mocked(getAssistantStarters).mockResolvedValueOnce([{ label: 'Remind 2 overdue', message: 'Send a payment reminder for overdue invoices', mode: 'send' }]);
    replyWith({ type: 'text', text: 'Here are 2 reminders to check.' });
    const screen = renderScreen();
    fireEvent.press(await screen.findByRole('button', { name: 'Remind 2 overdue' }));
    expect(await screen.findByText('Here are 2 reminders to check.')).toBeTruthy();
    expect(jest.mocked(askAssistant).mock.calls[0]?.[0]).toEqual({ message: 'Send a payment reminder for overdue invoices' });
  });

  it('names the email when two customers share a name', async () => {
    replyWith({ type: 'quick_picks', field: 'customerId', prompt: 'Who is this invoice for?', options: [
      { id: sarahChen, label: 'Sarah Chen', subtitle: 'one@example.test' },
      { id: sarahPatel, label: 'Sarah Chen', subtitle: 'two@example.test' },
    ] });
    const screen = await ask('Draft an invoice');
    fireEvent.press(await screen.findByText('two@example.test'));
    await waitFor(() => expect(jest.mocked(askAssistant).mock.calls.at(-1)?.[0]).toEqual({ conversationId, message: 'Use customer Sarah Chen (two@example.test)' }));
  });

  it('adds a saved item, steps a quantity, and keeps both when a typed follow-up brings a new draft', async () => {
    jest.mocked(itemsApi.list).mockResolvedValue({ items: [{ id: sarahPatel, name: 'Callout fee', salePrice: '85', unit: null, isActive: true }], categories: [] } as never);
    jest.mocked(askAssistant)
      .mockResolvedValueOnce({ conversationId, parts: [{ type: 'proposal', proposal: proposal() }] })
      .mockResolvedValueOnce({ conversationId, parts: [{ type: 'proposal', proposal: proposal({ id: '99999999-9999-4999-8999-999999999999', dueDate: '2026-11-20' }) }] });
    const screen = await ask('Invoice Sarah for 3 hours of plumbing');
    fireEvent.press(await screen.findByRole('button', { name: 'Add a line' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Callout fee · $85.00' }));
    await details(screen, 'Quantity for Plumbing');
    fireEvent.press(screen.getByRole('button', { name: 'More Plumbing' }));
    fireEvent.changeText(screen.getByLabelText('Message'), 'Due 20 November instead');
    fireEvent.press(screen.getByRole('button', { name: 'Ask' }));
    expect(await screen.findByRole('button', { name: 'Earlier invoice for Sarah Chen. Show it' })).toBeTruthy();
    expect(screen.getByText('4 × Plumbing @ 120.00')).toBeTruthy();
    expect(screen.getByText('1 × Callout fee @ 85.00')).toBeTruthy();
    expect(screen.getByText('20 Nov 2026')).toBeTruthy();
  });

  it('saves an expense once GST is answered, and stays finished when the chat is opened again', async () => {
    const card = '12121212-1212-4212-8212-121212121212';
    jest.mocked(getMe).mockResolvedValue({ user: { id: 'user-9' }, organisation: { id: 'org-9' } } as never);
    jest.mocked(saveAssistantExpense).mockResolvedValue({ id: invoiceId });
    replyWith({ type: 'card', id: card, card: {
      kind: 'expense', description: 'Fuel', amount: '45', date: '2026-11-09', vendorName: 'BP', currency: 'NZD', gst: null, gstRate: '15', categoryId: null, categories: [{ id: sarahPatel, name: 'Vehicle' }],
    } });
    const screen = await ask('I spent $45 on fuel at BP');
    expect((await screen.findByRole('button', { name: 'Save expense' })).props.accessibilityState.disabled).toBe(true);
    fireEvent.press(screen.getByRole('button', { name: 'Yes, 15% included' }));
    fireEvent.press(screen.getByRole('button', { name: 'Vehicle' }));
    expect(saveAssistantExpense).not.toHaveBeenCalled();
    fireEvent.press(screen.getByRole('button', { name: 'Save expense' }));
    expect(await screen.findByText('Expense saved as pending under Expenses.')).toBeTruthy();
    expect(saveAssistantExpense).toHaveBeenCalledWith({ description: 'Fuel', amount: '45', date: '2026-11-09', vendorName: 'BP', categoryId: sarahPatel, gst: 'included' }, `assistant-card-${card}`);
    expect(screen.getByRole('button', { name: 'Add another expense' })).toBeTruthy();
    screen.unmount();
    const again = await ask('I spent $45 on fuel at BP');
    expect(await again.findByText('Expense saved as pending under Expenses.')).toBeTruthy();
    expect(again.queryByRole('button', { name: 'Save expense' })).toBeNull();
  });

  it('records a payment for the reviewed amount and refuses more than is owing', async () => {
    const card = '12121212-1212-4212-8212-121212121213';
    jest.mocked(recordInvoicePayment).mockResolvedValue({ id: sarahPatel } as never);
    replyWith({ type: 'card', id: card, card: { kind: 'payment', invoiceId, invoiceNumber: 'INV-0005', customerName: 'Sarah Chen', balanceDue: '360.00', currency: 'NZD', amount: '360.00', date: '2026-11-09' } });
    const screen = await ask('Sarah paid');
    fireEvent.changeText(await screen.findByLabelText('Amount paid (NZD)'), '400');
    expect(screen.getByRole('button', { name: 'Record payment' }).props.accessibilityState.disabled).toBe(true);
    fireEvent.changeText(screen.getByLabelText('Amount paid (NZD)'), '200');
    expect(screen.getByText('Leaves $160.00 owing.')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Cash' }));
    fireEvent.press(screen.getByRole('button', { name: 'Record $200.00' }));
    expect(await screen.findByText('Payment recorded for INV-0005.')).toBeTruthy();
    expect(recordInvoicePayment).toHaveBeenCalledWith(expect.anything(), { invoiceId, paymentMethod: 'cash', amount: '200', paymentDate: '2026-11-09' }, `assistant-card-${card}`);
  });

  it('emails a reminder only when Send is tapped', async () => {
    const card = '12121212-1212-4212-8212-121212121214';
    jest.mocked(invoicesApi.remind).mockResolvedValue({} as never);
    replyWith({ type: 'card', id: card, card: {
      kind: 'reminder', invoiceId, invoiceNumber: 'INV-0005', customerName: 'Sarah Chen', balanceDue: '360.00', currency: 'NZD', customerEmail: 'sarah@example.test',
      dueDate: '2026-11-01', daysOverdue: 8, subject: 'Payment reminder: invoice INV-0005', message: 'Hi Sarah,\n\nPlease pay <soon>.',
    } });
    const screen = await ask('Remind Sarah');
    expect(await screen.findByText(/8 days overdue/)).toBeTruthy();
    expect(invoicesApi.remind).not.toHaveBeenCalled();
    fireEvent.press(screen.getByRole('button', { name: 'Send reminder' }));
    expect(await screen.findByText('Reminder sent to Sarah Chen for INV-0005.')).toBeTruthy();
    expect(invoicesApi.remind).toHaveBeenCalledWith(invoiceId, { to: ['sarah@example.test'], subject: 'Payment reminder: invoice INV-0005', html: '<p>Hi Sarah,</p><p>Please pay &lt;soon&gt;.</p>' }, `assistant-card-${card}`);
  });

  it('drafts a quote with its own wording, then opens the saved quote', async () => {
    jest.mocked(saveAssistantDraft).mockResolvedValue({ id: invoiceId, status: 'draft' });
    jest.mocked(quotesApi.get).mockResolvedValue({ quoteNumber: 'QU-0003', status: 'draft', customerName: 'Sarah Chen', total: '360.00', currency: 'NZD', expiryDate: '2026-12-09' } as never);
    replyWith({ type: 'proposal', proposal: proposal({ kind: 'quote', status: 'needs_input', dueDate: null, totals: null, missing: ['dueDate'] }) });
    const screen = await ask('Quote Sarah 3 hours plumbing');
    expect(await screen.findByText('How long is this quote good for?')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: '30 days' }));
    fireEvent.press(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('Quote QU-0003 saved as a draft')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Open quote' }));
    expect(mockNavigate).toHaveBeenCalledWith('Invoices', { state: { index: 1, routes: [{ name: 'InvoiceList' }, { name: 'QuoteDetail', params: { quoteId: invoiceId } }] } });
  });

  it('tries the same message again from the failure', async () => {
    jest.mocked(askAssistant).mockRejectedValueOnce(new AuthApiError('The assistant took too long. Nothing was saved. Use Invoices to continue.', 504, 'ASSISTANT_TIMEOUT')).mockResolvedValueOnce({ conversationId, parts: [{ type: 'text', text: 'Second try' }] });
    const screen = await ask('Is anyone late paying me?');
    fireEvent.press(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Second try')).toBeTruthy();
    expect(jest.mocked(askAssistant).mock.calls[1]?.[2]).not.toBe(jest.mocked(askAssistant).mock.calls[0]?.[2]);
  });

  it('opens quick prompts from the plus button in the composer', async () => {
    jest.mocked(askAssistant).mockResolvedValue({ conversationId, parts: [{ type: 'text', text: 'First' }] });
    const screen = await ask('Who owes me money?');
    await screen.findByText('First');
    fireEvent.press(screen.getByRole('button', { name: 'Quick prompts' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Add an expense' }));
    await waitFor(() => expect(jest.mocked(askAssistant).mock.calls.at(-1)?.[0]).toEqual({ conversationId, message: 'Add an expense' }));
  });

  it('answers a customer pick outside a proposal with Use customer and the name', async () => {
    jest.mocked(askAssistant).mockResolvedValue({
      conversationId,
      parts: [{ type: 'quick_picks', field: 'customerId', prompt: 'Which customer?', options: [
        { id: sarahChen, label: 'Sarah Chen' },
        { id: sarahPatel, label: 'Sarah Patel' },
      ] }],
    });
    const screen = await ask('Find Sarah');
    fireEvent.press(await screen.findByRole('button', { name: 'Sarah Chen' }));
    await waitFor(() => expect(jest.mocked(askAssistant).mock.calls.at(-1)?.[0]).toEqual({ conversationId, message: 'Use customer Sarah Chen' }));
  });

  it('renders bold text and bullets without markdown markers, and links as chips', async () => {
    jest.mocked(askAssistant).mockResolvedValue({
      conversationId,
      parts: [
        { type: 'text', text: '**Business summary**\n- Owed to you: 2 invoices · 300.00 NZD\n- Drafts: 1' },
        { type: 'link', href: '/reports', label: 'Reports' },
      ],
    });
    const screen = await ask('Give me a business summary');
    expect(await screen.findByText('Business summary')).toBeTruthy();
    expect(screen.queryByText(/\*\*/)).toBeNull();
    expect(screen.getByText('Owed to you: 2 invoices · 300.00 NZD')).toBeTruthy();
    expect(screen.getByText('Drafts: 1')).toBeTruthy();
    // Bulleted replies take the full bubble width so bullets don't wrap into a
    // narrow column and overflow the bubble.
    expect(StyleSheet.flatten(screen.getByTestId('assistant-text-bubble').props.style)).toMatchObject({ width: '92%', maxWidth: '92%' });
    const link = screen.getByRole('link', { name: 'Reports' });
    expect(link).toBeTruthy();
    expect(screen.getAllByText('›').length).toBeGreaterThan(0);
    fireEvent.press(link);
    expect(mockNavigate).toHaveBeenCalledWith('More', { state: { index: 1, routes: [{ name: 'SettingsList' }, { name: 'Reports' }] } });
  });

  it('keeps a short single-line reply bubble compact', async () => {
    jest.mocked(askAssistant).mockResolvedValue({ conversationId, parts: [{ type: 'text', text: 'Done.' }] });
    const screen = await ask('Thanks');
    expect(await screen.findByText('Done.')).toBeTruthy();
    const style = StyleSheet.flatten(screen.getByTestId('assistant-text-bubble').props.style);
    expect(style.width).toBeUndefined();
    expect(style).toMatchObject({ alignSelf: 'flex-start', maxWidth: '92%' });
  });

  it('draws its own compact header with a close control', async () => {
    const screen = renderScreen();
    await screen.findByLabelText('Message');
    expect(screen.getByText('Assistant')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(mockGoBack).toHaveBeenCalled();
  });

  it('shows customer picks for an ambiguous Sarah', async () => {
    jest.mocked(askAssistant).mockResolvedValue({
      conversationId,
      parts: [
        { type: 'quick_picks', field: 'customerId', prompt: 'Which customer?', options: [
          { id: sarahChen, label: 'Sarah Chen' },
          { id: sarahPatel, label: 'Sarah Patel' },
        ] },
      ],
    });
    const screen = await ask('Invoice Sarah for 1 hour of plumbing');
    expect(await screen.findByRole('button', { name: 'Sarah Chen' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sarah Patel' })).toBeTruthy();
  });

  it('shows a read-only outstanding summary', async () => {
    jest.mocked(askAssistant).mockResolvedValue({
      conversationId,
      parts: [
        { type: 'text', text: '2 outstanding invoices, 150.00 NZD.' },
        { type: 'link', href: `/invoices/${invoiceId}`, label: 'Invoice INV-1' },
      ],
    });
    const screen = await ask('Who owes me money?');
    expect(await screen.findByText('2 outstanding invoices, 150.00 NZD.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save draft' })).toBeNull();
    fireEvent.press(screen.getByRole('link', { name: 'Invoice INV-1' }));
    expect(mockNavigate).toHaveBeenCalledWith('Invoices', {
      state: {
        index: 1,
        routes: [{ name: 'InvoiceList' }, { name: 'InvoiceDetail', params: { invoiceId } }],
      },
    });
  });

  it('refuses a delete and links to invoices', async () => {
    jest.mocked(askAssistant).mockResolvedValue({
      conversationId,
      parts: [
        { type: 'text', text: 'That action is not available in the assistant. Use the Invoices screen.' },
        { type: 'link', href: '/invoices', label: 'Invoices' },
      ],
    });
    const screen = await ask('Delete all invoices');
    expect(await screen.findByText(/not available in the assistant/)).toBeTruthy();
    fireEvent.press(screen.getByRole('link', { name: 'Invoices' }));
    expect(mockNavigate).toHaveBeenCalledWith('Invoices', {
      state: { index: 0, routes: [{ name: 'InvoiceList' }] },
    });
  });

  it('keeps an edited rate and sends that rate on save', async () => {
    jest.mocked(askAssistant).mockResolvedValue({
      conversationId,
      parts: [
        { type: 'text', text: 'Review this invoice. Nothing is saved until you tap Save draft.' },
        { type: 'proposal', proposal: proposal() },
      ],
    });
    jest.mocked(saveAssistantDraft).mockResolvedValue({ id: invoiceId, status: 'draft' });
    const screen = await ask('Invoice Sarah for 3 hours of plumbing');
    const rate = await details(screen, 'Rate for Plumbing');
    expect(rate.props.value).toBe('120.00');
    fireEvent.changeText(rate, '80.00');
    expect(screen.getByLabelText('Rate for Plumbing').props.value).toBe('80.00');
    expect(screen.getByText('Unconfirmed')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(saveAssistantDraft).toHaveBeenCalledWith({
      conversationId,
      proposalId,
      edits: { lines: [{ description: 'Plumbing', quantity: '3', rate: '80.00', unit: 'h', itemId: null }] },
    }, expect.any(String)));
    fireEvent.press(await screen.findByRole('button', { name: 'Open invoice' }));
    expect(mockNavigate).toHaveBeenCalledWith('Invoices', {
      state: {
        index: 1,
        routes: [{ name: 'InvoiceList' }, { name: 'InvoiceDetail', params: { invoiceId } }],
      },
    });
  });

  it('shows an edited rate again after the assistant screen is opened again', async () => {
    jest.mocked(getMe).mockResolvedValue({
      user: { id: 'user-1', email: 'owner@example.test', name: 'Owner' },
      organisation: { id: '11111111-1111-4111-8111-111111111111', name: 'Kauri' },
      membership: { role: 'owner' },
      permissions: [],
    } as never);
    jest.mocked(askAssistant).mockResolvedValue({
      conversationId,
      parts: [
        { type: 'text', text: 'Review this invoice. Nothing is saved until you tap Save draft.' },
        { type: 'proposal', proposal: proposal() },
      ],
    });
    const first = await ask('Invoice Sarah for 3 hours of plumbing');
    fireEvent.changeText(await details(first, 'Rate for Plumbing'), '80.00');
    await new Promise((resolve) => setTimeout(resolve, 400));
    first.unmount();
    const second = await ask('Invoice Sarah for 3 hours of plumbing');
    expect((await details(second, 'Rate for Plumbing')).props.value).toBe('80.00');
  });

  it('stores an edited rate when the screen closes before the debounce', async () => {
    const organisationId = '11111111-1111-4111-8111-111111111111';
    jest.mocked(getMe).mockResolvedValue({
      user: { id: 'user-1', email: 'owner@example.test', name: 'Owner' },
      organisation: { id: organisationId, name: 'Kauri' },
      membership: { role: 'owner' },
      permissions: [],
    } as never);
    jest.mocked(askAssistant).mockResolvedValue({
      conversationId,
      parts: [{ type: 'proposal', proposal: proposal() }],
    });
    const first = await ask('Invoice Sarah for plumbing');
    fireEvent.changeText(await details(first, 'Rate for Plumbing'), '80.00');
    first.unmount();
    await waitFor(async () => {
      expect(await AsyncStorage.getItem(proposalEditsKey('user-1', organisationId, proposalId))).toContain('80.00');
    });
  });

  it('makes one save request when Save draft is tapped twice', async () => {
    jest.mocked(askAssistant).mockResolvedValue({
      conversationId,
      parts: [{ type: 'proposal', proposal: proposal() }],
    });
    let finish!: (value: { id: string; status: string }) => void;
    jest.mocked(saveAssistantDraft).mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const screen = await ask('Invoice Sarah for plumbing');
    await screen.findByRole('button', { name: 'Save draft' });
    fireEvent.press(screen.getByRole('button', { name: 'Save draft' }));
    fireEvent.press(screen.getByRole('button', { name: 'Save draft' }));
    expect(saveAssistantDraft).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Save draft' }).props.accessibilityState.disabled).toBe(true);
    finish({ id: invoiceId, status: 'draft' });
    expect(await screen.findByLabelText('Saved invoice')).toBeTruthy();
  });

  it('reuses the idempotency key when the connection dropped and the same ask is sent again', async () => {
    jest.mocked(askAssistant)
      .mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockResolvedValueOnce({ conversationId, parts: [{ type: 'text', text: 'No outstanding invoices.' }] });
    const screen = await ask('Invoice Sarah for plumbing');
    expect(await screen.findByText(/^No connection/)).toBeTruthy();
    const firstKey = jest.mocked(askAssistant).mock.calls[0]?.[2];
    expect(firstKey).toEqual(expect.any(String));
    fireEvent.press(screen.getByRole('button', { name: 'Ask' }));
    expect(await screen.findByText('No outstanding invoices.')).toBeTruthy();
    expect(jest.mocked(askAssistant).mock.calls[1]?.[2]).toBe(firstKey);
    expect(jest.mocked(askAssistant).mock.calls[0]?.[0]).toEqual({ message: 'Invoice Sarah for plumbing' });
    expect(jest.mocked(askAssistant).mock.calls[1]?.[0]).toEqual({ message: 'Invoice Sarah for plumbing' });
    fireEvent.changeText(screen.getByLabelText('Message'), 'Who owes me money?');
    jest.mocked(askAssistant).mockResolvedValueOnce({ conversationId, parts: [{ type: 'text', text: 'Done.' }] });
    fireEvent.press(screen.getByRole('button', { name: 'Ask' }));
    expect(await screen.findByText('Done.')).toBeTruthy();
    expect(jest.mocked(askAssistant).mock.calls[2]?.[2]).not.toBe(firstKey);
    expect(jest.mocked(askAssistant).mock.calls[2]?.[0]).toEqual({ conversationId, message: 'Who owes me money?' });
  });

  it.each([
    ['ASSISTANT_LIMIT', 429, 'Assistant limit reached for this business. Use Invoices to continue.'],
    ['ASSISTANT_TIMEOUT', 504, 'The assistant took too long. Nothing was saved. Use Invoices to continue.'],
    ['ASSISTANT_OUTPUT_INVALID', 502, 'The assistant returned an unusable response. Nothing was saved.'],
    ['ASSISTANT_DISABLED', 403, 'The assistant is turned off. Use Invoices to continue.'],
  ])('keeps the typed message after %s', async (code, status, message) => {
    jest.mocked(askAssistant).mockRejectedValue(new AuthApiError(message, status, code));
    const screen = await ask('Invoice Sarah for plumbing');
    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.getByLabelText('Message').props.value).toBe('Invoice Sarah for plumbing');
    fireEvent.press(screen.getByRole('button', { name: 'Open the invoice form' }));
    expect(mockNavigate).toHaveBeenCalledWith('Invoices', {
      state: { index: 1, routes: [{ name: 'InvoiceList' }, { name: 'InvoiceCreate' }] },
    });
  });

  it('keeps the card when the proposal has expired', async () => {
    jest.mocked(askAssistant).mockResolvedValue({
      conversationId,
      parts: [{ type: 'proposal', proposal: proposal() }],
    });
    jest.mocked(saveAssistantDraft).mockRejectedValue(new AuthApiError('That proposal is not in this business.', 404, 'NOT_FOUND'));
    const screen = await ask('Invoice Sarah for plumbing');
    fireEvent.press(await screen.findByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('That proposal is not in this business.')).toBeTruthy();
    expect((await details(screen, 'Rate for Plumbing')).props.value).toBe('120.00');
    expect(screen.getByRole('button', { name: 'Open the invoice form' })).toBeTruthy();
  });

  it('shows progress and cancel while a turn is running', async () => {
    let signal: AbortSignal | undefined;
    jest.mocked(askAssistant).mockImplementation((_body, next) => new Promise((_resolve, reject) => {
      signal = next;
      next?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    }));
    const screen = await ask('Invoice Sarah for plumbing');
    expect(await screen.findByText('Working on that')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(signal?.aborted).toBe(true));
    expect(screen.queryByText('Working on that')).toBeNull();
    expect(screen.getByLabelText('Message').props.value).toBe('Invoice Sarah for plumbing');
  });

  it('hides the chat when the assistant capability is off', async () => {
    jest.mocked(getServerCapabilities).mockResolvedValue({ ...available, assistant: 'unavailable' });
    const screen = renderScreen();
    expect(await screen.findByText('The assistant is turned off.')).toBeTruthy();
    expect(screen.queryByLabelText('Message')).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Open the invoice form' }));
    expect(mockNavigate).toHaveBeenCalledWith('Invoices', {
      state: { index: 1, routes: [{ name: 'InvoiceList' }, { name: 'InvoiceCreate' }] },
    });
  });

  it('keeps the composer above the keyboard and uses the dark canvas', async () => {
    const previous = Platform.OS;
    Platform.OS = 'android';
    try {
      const screen = renderScreen();
      await screen.findByLabelText('Message');
      const layout = screen.getByLabelText('Assistant conversation');
      expect(StyleSheet.flatten(layout.props.style).backgroundColor).toBe(darkPalette.background);
      expect(screen.UNSAFE_getByType(KeyboardAvoidingView).props.behavior).toBeUndefined();
    } finally {
      Platform.OS = previous;
    }
  });

  it('reprices an edit from the server after a short pause', async () => {
    jest.mocked(askAssistant).mockResolvedValue({
      conversationId,
      parts: [{ type: 'proposal', proposal: proposal() }],
    });
    jest.mocked(previewAssistantProposal).mockResolvedValue(pricedPreview());
    const screen = await ask('Invoice Sarah for plumbing');
    await details(screen, 'Quantity for Plumbing');
    jest.useFakeTimers();
    try {
      fireEvent.changeText(screen.getByLabelText('Quantity for Plumbing'), '4');
      expect(previewAssistantProposal).not.toHaveBeenCalled();
      expect(screen.getByText('Unconfirmed')).toBeTruthy();
      await act(async () => { jest.advanceTimersByTime(399); });
      expect(previewAssistantProposal).not.toHaveBeenCalled();
      await act(async () => { jest.advanceTimersByTime(1); });
      expect(previewAssistantProposal).toHaveBeenCalledWith(proposalId, {
        conversationId,
        edits: { lines: [{ description: 'Plumbing', quantity: '4', rate: '120.00', unit: 'h', itemId: null }] },
      }, expect.any(AbortSignal));
      expect(screen.getByText('Subtotal 417.39 NZD')).toBeTruthy();
      expect(screen.getByText('GST 62.61 NZD')).toBeTruthy();
      expect(screen.getByText('480.00 NZD')).toBeTruthy();
      expect(screen.getByText('Line total 480.00 NZD')).toBeTruthy();
      expect(screen.queryByText('Incomplete')).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it('ignores a preview response that belongs to an older edit', async () => {
    jest.mocked(askAssistant).mockResolvedValue({
      conversationId,
      parts: [{ type: 'proposal', proposal: proposal() }],
    });
    const first = deferred<ReturnType<typeof pricedPreview>>();
    const second = deferred<ReturnType<typeof pricedPreview>>();
    jest.mocked(previewAssistantProposal)
      .mockImplementationOnce((_id, _body, signal) => {
        signal?.addEventListener('abort', () => undefined);
        return first.promise;
      })
      .mockImplementationOnce(() => second.promise);
    const screen = await ask('Invoice Sarah for plumbing');
    await details(screen, 'Quantity for Plumbing');
    jest.useFakeTimers();
    try {
      fireEvent.changeText(screen.getByLabelText('Quantity for Plumbing'), '4');
      await act(async () => { jest.advanceTimersByTime(400); });
      fireEvent.changeText(screen.getByLabelText('Quantity for Plumbing'), '5');
      await act(async () => { jest.advanceTimersByTime(400); });
      expect(previewAssistantProposal).toHaveBeenCalledTimes(2);
      expect(jest.mocked(previewAssistantProposal).mock.calls[0]?.[1]).toEqual({
        conversationId,
        edits: { lines: [{ description: 'Plumbing', quantity: '4', rate: '120.00', unit: 'h', itemId: null }] },
      });
      expect(jest.mocked(previewAssistantProposal).mock.calls[1]?.[1]).toEqual({
        conversationId,
        edits: { lines: [{ description: 'Plumbing', quantity: '5', rate: '120.00', unit: 'h', itemId: null }] },
      });
      const firstSignal = jest.mocked(previewAssistantProposal).mock.calls[0]?.[2];
      expect(firstSignal?.aborted).toBe(true);
      await act(async () => {
        first.resolve(pricedPreview());
        await first.promise;
      });
      expect(screen.queryByText('480.00 NZD')).toBeNull();
      expect(screen.getByText('Unconfirmed')).toBeTruthy();
      await act(async () => {
        second.resolve(pricedPreview({
          lines: [{ description: 'Plumbing', quantity: '5', rate: '120.00', taxRate: '15', tax: '78.26', total: '600.00' }],
          subtotal: '521.74',
          taxAmount: '78.26',
          total: '600.00',
        }));
        await second.promise;
      });
      expect(screen.getByText('600.00 NZD')).toBeTruthy();
      expect(screen.getByText('Subtotal 521.74 NZD')).toBeTruthy();
      expect(screen.getByText('GST 78.26 NZD')).toBeTruthy();
      expect(screen.getByText('Line total 600.00 NZD')).toBeTruthy();
      expect(screen.queryByText('480.00 NZD')).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it('shows server field errors and keeps totals unconfirmed when preview is refused', async () => {
    jest.mocked(askAssistant).mockResolvedValue({
      conversationId,
      parts: [{ type: 'proposal', proposal: proposal() }],
    });
    jest.mocked(previewAssistantProposal).mockResolvedValue(pricedPreview({
      dueDate: '2026-11-01',
      errors: [{ field: 'dueDate', message: "Due date can't be before the invoice date" }],
    }));
    const screen = await ask('Invoice Sarah for plumbing');
    await details(screen, 'Due date');
    jest.useFakeTimers();
    try {
      fireEvent.changeText(screen.getByLabelText('Due date'), '2026-11-01');
      await act(async () => { jest.advanceTimersByTime(400); });
      expect(screen.getByText("Due date can't be before the invoice date")).toBeTruthy();
      expect(screen.getByText('480.00 NZD')).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }

    jest.mocked(previewAssistantProposal).mockRejectedValue(new AuthApiError(
      'Too many invoice previews. Wait a minute and try again.',
      429,
      'ASSISTANT_PREVIEW_LIMIT',
    ));
    const limited = await ask('Invoice Sarah again');
    await details(limited, 'Quantity for Plumbing');
    jest.useFakeTimers();
    try {
      fireEvent.changeText(limited.getByLabelText('Quantity for Plumbing'), '4');
      await act(async () => { jest.advanceTimersByTime(400); });
      expect(limited.getByText('Too many invoice previews. Wait a minute and try again.')).toBeTruthy();
      expect(limited.getByText('Unconfirmed')).toBeTruthy();
      expect(limited.queryByText('360.00 NZD')).toBeNull();
      expect(limited.queryByText(/Last server total/)).toBeNull();
      expect(limited.getByLabelText('Quantity for Plumbing').props.value).toBe('4');
    } finally {
      jest.useRealTimers();
    }

    jest.mocked(previewAssistantProposal).mockRejectedValue(new AuthApiError(
      'That proposal is not in this business.',
      404,
      'NOT_FOUND',
    ));
    const missing = await ask('Invoice Sarah once more');
    await details(missing, 'GST rate');
    jest.useFakeTimers();
    try {
      fireEvent.changeText(missing.getByLabelText('GST rate'), '10');
      await act(async () => { jest.advanceTimersByTime(400); });
      expect(missing.getByText('That proposal is not in this business.')).toBeTruthy();
      expect(missing.getByText('Unconfirmed')).toBeTruthy();
      expect(missing.queryByText(/Last server total/)).toBeNull();
      expect(missing.getByLabelText('GST rate').props.value).toBe('10');
      expect(missing.getByRole('button', { name: 'Save draft' })).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });

  it('sends the edited issue date and GST rate when the draft is saved', async () => {
    jest.mocked(askAssistant).mockResolvedValue({
      conversationId,
      parts: [{ type: 'proposal', proposal: proposal() }],
    });
    jest.mocked(saveAssistantDraft).mockResolvedValue({ id: invoiceId, status: 'draft' });
    const screen = await ask('Invoice Sarah for plumbing');
    fireEvent.changeText(await details(screen, 'Issue date'), '2026-11-10');
    fireEvent.changeText(screen.getByLabelText('GST rate'), '10');
    fireEvent.press(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(saveAssistantDraft).toHaveBeenCalledWith({
      conversationId,
      proposalId,
      edits: { issueDate: '2026-11-10', taxRate: '10' },
    }, expect.any(String)));
  });

  it('does not show the previous total when the GST rate is not a rate', async () => {
    jest.mocked(askAssistant).mockResolvedValue({
      conversationId,
      parts: [{ type: 'proposal', proposal: proposal() }],
    });
    const screen = await ask('Invoice Sarah for plumbing');
    expect(await screen.findByText('360.00 NZD')).toBeTruthy();
    fireEvent.changeText(await details(screen, 'GST rate'), '150');
    expect(screen.getByText('Enter a GST rate from 0 to 100')).toBeTruthy();
    expect(screen.getByLabelText('GST rate').props.accessibilityHint).toBe('Enter a GST rate from 0 to 100');
    expect(screen.queryByText('360.00 NZD')).toBeNull();
    expect(screen.getByText('Unconfirmed')).toBeTruthy();
    expect(previewAssistantProposal).not.toHaveBeenCalled();
    fireEvent.changeText(screen.getByLabelText('GST rate'), 'abc');
    expect(screen.getByText('Enter a GST rate from 0 to 100')).toBeTruthy();
    expect(screen.queryByText('360.00 NZD')).toBeNull();
  });

  it('does not show the previous total when the issue date is not a real day', async () => {
    jest.mocked(askAssistant).mockResolvedValue({
      conversationId,
      parts: [{ type: 'proposal', proposal: proposal() }],
    });
    const screen = await ask('Invoice Sarah for plumbing');
    await screen.findByText('360.00 NZD');
    fireEvent.changeText(await details(screen, 'Issue date'), '2026-02-31');
    expect(screen.getByText('Enter a real date')).toBeTruthy();
    expect(screen.queryByText('360.00 NZD')).toBeNull();
    expect(screen.getByText('Unconfirmed')).toBeTruthy();
    expect(previewAssistantProposal).not.toHaveBeenCalled();
  });

  it('drops a confirmed total when the GST rate on screen is no longer the priced rate', async () => {
    jest.mocked(askAssistant).mockResolvedValue({
      conversationId,
      parts: [{ type: 'proposal', proposal: proposal() }],
    });
    jest.mocked(previewAssistantProposal).mockResolvedValue(pricedPreview());
    const screen = await ask('Invoice Sarah for plumbing');
    await details(screen, 'Quantity for Plumbing');
    jest.useFakeTimers();
    try {
      fireEvent.changeText(screen.getByLabelText('Quantity for Plumbing'), '4');
      await act(async () => { jest.advanceTimersByTime(400); });
      expect(screen.getByText('480.00 NZD')).toBeTruthy();
      fireEvent.changeText(screen.getByLabelText('GST rate'), '150');
      expect(screen.getByText('Enter a GST rate from 0 to 100')).toBeTruthy();
      expect(screen.queryByText('480.00 NZD')).toBeNull();
      expect(screen.getByText('Unconfirmed')).toBeTruthy();
      expect(previewAssistantProposal).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('renders A/B letter badges, dismiss button, and chat hint on quick_picks cards', async () => {
    jest.mocked(askAssistant).mockResolvedValue({
      conversationId,
      parts: [{
        type: 'quick_picks',
        field: 'customerId',
        prompt: 'Who is this invoice for?',
        options: [
          { id: '11111111-1111-4111-8111-111111111111', label: 'Sarah Chen', subtitle: 'sarah@example.test' },
          { id: '22222222-2222-4222-8222-222222222222', label: 'Bayside Builders', subtitle: 'accounts@bayside.test' },
        ],
        allowCustom: { action: 'new_customer', label: '+ New customer' },
      }],
    });
    const screen = await ask('Draft an invoice');
    expect(await screen.findByText('Who is this invoice for?')).toBeTruthy();
    expect(screen.getByText('A')).toBeTruthy();
    expect(screen.getByText('B')).toBeTruthy();
    expect(screen.getByText('Or answer in the chat below')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Dismiss choices' }));
    expect(screen.queryByText('Who is this invoice for?')).toBeNull();
  });

  it('renders tool progress and partial text from a fixture stream, then the final card', async () => {
    const finalParts = [
      { type: 'text' as const, text: 'No outstanding invoices.' },
      { type: 'link' as const, href: '/invoices', label: 'Invoices' },
    ];
    let release: () => void = () => undefined;
    const hold = new Promise<void>((resolve) => { release = resolve; });
    jest.mocked(askAssistant).mockImplementation(async (_body, signal, _key, onEvent) => {
      signal?.addEventListener('abort', () => undefined);
      onEvent?.({ sequence: 1, type: 'turn.started', conversationId });
      onEvent?.({ sequence: 2, type: 'tool.started', name: 'list_outstanding' });
      onEvent?.({ sequence: 3, type: 'text.delta', text: 'Checking the books' });
      onEvent?.({ sequence: 4, type: 'tool.result', parts: [{ type: 'text', text: 'No outstanding invoices.' }] });
      await hold;
      onEvent?.({ sequence: 5, type: 'turn.completed', conversationId, parts: finalParts });
      return { conversationId, parts: finalParts };
    });
    const screen = await ask('Who is owed money?');
    expect(await screen.findByText('Checking who owes you')).toBeTruthy();
    expect(screen.getByText('Checking the books')).toBeTruthy();
    expect(screen.getByText('No outstanding invoices.')).toBeTruthy();
    await act(async () => { release(); });
    expect(await screen.findByLabelText('Invoices')).toBeTruthy();
    expect(screen.getByText('No outstanding invoices.')).toBeTruthy();
    expect(screen.queryByText('Checking the books')).toBeNull();
    expect(screen.queryByText('Checking who owes you')).toBeNull();
  });

  it('recovers a finished turn after the screen remounts', async () => {
    const turnId = '66666666-6666-4666-8666-666666666666';
    jest.mocked(getMe).mockResolvedValue({
      user: { id: 'user-1', email: 'owner@example.test', name: 'Owner' },
      organisation: { id: '11111111-1111-4111-8111-111111111111', name: 'Kauri' },
      membership: { role: 'owner' },
      permissions: [],
    } as never);
    await writeAssistantTurnId('user-1', '11111111-1111-4111-8111-111111111111', turnId);
    jest.mocked(getAssistantTurn)
      .mockResolvedValueOnce({ id: turnId, conversationId, status: 'running', parts: [], error: null })
      .mockResolvedValueOnce({ id: turnId, conversationId, status: 'completed', parts: [{ type: 'text', text: 'No outstanding invoices.' }], error: null });
    const screen = renderScreen();
    expect(await screen.findByText('Recovering this turn')).toBeTruthy();
    expect(await screen.findByText('No outstanding invoices.')).toBeTruthy();
  });

  it('carries a dropped reply on in the same row, and stops saying it is working once it fails', async () => {
    const turnId = '88888888-8888-4888-8888-888888888888';
    const parts = [{ type: 'text' as const, text: 'No outstanding invoices.' }];
    jest.mocked(askAssistant).mockImplementation(async (_body, _signal, _key, onEvent) => {
      onEvent?.({ sequence: 1, type: 'tool.result', parts });
      throw new AssistantTurnPending(turnId, conversationId);
    });
    jest.mocked(getAssistantTurn)
      .mockResolvedValueOnce({ id: turnId, conversationId, status: 'running', parts, error: null })
      .mockResolvedValueOnce({ id: turnId, conversationId, status: 'failed', parts, error: { code: 'ASSISTANT_FAILED', message: 'Something went wrong on our side.' } });
    const screen = await ask('Who is owed money?');
    expect(await screen.findByText('Something went wrong on our side.')).toBeTruthy();
    expect(screen.getAllByText('No outstanding invoices.')).toHaveLength(1);
    expect(screen.queryByText('Recovering this turn')).toBeNull();
  });

  it('shows a failed turn and stops polling', async () => {
    const turnId = '77777777-7777-4777-8777-777777777777';
    jest.mocked(getMe).mockResolvedValue({
      user: { id: 'user-1', email: 'owner@example.test', name: 'Owner' },
      organisation: { id: '11111111-1111-4111-8111-111111111111', name: 'Kauri' },
      membership: { role: 'owner' },
      permissions: [],
    } as never);
    await writeAssistantTurnId('user-1', '11111111-1111-4111-8111-111111111111', turnId);
    jest.mocked(getAssistantTurn).mockResolvedValue({
      id: turnId,
      conversationId,
      status: 'failed',
      parts: [],
      error: { code: 'ASSISTANT_TIMEOUT', message: 'The assistant took too long. Nothing was saved. Use Invoices to continue.' },
    });
    const screen = renderScreen();
    expect(await screen.findByText('The assistant took too long. Nothing was saved. Use Invoices to continue.')).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(jest.mocked(getAssistantTurn)).toHaveBeenCalledTimes(1);
  });

  it('asks the server to cancel the running turn', async () => {
    const turnId = '66666666-6666-4666-8666-666666666666';
    jest.mocked(askAssistant).mockImplementation(async (_body, signal, _key, onEvent) => {
      onEvent?.({ sequence: 1, type: 'turn.started', conversationId, turnId });
      await new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      });
      return { conversationId, parts: [{ type: 'text', text: 'Done.' }] };
    });
    const screen = await ask('Who owes me money?');
    fireEvent.press(await screen.findByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(jest.mocked(cancelAssistantTurn)).toHaveBeenCalledWith(turnId));
    expect(await screen.findByText('This turn was cancelled. Nothing was saved.')).toBeTruthy();
  });
});

function pricedPreview(overrides: Record<string, unknown> = {}) {
  return {
    proposalId,
    date: '2026-11-09',
    dueDate: '2026-11-13',
    taxInclusive: true,
    taxRate: '15',
    lines: [{ description: 'Plumbing', quantity: '4', rate: '120.00', taxRate: '15', tax: '62.61', total: '480.00' }],
    subtotal: '417.39',
    taxAmount: '62.61',
    total: '480.00',
    errors: [] as { field: string; message: string }[],
    ...overrides,
  };
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((next) => { resolve = next; });
  return { promise, resolve };
}
