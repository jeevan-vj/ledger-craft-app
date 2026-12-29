import React from 'react';
import type { QuoteRequestDto } from '@ledgercraft/contracts';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Alert } from 'react-native';
import { apiRequest, AuthApiError } from '@/features/auth/api/http';
import { businessProfileApi } from '@/features/business-profile/api/businessProfileApi';
import { useStore } from '@/store';
import QuoteFormScreen from './QuoteFormScreen';
import QuoteListScreen from './QuoteListScreen';
import QuoteRequestsScreen from './QuoteRequestsScreen';

const mockNavigation = { navigate: jest.fn(), replace: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() };
let mockRoute: { name: string; params?: object } = { name: 'QuoteCreate' };

jest.mock('@/features/auth/api/http', () => ({ ...jest.requireActual('@/features/auth/api/http'), apiRequest: jest.fn() }));
jest.mock('@/hooks/useTabScreenInsets', () => ({ useTabScreenInsets: () => ({ bottomPadding: 0 }) }));
jest.mock('@/features/business-profile/api/businessProfileApi', () => ({
  ...jest.requireActual('@/features/business-profile/api/businessProfileApi'),
  businessProfileApi: { get: jest.fn() },
}));
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => mockNavigation,
  useRoute: () => mockRoute,
}));
// Native pickers and the PDF preview are not part of this flow.
jest.mock('@/components/customers/CustomerPicker', () => ({ CustomerPicker: () => null }));
jest.mock('@/components/items/ItemPicker', () => ({ ItemPicker: () => null }));
jest.mock('@/components/ui/SmartDatePicker', () => ({ SmartDatePicker: () => null }));
jest.mock('@/components/invoice/InvoicePreviewWithTemplates', () => ({ __esModule: true, default: () => null }));

const request: QuoteRequestDto = {
  id: 'request-1', sourceId: 'source-1', sourceName: 'Main website', requestId: 'web-1',
  name: 'Sam Lee', email: 'sam@example.com', phone: '021 000 0000', message: 'Paint two bedrooms',
  items: [{ description: 'Paint bedroom', quantity: '2.5' }],
  status: 'new', quoteId: null, quoteNumber: null,
  createdAt: '2026-12-27T01:00:00.000Z', updatedAt: '2026-12-27T01:00:00.000Z',
};
const counts = { new: 1, quoted: 0, dismissed: 0 };
const sam = { id: 'customer-sam', name: 'Sam Lee', email: 'sam@example.com' };

type Handler = (init?: RequestInit) => unknown;
let routes: Record<string, Handler>;
const calls = (method: string) => jest.mocked(apiRequest).mock.calls.filter(([, init]) => init?.method === method);
const listPath = (status: string, offset = 0) => `/api/quote-requests?status=${status}&limit=50&offset=${offset}`;

const clients: QueryClient[] = [];
function show(screen: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  clients.push(client);
  return render(<QueryClientProvider client={client}>{screen}</QueryClientProvider>);
}

beforeEach(() => {
  jest.clearAllMocks();
  act(() => useStore.setState({ permissions: ['invoices.read', 'invoices.write'] }));
  jest.mocked(businessProfileApi.get).mockResolvedValue({ defaultTaxRate: 15, currency: 'NZD' } as never);
  routes = {
    [listPath('new')]: () => ({ requests: [request], counts }),
    '/api/quote-requests/request-1': () => request,
    '/api/customers': () => ({ customers: [{ id: 'customer-other', name: 'Another Customer' }] }),
    '/api/quotes/next-number': () => ({ quoteNumber: 'QUO-1' }),
    '/api/quotes': () => ({ quotes: [], counts: {} }),
  };
  jest.mocked(apiRequest).mockImplementation((async (path: string, init?: RequestInit) => {
    const handler = routes[path];
    if (!handler) throw new Error(`Unexpected request ${path}`);
    return handler(init);
  }) as never);
});
afterEach(() => { for (const client of clients.splice(0)) client.clear(); });

describe('requests list', () => {
  it('shows a request and starts a quote for the matched customer', async () => {
    routes['/api/quote-requests/request-1/customer'] = () => ({ customer: sam, created: true });
    const screen = show(<QuoteRequestsScreen />);
    expect(screen.getByLabelText('Loading quote requests')).toBeTruthy();
    expect(await screen.findByText('Paint two bedrooms')).toBeTruthy();
    expect(screen.getByText('New 1')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Create quote, Sam Lee'));
    await waitFor(() => expect(mockNavigation.navigate).toHaveBeenCalledWith('QuoteCreate', {
      requestId: 'request-1', customerId: 'customer-sam', customerName: 'Sam Lee',
    }));
  });

  it('dismisses a request and moves it back', async () => {
    let status = 'new';
    routes[listPath('new')] = () => ({ requests: status === 'new' ? [request] : [], counts });
    routes[listPath('dismissed')] = () => ({ requests: status === 'dismissed' ? [{ ...request, status }] : [], counts });
    routes['/api/quote-requests/request-1'] = (init) => {
      status = JSON.parse(String(init?.body)).status;
      return { ...request, status };
    };
    const screen = show(<QuoteRequestsScreen />);
    fireEvent.press(await screen.findByLabelText('Dismiss, Sam Lee'));
    expect(await screen.findByText('No new requests')).toBeTruthy();
    fireEvent.press(screen.getByText(/^Dismissed/));
    fireEvent.press(await screen.findByLabelText('Move back to New, Sam Lee'));
    expect(await screen.findByText('No dismissed requests')).toBeTruthy();
    expect(status).toBe('new');
  });

  it('opens the quote of a quoted request, and gives read-only people no write actions', async () => {
    act(() => useStore.setState({ permissions: ['invoices.read'] }));
    routes[listPath('quoted')] = () => ({ requests: [{ ...request, status: 'quoted', quoteId: 'quote-9', quoteNumber: 'QUO-9' }], counts });
    const screen = show(<QuoteRequestsScreen />);
    await screen.findByText('Sam Lee');
    expect(screen.queryByText('Create quote')).toBeNull();
    expect(screen.queryByText('Dismiss')).toBeNull();
    fireEvent.press(screen.getByText(/^Quoted/));
    fireEvent.press(await screen.findByText('View QUO-9'));
    expect(mockNavigation.navigate).toHaveBeenCalledWith('QuoteDetail', { quoteId: 'quote-9' });
  });

  it('can retry a failed load, and reports a failed action', async () => {
    routes[listPath('new')] = () => { throw new Error('No connection'); };
    const screen = show(<QuoteRequestsScreen />);
    expect(await screen.findByText('No connection')).toBeTruthy();
    routes[listPath('new')] = () => ({ requests: [request], counts });
    fireEvent.press(screen.getByText('Try again'));
    routes['/api/quote-requests/request-1/customer'] = () => { throw new Error('Customer failed'); };
    fireEvent.press(await screen.findByLabelText('Create quote, Sam Lee'));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('Could not update the request', 'Customer failed'));
    expect(mockNavigation.navigate).not.toHaveBeenCalled();
  });

  it('loads the next page', async () => {
    const two = { ...counts, new: 2 };
    routes[listPath('new')] = () => ({ requests: [request], counts: two });
    routes[listPath('new', 1)] = () => ({ requests: [{ ...request, id: 'request-2', name: 'Ana Moe' }], counts: two });
    const screen = show(<QuoteRequestsScreen />);
    fireEvent.press(await screen.findByText('Load more'));
    expect(await screen.findByText('Ana Moe')).toBeTruthy();
    expect(screen.queryByText('Load more')).toBeNull();
  });
});

it('links to new requests from the quotes list', async () => {
  const screen = show(<QuoteListScreen />);
  fireEvent.press(await screen.findByLabelText('Quote requests, 1 new'));
  expect(mockNavigation.navigate).toHaveBeenCalledWith('QuoteRequests');
});

describe('quote form from a request', () => {
  const header = () => render(mockNavigation.setOptions.mock.calls.at(-1)![0].header());
  beforeEach(() => {
    mockRoute = { name: 'QuoteCreate', params: { requestId: 'request-1', customerId: 'customer-sam', customerName: 'Sam Lee' } };
  });

  it('fills in the request and saves against it, even when the customer list is stale', async () => {
    routes['/api/quote-requests/request-1/quote'] = () => ({ id: 'quote-1' });
    const screen = show(<QuoteFormScreen />);
    expect(await screen.findByText('Request from Sam Lee')).toBeTruthy();
    expect(screen.getByLabelText('Customer Sam Lee')).toBeTruthy();
    fireEvent.press(header().getByText('Save'));
    await waitFor(() => expect(mockNavigation.replace).toHaveBeenCalledWith('QuoteDetail', { quoteId: 'quote-1' }));
    const [[path, init]] = calls('POST');
    expect(path).toBe('/api/quote-requests/request-1/quote');
    expect((init!.headers as Record<string, string>)['Idempotency-Key']).toBeTruthy();
    const body = JSON.parse(String(init!.body));
    expect(body).toMatchObject({
      customerId: 'customer-sam', taxRate: '15.00', currency: 'NZD', notes: null,
      items: [{ description: 'Paint bedroom', quantity: '2.50', rate: '0.00' }],
    });
  });

  it('keeps the form open when saving fails', async () => {
    routes['/api/quote-requests/request-1/quote'] = () => { throw new AuthApiError('This request already has quote QUO-9', 409); };
    const screen = show(<QuoteFormScreen />);
    await screen.findByText('Request from Sam Lee');
    fireEvent.press(header().getByText('Save'));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('Could not save quote', 'This request already has quote QUO-9'));
    expect(mockNavigation.replace).not.toHaveBeenCalled();
    expect(screen.getByText('Request from Sam Lee')).toBeTruthy();
  });

  it('waits for the business profile instead of guessing GST', async () => {
    jest.mocked(businessProfileApi.get).mockResolvedValue(null);
    const screen = show(<QuoteFormScreen />);
    expect(await screen.findByText('Couldn’t load your business details')).toBeTruthy();
    jest.mocked(businessProfileApi.get).mockResolvedValue({ defaultTaxRate: 0, currency: 'NZD' } as never);
    fireEvent.press(screen.getByText('Try again'));
    expect(await screen.findByText('Request from Sam Lee')).toBeTruthy();
  });

  it('opens the existing quote when the request is already quoted', async () => {
    routes['/api/quote-requests/request-1'] = () => ({ ...request, status: 'quoted', quoteId: 'quote-9', quoteNumber: 'QUO-9' });
    const screen = show(<QuoteFormScreen />);
    fireEvent.press(await screen.findByText('View QUO-9'));
    expect(mockNavigation.replace).toHaveBeenCalledWith('QuoteDetail', { quoteId: 'quote-9' });
  });

  it('leaves an ordinary new quote unchanged', async () => {
    mockRoute = { name: 'QuoteCreate' };
    const screen = show(<QuoteFormScreen />);
    expect(await screen.findByLabelText('Customer Another Customer')).toBeTruthy();
    expect(screen.queryByText(/Request from/)).toBeNull();
  });
});
