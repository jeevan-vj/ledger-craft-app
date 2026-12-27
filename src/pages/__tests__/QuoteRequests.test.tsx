import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { QuoteRequestDto } from '@ledgercraft/contracts';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import type InvoiceForm from '@/components/invoice/InvoiceForm';
import CreateQuote from '../CreateQuote';
import QuoteRequests from '../QuoteRequests';

type InvoiceFormProps = ComponentProps<typeof InvoiceForm>;

const state = vi.hoisted(() => ({
  permissions: [] as string[],
  toast: vi.fn(),
  form: vi.fn(),
  create: vi.fn(),
  profile: null as { name: string; currency: string } | null,
}));
vi.mock('@/context/StableAuthContext', () => ({ useAuth: () => ({ me: { permissions: state.permissions } }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: state.toast }) }));
vi.mock('@/hooks/useAppData', () => ({
  useAppData: () => ({ businessProfile: state.profile, refreshBusinessProfile: vi.fn() }),
}));
vi.mock('@/features/quotes/api/quotesApi', async (original) => ({
  ...(await original<typeof import('@/features/quotes/api/quotesApi')>()),
  quotesApi: { create: state.create, nextNumber: async () => 'QUO-2026-0001' },
}));
vi.mock('@/components/invoice/InvoiceForm', () => ({
  default: (props: unknown) => { state.form(props); return <div>Quote form</div>; },
}));

const request: QuoteRequestDto = {
  id: 'req-1', sourceId: 'src-1', sourceName: 'My website', requestId: 'web-1', name: 'Sam Lee', email: 'sam@example.com',
  phone: '021 000 0000', message: 'Two bedrooms\nWhite walls', items: [{ description: 'Paint bedroom', quantity: '2' }],
  status: 'new', quoteId: null, quoteNumber: null, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z',
};
const fetchMock = vi.fn<(path: string, init?: RequestInit) => Promise<Response>>();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const listOf = (...requests: QuoteRequestDto[]) => ({ requests, counts: { new: requests.length, quoted: 0, dismissed: 0 } });
const Where = () => { const { pathname, search } = useLocation(); return <output>{pathname + search}</output>; };

function mount(entry: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <Where />
        <Routes>
          <Route path="/quotes/requests" element={<QuoteRequests />} />
          <Route path="/quotes/new" element={<CreateQuote />} />
          <Route path="*" element={null} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockReset();
  state.permissions = ['invoices.read', 'invoices.write'];
  state.profile = { name: 'Kauri', currency: 'AUD' };
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('Quote requests list', () => {
  it('shows what was asked for, then takes the owner to a quote for that customer', async () => {
    fetchMock.mockImplementation(async (path) => {
      if (path.endsWith('/customer')) return json({ customer: { id: 'cust-1', name: 'Sam Lee' }, created: true });
      if (path.includes('?status=')) return json(listOf(request));
      return json(request);
    });
    mount('/quotes/requests');
    expect(await screen.findByRole('heading', { name: 'Sam Lee' })).toBeInTheDocument();
    expect(screen.getByText(/White walls/)).toBeInTheDocument();
    expect(screen.getByRole('listitem')).toHaveTextContent('2 × Paint bedroom');
    fireEvent.click(screen.getByRole('button', { name: 'Create quote' }));
    expect(await screen.findByText('/quotes/new?requestId=req-1&customerId=cust-1')).toBeInTheDocument();
  });

  it('dismisses a request and reloads the list', async () => {
    let dismissed = false;
    fetchMock.mockImplementation(async (_path, init) => {
      if (init?.method === 'PATCH') { dismissed = true; return json({ ...request, status: 'dismissed' }); }
      return json(dismissed ? listOf() : listOf(request));
    });
    mount('/quotes/requests');
    fireEvent.click(await screen.findByRole('button', { name: 'Dismiss' }));
    expect(await screen.findByText('No new requests')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/quote-requests/req-1', expect.objectContaining({ body: '{"status":"dismissed"}' }));
  });

  it('hides actions from people who can only read', async () => {
    state.permissions = ['invoices.read'];
    fetchMock.mockImplementation(async () => json(listOf(request)));
    mount('/quotes/requests');
    await screen.findByRole('heading', { name: 'Sam Lee' });
    expect(screen.queryByRole('button', { name: 'Create quote' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Dismiss' })).not.toBeInTheDocument();
  });

  it('offers another try when loading fails', async () => {
    fetchMock.mockImplementation(async () => json({ error: { code: 'INTERNAL', message: 'x' } }, 500));
    mount('/quotes/requests');
    expect(await screen.findByText('Quote requests could not be loaded.')).toBeInTheDocument();
    fetchMock.mockImplementation(async () => json(listOf(request)));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Sam Lee' })).toBeInTheDocument();
  });

  it('loads the next page from where the last one stopped', async () => {
    fetchMock.mockImplementation(async (path) => {
      const second = path.endsWith('offset=1');
      return json({ requests: [second ? { ...request, id: 'req-2', name: 'Alex Roe' } : request], counts: { new: 2, quoted: 0, dismissed: 0 } });
    });
    mount('/quotes/requests');
    fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    expect(await screen.findByRole('heading', { name: 'Alex Roe' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });
});

describe('Quote from a request', () => {
  const lastForm = () => state.form.mock.lastCall?.[0] as InvoiceFormProps;

  it('prefills once and saves against the request', async () => {
    const saved = { id: 'quote-1', quoteNumber: 'QUO-2026-0001', kind: 'quote', items: [], subtotal: '0.00', taxAmount: '0.00', total: '0.00' };
    fetchMock.mockImplementation(async (path) => (path.endsWith('/quote') ? json(saved, 201) : json(request)));
    mount('/quotes/new?requestId=req-1&customerId=cust-1');
    await screen.findByText('Quote form');
    const { initialValues, draftKey } = lastForm();
    expect(draftKey).toBe('request-req-1');
    expect(initialValues).toMatchObject({ customerId: 'cust-1', currency: 'AUD', items: [{ description: 'Paint bedroom', quantity: 2, rate: 0 }] });
    // The requester's message is for the owner only and must not become customer-facing notes.
    expect(initialValues?.notes).toBeUndefined();
    expect(screen.getByText(/White walls/)).toBeInTheDocument();

    await lastForm().onSubmit(
      { customerId: 'cust-1', date: new Date(2026, 11, 1), dueDate: new Date(2026, 11, 31), currency: 'AUD' } as Parameters<InvoiceFormProps['onSubmit']>[0],
      [{ id: '1', description: 'Paint bedroom', quantity: 2, unit: 'each', rate: 400, rateUnit: 'each', total: 800 }],
      920, 800, 120, 0, 0, [],
    );
    await waitFor(() => expect(fetchMock.mock.calls.some(([path]) => path === '/api/quote-requests/req-1/quote')).toBe(true));
    expect(state.create).not.toHaveBeenCalled();
    expect(lastForm().initialValues).toBe(initialValues);
  });

  it('does not open a quote without the business GST settings', async () => {
    state.profile = null;
    fetchMock.mockImplementation(async () => json(request));
    mount('/quotes/new?requestId=req-1&customerId=cust-1');
    expect(await screen.findByText('Your business details could not be loaded.')).toBeInTheDocument();
    expect(state.form).not.toHaveBeenCalled();
  });

  it('points to the existing quote instead of making a second one', async () => {
    fetchMock.mockImplementation(async () => json({ ...request, status: 'quoted', quoteId: 'quote-9', quoteNumber: 'QUO-2026-0009' }));
    mount('/quotes/new?requestId=req-1');
    expect(await screen.findByRole('link', { name: 'View QUO-2026-0009' })).toHaveAttribute('href', '/quotes/quote-9');
    expect(state.form).not.toHaveBeenCalled();
  });

  it('leaves an ordinary new quote alone', async () => {
    mount('/quotes/new');
    await screen.findByText('Quote form');
    expect(lastForm().initialValues).toBeUndefined();
    expect(lastForm().draftKey).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
