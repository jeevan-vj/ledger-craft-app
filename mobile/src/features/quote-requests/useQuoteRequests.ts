import type { QuoteRequestStatus } from '@ledgercraft/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { quoteRequestsApi } from './quoteRequestsApi';

// Under the quotes key, so creating or deleting a quote also refreshes its request.
const requestsKey = ['quotes', 'requests'] as const;

export function useQuoteRequests(status: QuoteRequestStatus) {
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

export function useQuoteRequest(id: string | undefined) {
  return useQuery({
    queryKey: [...requestsKey, 'detail', id],
    queryFn: () => quoteRequestsApi.get(id!),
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
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['customers'] }); },
  });
}
