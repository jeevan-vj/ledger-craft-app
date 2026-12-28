import type {
  QuoteDto,
  QuoteRequestCustomerResponse,
  QuoteRequestDto,
  QuoteRequestListResponse,
  QuoteRequestSourceCreatedResponse,
  QuoteRequestSourceDto,
  QuoteRequestSourceListResponse,
  QuoteRequestStatus,
} from '@ledgercraft/contracts';
import { toQuote, toQuoteRequest, type QuoteFormInput } from '@/features/quotes/api/quotesApi';
import type { Quote } from '@/features/quotes/types';
import { readApiFailure } from '@/lib/api/readApiError';

async function send<T>(path: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const response = await fetch(path, {
    method,
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) throw new Error((await readApiFailure(response)).message);
  return (await response.json()) as T;
}

export const REQUEST_PAGE_SIZE = 50;

export const quoteRequestsApi = {
  list: (status: QuoteRequestStatus, offset = 0) =>
    send<QuoteRequestListResponse>(`/api/quote-requests?status=${status}&limit=${REQUEST_PAGE_SIZE}&offset=${offset}`),
  get: (id: string) => send<QuoteRequestDto>(`/api/quote-requests/${id}`),
  setStatus: (id: string, status: 'new' | 'dismissed') => send<QuoteRequestDto>(`/api/quote-requests/${id}`, 'PATCH', { status }),
  resolveCustomer: (id: string) => send<QuoteRequestCustomerResponse>(`/api/quote-requests/${id}/customer`, 'POST'),
  createQuote: async (id: string, input: QuoteFormInput): Promise<Quote> => toQuote(await send<QuoteDto>(
    `/api/quote-requests/${id}/quote`,
    'POST',
    toQuoteRequest(input),
    { 'Idempotency-Key': crypto.randomUUID() },
  )),
  listSources: () => send<QuoteRequestSourceListResponse>('/api/quote-request-sources'),
  createSource: (name: string) => send<QuoteRequestSourceCreatedResponse>('/api/quote-request-sources', 'POST', { name }),
  revokeSource: (id: string) => send<QuoteRequestSourceDto>(`/api/quote-request-sources/${id}/revoke`, 'POST'),
};
