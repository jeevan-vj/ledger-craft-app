import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('@/features/purchases/api/purchasesApi', () => ({
  purchasesApi: {
    listVendors: vi.fn(async () => [{ id: 'v1', name: 'Harbour Rentals', isActive: true, paymentTermDays: 20, defaultAccountId: null, defaultTaxRate: '15' }]),
    listAccounts: vi.fn(async () => []),
    listBankAccounts: vi.fn(async () => []),
    listBills: vi.fn(async () => [{ id: 'b1', billNumber: 'BILL-0001', vendorName: 'Harbour Rentals', vendorReference: null, issueDate: '2026-09-01', dueDate: '2026-09-21', currency: 'NZD', status: 'received', displayStatus: 'received', lifecycleStatus: 'received', paymentStatus: 'unpaid', balanceDue: '1380.00', total: '1380.00', attachments: [], history: [], lines: [] }]),
  },
}));
vi.mock('@/features/organisations/api', () => ({
  organisationsApi: { list: vi.fn(async () => ({ organisations: [{ id: 'o1', isActive: true }] })) },
}));
vi.mock('@/context/StableAuthContext', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }));
vi.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ hasPermission: () => true }) }));
vi.mock('@/components/ui/select', () => ({
  Select: ({ value, onValueChange, children }: { value?: string; onValueChange?: (value: string) => void; children: ReactNode }) => (
    <select value={value ?? ''} onChange={(event) => onValueChange?.(event.target.value)}><option value="" />{children}</select>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children: ReactNode }) => <option value={value}>{children}</option>,
}));

import BillForm from './BillForm';
import Bills from './Bills';

function show(page: ReactNode) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>{page}</MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.stubEnv('TZ', 'Pacific/Auckland');
  // 8:30am on 1 October in Auckland is still 30 September in UTC.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-01T08:30:00+13:00') });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllEnvs(); });

it('defaults a new bill to the local day and keeps vendor terms on local dates', async () => {
  show(<BillForm />);
  expect(screen.getByLabelText('Bill date')).toHaveValue('2026-10-01');
  expect(screen.getByLabelText('Due date')).toHaveValue('2026-10-21');
  fireEvent.change(screen.getByLabelText('Bill date'), { target: { value: '2026-10-05' } });
  const vendor = await screen.findByRole('option', { name: 'Harbour Rentals' });
  fireEvent.change(vendor.closest('select')!, { target: { value: 'v1' } });
  expect(screen.getByLabelText('Due date')).toHaveValue('2026-10-25');
});

it('defaults a bill payment to the local day', async () => {
  show(<Bills />);
  fireEvent.click((await screen.findAllByRole('button', { name: /record payment/i }))[0]);
  expect(await screen.findByLabelText('Payment date')).toHaveValue('2026-10-01');
});
