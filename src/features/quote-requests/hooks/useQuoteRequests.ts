import type { QuoteRequestStatus } from '@ledgercraft/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { customersQueryKey } from '@/features/customers/hooks/useCustomers';
import { quoteQueryKeys } from '@/features/quotes/hooks/useQuotes';
import { quoteRequestsApi } from '../api/quoteRequestsApi';

// Under the quotes key, so creating or deleting a quote also refreshes its request.
const requestsKey = [...quoteQueryKeys.all, 'requests'] as const;
const sourcesKey = ['quote-request-sources'] as const;

export function useQuoteRequestsQuery(status: QuoteRequestStatus) {
  return useInfiniteQuery({
    queryKey: [...requestsKey, 'list', status],
    queryFn: ({ pageParam }) => quoteRequestsApi.list(status, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((sum, page) => sum + page.requests.length, 0);
      return last.requests.length > 0 && loaded < last.counts[status] ? loaded : undefined;
    },
  });
}

export function useQuoteRequestQuery(id: string | null) {
  return useQuery({
    queryKey: [...requestsKey, 'detail', id],
    queryFn: () => quoteRequestsApi.get(id ?? ''),
    enabled: Boolean(id),
  });
}

export function useSetQuoteRequestStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'new' | 'dismissed' }) => quoteRequestsApi.setStatus(id, status),
    onSettled: () => queryClient.invalidateQueries({ queryKey: requestsKey }),
  });
}

export function useResolveRequestCustomer() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => quoteRequestsApi.resolveCustomer(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: customersQueryKey }),
  });
}

export function useQuoteRequestSourcesQuery() {
  return useQuery({ queryKey: sourcesKey, queryFn: () => quoteRequestsApi.listSources() });
}

export function useCreateQuoteRequestSource() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => quoteRequestsApi.createSource(name),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: sourcesKey }),
  });
}

export function useRevokeQuoteRequestSource() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => quoteRequestsApi.revokeSource(id),
    onSettled: () => queryClient.invalidateQueries({ queryKey: sourcesKey }),
  });
}
