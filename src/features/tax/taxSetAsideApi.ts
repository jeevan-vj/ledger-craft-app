import { useQuery } from '@tanstack/react-query';
import { taxSetAsideResponseSchema, type TaxSetAsideResponse, type UpdateTaxSetAsideRequest } from '@ledgercraft/contracts';
import { readApiFailure } from '@/lib/api/readApiError';

async function request(init?: RequestInit): Promise<TaxSetAsideResponse> {
  const response = await fetch('/api/tax/set-aside', { credentials: 'include', ...init });
  if (!response.ok) throw new Error((await readApiFailure(response)).message);
  return taxSetAsideResponseSchema.parse(await response.json());
}

export const taxSetAsideApi = {
  get: () => request(),
  save: (input: UpdateTaxSetAsideRequest) => request({ method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }),
};

export const taxSetAsideQueryKey = ['tax-set-aside'] as const;
/** Any posted invoice, bill or expense changes this figure, so it is never served from an old cache entry alone. */
export function useTaxSetAside() {
  return useQuery({ queryKey: taxSetAsideQueryKey, queryFn: taxSetAsideApi.get, staleTime: 0, refetchOnMount: 'always' });
}
