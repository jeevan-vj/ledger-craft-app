import type {
  QuoteRequestCustomerResponse,
  QuoteRequestDto,
  QuoteRequestListResponse,
  QuoteRequestStatus,
} from '@ledgercraft/contracts';
import { apiRequest } from '@/features/auth/api/http';
import { toQuoteBody, type QuoteWriteInput } from '@/features/quotes/api/quotesApi';
import type { Quote } from '@/types/quote';

export const REQUEST_PAGE_SIZE = 50;

const requestPath = (id: string) => `/api/quote-requests/${encodeURIComponent(id)}`;

export const quoteRequestsApi = {
  list: (status: QuoteRequestStatus, offset = 0) =>
    apiRequest<QuoteRequestListResponse>(`/api/quote-requests?status=${status}&limit=${REQUEST_PAGE_SIZE}&offset=${offset}`),

  get: (id: string) => apiRequest<QuoteRequestDto>(requestPath(id)),

  setStatus: (id: string, status: 'new' | 'dismissed') =>
    apiRequest<QuoteRequestDto>(requestPath(id), { method: 'PATCH', body: JSON.stringify({ status }) }),

  resolveCustomer: (id: string) =>
    apiRequest<QuoteRequestCustomerResponse>(`${requestPath(id)}/customer`, { method: 'POST' }),

  createQuote: (id: string, input: QuoteWriteInput, idempotencyKey: string) =>
    apiRequest<Quote>(`${requestPath(id)}/quote`, {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify(toQuoteBody(input)),
    }),
};
