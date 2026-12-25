import { useQuery } from '@tanstack/react-query';
import { taxSetAsideResponseSchema, type UpdateTaxSetAsideRequest } from '@ledgercraft/contracts';
import { apiRequest } from '@/features/auth/api/http';
import { dashboardQueryKey } from '@/features/payments/paymentQueries';

const PATH = '/api/tax/set-aside';
export const taxSetAsideApi = {
  async get() { return taxSetAsideResponseSchema.parse(await apiRequest(PATH, { method: 'GET' })); },
  async save(input: UpdateTaxSetAsideRequest) { return taxSetAsideResponseSchema.parse(await apiRequest(PATH, { method: 'PUT', body: JSON.stringify(input) })); },
};

/** Under the dashboard key, so whatever refreshes Home refreshes this figure too. */
export const taxSetAsideQueryKey = [...dashboardQueryKey, 'tax-set-aside'] as const;
export function useTaxSetAside() {
  return useQuery({ queryKey: taxSetAsideQueryKey, queryFn: taxSetAsideApi.get, staleTime: 0, refetchOnMount: 'always' });
}
