import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { DashboardResponse, DashboardWidgetKind, ReportFilters } from '@ledgercraft/contracts';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Dashboard from '../Dashboard';
import { currencyApi } from '@/features/currency/api/currencyApi';
import { dashboardApi } from '@/features/dashboard/api/dashboardApi';

vi.mock('@/hooks/useAppData', () => ({
  useAppData: () => ({ invoices: [{ id: 'existing' }], isLoadingInvoices: false }),
}));

vi.mock('@/features/currency/api/currencyApi', () => ({
  currencyApi: { get: vi.fn() },
}));

vi.mock('@/features/dashboard/api/dashboardApi', () => ({
  dashboardApi: {
    getDashboard: vi.fn(),
    listSavedReports: vi.fn(async () => []),
    updateLayout: vi.fn(),
    createSavedReport: vi.fn(),
    updateSavedReport: vi.fn(),
    duplicateSavedReport: vi.fn(),
  },
}));

const kinds = ['summary', 'receivables', 'payables', 'cash', 'tax', 'activity'] as const satisfies readonly DashboardWidgetKind[];

function dashboardResponse(filters: ReportFilters, includeDocument: boolean): DashboardResponse {
  return {
    layout: {
      id: '11111111-1111-4111-8111-111111111111',
      name: 'My dashboard',
      isDefault: true,
      filters,
      widgets: kinds.map((kind, order) => ({
        kind,
        visible: kind === 'summary',
        order,
        size: kind === 'summary' ? 'large' : 'medium',
      })),
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    },
    reports: kinds.map((type) => ({
      type,
      filters,
      authority: { status: 'authoritative', source: 'posted_ledger', message: 'Posted ledger' },
      metrics: [{ key: 'total', label: 'Total', value: '25.00', comparisonValue: null, currency: 'NZD' }],
      rows: type === 'summary' && includeDocument
        ? [{ id: 'today', date: filters.to, label: `Document ${filters.to}`, detail: null, value: '25.00', route: null }]
        : [],
    })),
  };
}

function renderDashboard(initialEntry = '/') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Dashboard />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function visibleRange() {
  await screen.findByLabelText('From');
  return {
    from: (screen.getByLabelText('From') as HTMLInputElement).value,
    to: (screen.getByLabelText('To') as HTMLInputElement).value,
    document: screen.queryByText(/^Document /)?.textContent ?? null,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.mocked(currencyApi.get).mockResolvedValue({
    localization: { timezone: 'Pacific/Auckland' },
  } as Awaited<ReturnType<typeof currencyApi.get>>);
  vi.mocked(dashboardApi.listSavedReports).mockResolvedValue([]);
  vi.mocked(dashboardApi.getDashboard).mockImplementation(async (filters) => {
    const supplied = Boolean(filters?.from && filters?.to);
    const to = supplied ? filters!.to! : new Date().toISOString().slice(0, 10);
    const from = supplied ? filters!.from! : `${new Date().getUTCFullYear()}-01-01`;
    return dashboardResponse(
      { from, to, comparison: filters?.comparison ?? 'previous_period' },
      supplied,
    );
  });
});

afterEach(() => {
  vi.useRealTimers();
});

it('ends the default year-to-date on the organisation day before 1pm NZDT', async () => {
  vi.setSystemTime(new Date('2026-12-01T21:53:00Z'));
  renderDashboard();
  expect(await visibleRange()).toEqual({
    from: '2026-01-01',
    to: '2026-12-02',
    document: 'Document 2026-12-02',
  });
});

it('starts the default year on the organisation calendar when UTC is still the previous year', async () => {
  vi.setSystemTime(new Date('2026-12-31T12:00:00Z'));
  renderDashboard();
  expect(await visibleRange()).toEqual({
    from: '2027-01-01',
    to: '2027-01-01',
    document: 'Document 2027-01-01',
  });
});

it('resets Year to date onto the organisation calendar day', async () => {
  vi.setSystemTime(new Date('2026-12-01T21:53:00Z'));
  renderDashboard('/?from=2026-03-01&to=2026-03-31&comparison=previous_period');
  const reset = await screen.findByRole('button', { name: 'Year to date' });
  await waitFor(() => expect(reset).toBeEnabled());
  fireEvent.click(reset);
  expect(await screen.findByText('Document 2026-12-02')).toBeInTheDocument();
  expect(await visibleRange()).toEqual({
    from: '2026-01-01',
    to: '2026-12-02',
    document: 'Document 2026-12-02',
  });
});

it('keeps a range the user already chose when the organisation timezone arrives', async () => {
  vi.setSystemTime(new Date('2026-12-01T21:53:00Z'));
  let resolveSettings: (value: Awaited<ReturnType<typeof currencyApi.get>>) => void = () => {};
  vi.mocked(currencyApi.get).mockReturnValue(new Promise((resolve) => {
    resolveSettings = resolve;
  }));
  renderDashboard('/?from=2026-03-01&to=2026-03-31&comparison=previous_period');
  expect(await visibleRange()).toEqual({
    from: '2026-03-01',
    to: '2026-03-31',
    document: 'Document 2026-03-31',
  });
  resolveSettings({ localization: { timezone: 'Pacific/Auckland' } } as Awaited<ReturnType<typeof currencyApi.get>>);
  await screen.findByDisplayValue('2026-03-31');
  expect(await visibleRange()).toEqual({
    from: '2026-03-01',
    to: '2026-03-31',
    document: 'Document 2026-03-31',
  });
});
