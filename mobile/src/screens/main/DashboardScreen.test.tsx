import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as SecureStore from 'expo-secure-store';
import { StyleSheet, type ViewStyle } from 'react-native';
import DashboardScreen from './DashboardScreen';
import { invoiceService } from '@/services/invoiceService';
import { useStore } from '@/store';
import { darkPalette } from '@/theme/tokens';
import { dashboardApi } from '@/features/dashboard/api/dashboardApi';
import { businessProfileApi } from '@/features/business-profile/api/businessProfileApi';
import { reportsApi } from '@/features/reports/api/reportsApi';
import { FIRST_INVOICE_PROMPT_KEY } from '@/features/onboarding/onboardingStorage';
import { useTaxSetAside } from '@/features/tax/taxSetAsideApi';
import { taxSetAsideFixture } from '@/features/tax/taxSetAside.fixture';
import { getServerCapabilities } from '@/services/capabilitiesService';

const mockNavigate = jest.fn();
jest.mock('@/features/reports/api/reportsApi', () => ({ reportsApi: { options: jest.fn() } }));

jest.mock('@react-navigation/native', () => {
  const actual = jest.requireActual('@react-navigation/native');
  return {
    ...actual,
    useNavigation: () => ({ navigate: mockNavigate }),
  };
});

jest.mock('@/hooks/useTabScreenInsets', () => ({
  useTabScreenInsets: () => ({
    safeArea: { top: 47, bottom: 34, left: 0, right: 0 },
    tabBarClearance: 80,
    bottomPadding: 120,
  }),
}));

jest.mock('@/services/invoiceService', () => ({
  invoiceService: {
    fetchInvoices: jest.fn(),
  },
}));

jest.mock('@/features/quotes/api/quotesApi', () => ({
  quotesApi: {
    list: jest.fn().mockResolvedValue({ quotes: [], counts: {} }),
  },
}));

jest.mock('@/features/business-profile/api/businessProfileApi', () => ({
  businessProfileApi: { get: jest.fn() },
}));

jest.mock('@/features/dashboard/api/dashboardApi', () => ({
  dashboardApi: {
    getDashboard: jest.fn(),
    listSavedReports: jest.fn(),
  },
}));

jest.mock('@/features/tax/taxSetAsideApi', () => ({ taxSetAsideQueryKey: ['dashboard', 'tax-set-aside'], useTaxSetAside: jest.fn(() => ({ data: undefined, isError: false, refetch: jest.fn() })) }));

jest.mock('@/services/capabilitiesService', () => ({
  getServerCapabilities: jest.fn(),
}));

const reportFilters = { from: '2026-10-01', to: '2026-10-31', comparison: 'previous_period' as const };
const widgetKinds = ['summary', 'receivables', 'payables', 'cash', 'tax', 'activity'] as const;
const dashboardPayload = {
  layout: {
    id: '11111111-1111-4111-8111-111111111111', name: 'My dashboard', isDefault: true,
    filters: reportFilters,
    widgets: widgetKinds.map((kind, order) => ({ kind, order, visible: true, size: kind === 'summary' ? 'large' as const : 'medium' as const })),
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  },
  reports: widgetKinds.map((type) => ({
    type, filters: reportFilters,
    authority: type === 'activity'
      ? { status: 'operational' as const, source: 'operational_records' as const, message: 'Recent activity.' }
      : { status: 'authoritative' as const, source: 'posted_ledger' as const, message: 'Posted ledger.' },
    metrics: [{ key: `${type}-total`, label: type === 'cash' ? 'Closing cash' : 'Total', value: type === 'cash' ? '1234.56' : '12.34', comparisonValue: '10.00', currency: 'NZD' }],
    rows: [],
  })),
};

function flatStyle(style: unknown): ViewStyle {
  return StyleSheet.flatten(style as ViewStyle) ?? {};
}

const clients: QueryClient[] = [];
afterEach(() => {
  clients.splice(0).forEach(client => client.clear());
});

function renderHome() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  return render(
    <QueryClientProvider client={client}>
      <DashboardScreen />
    </QueryClientProvider>,
  );
}

describe('Home quick actions', () => {
  beforeEach(() => {
    mockNavigate.mockClear();
    (invoiceService.fetchInvoices as jest.Mock).mockResolvedValue([]);
    (dashboardApi.getDashboard as jest.Mock).mockResolvedValue(dashboardPayload);
    (dashboardApi.listSavedReports as jest.Mock).mockResolvedValue([]);
    (businessProfileApi.get as jest.Mock).mockResolvedValue({ country: 'NZ', gstRegistrationStatus: 'not_registered' });
    jest.mocked(getServerCapabilities).mockResolvedValue({ email: 'unavailable', ai: 'unavailable', stripe: 'unavailable', assistant: 'unavailable' });
    (SecureStore.getItemAsync as jest.Mock).mockResolvedValue(null);
    (SecureStore.setItemAsync as jest.Mock).mockResolvedValue(undefined);
    useStore.setState({
      user: { id: 'user-1', email: 'niro@example.com', user_metadata: { full_name: 'Niro' } },
    });
  });

  it('renders the shared server-authoritative report widgets', async () => {
    const screen = renderHome();
    expect(await screen.findByText('Business reports')).toBeTruthy();
    expect(screen.getByText('Posted ledger')).toBeTruthy();
    expect(screen.getByLabelText('Closing cash $1,234.56')).toBeTruthy();
    expect(screen.getByText('receivables')).toBeTruthy();
  });

  it('shows the actual saved report window', async () => {
    const screen = renderHome();
    expect(await screen.findByText('1 Oct – 31 Oct 2026')).toBeTruthy();
  });

  it('names the headline balance for what it is when there is no cash report', async () => {
    (dashboardApi.getDashboard as jest.Mock).mockResolvedValue({
      ...dashboardPayload, reports: dashboardPayload.reports.filter((report) => report.type !== 'cash'),
    });
    const screen = renderHome();
    expect(await screen.findByLabelText('Owed to you $12.34')).toBeTruthy();
    expect(screen.queryByText('Closing cash')).toBeNull();
  });

  it('opens reports and account settings from the header', async () => {
    const screen = renderHome();
    fireEvent.press(await screen.findByRole('button', { name: 'View reports' }));
    expect(mockNavigate).toHaveBeenCalledWith('More', { state: { index: 1, routes: [{ name: 'SettingsList' }, { name: 'Reports' }] } });
    fireEvent.press(screen.getByRole('button', { name: 'Account and settings' }));
    expect(mockNavigate).toHaveBeenLastCalledWith('More', { state: { index: 0, routes: [{ name: 'SettingsList' }] } });
  });

  it('does not say caught up while an invoice is overdue', async () => {
    (SecureStore.getItemAsync as jest.Mock).mockResolvedValue('dismissed');
    (invoiceService.fetchInvoices as jest.Mock).mockResolvedValue([{ id: 'inv-1', invoiceNumber: 'INV-1', status: 'overdue', total: 100, currency: 'NZD', date: '2026-10-01', customer: { name: 'Aroha Builders' } }]);
    const screen = renderHome();
    expect(await screen.findByText('Aroha Builders')).toBeTruthy();
    expect(screen.queryByText("You're all caught up")).toBeNull();
  });

  it('marks the chosen report period as selected', async () => {
    (reportsApi.options as jest.Mock).mockResolvedValue({ today: '2026-10-31' });
    const screen = renderHome();
    fireEvent.press(await screen.findByRole('button', { name: '90 days' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '90 days' }).props.accessibilityState.selected).toBe(true));
    expect(screen.getByRole('button', { name: '30 days' }).props.accessibilityState.selected).toBe(false);
  });

  it.each([
    ['30 days', '2025-12-03'], ['90 days', '2025-10-04'], ['Year', '2026-01-01'],
  ])('uses the business calendar for %s even across UTC New Year', async (label, from) => {
    jest.useFakeTimers({ now: new Date('2025-12-31T12:30:00Z') });
    (reportsApi.options as jest.Mock).mockResolvedValue({ today: '2026-01-01' });
    try {
      const screen = renderHome();
      fireEvent.press(await screen.findByRole('button', { name: label }));
      await waitFor(() => expect(dashboardApi.getDashboard).toHaveBeenCalledWith({
        from, to: '2026-01-01', comparison: 'previous_period',
      }));
    } finally {
      jest.useRealTimers();
    }
  });

  it('renders home actions that open distinct screens', async () => {
    const { findByRole } = renderHome();

    expect(await findByRole('button', { name: 'New invoice' })).toHaveProp(
      'accessibilityHint',
      'Creates a new invoice',
    );
    expect(await findByRole('button', { name: 'New quote' })).toHaveProp(
      'accessibilityHint',
      'Creates a quote or estimate',
    );
    expect(await findByRole('button', { name: 'Record payment' })).toHaveProp(
      'accessibilityHint',
      'Opens invoices to record a payment',
    );
    expect(await findByRole('button', { name: 'Add expense' })).toHaveProp(
      'accessibilityHint',
      'Creates a new expense',
    );
    expect(await findByRole('button', { name: 'Add customer' })).toHaveProp(
      'accessibilityHint',
      'Creates a new customer',
    );

    fireEvent.press(await findByRole('button', { name: 'New invoice' }));
    fireEvent.press(await findByRole('button', { name: 'New quote' }));
    fireEvent.press(await findByRole('button', { name: 'Record payment' }));
    fireEvent.press(await findByRole('button', { name: 'Add expense' }));
    fireEvent.press(await findByRole('button', { name: 'Add customer' }));

    expect(mockNavigate).toHaveBeenNthCalledWith(1, 'Invoices', {
      state: {
        index: 1,
        routes: [{ name: 'InvoiceList' }, { name: 'InvoiceCreate' }],
      },
    });
    expect(mockNavigate).toHaveBeenNthCalledWith(2, 'Invoices', {
      state: {
        index: 2,
        routes: [
          { name: 'InvoiceList' },
          { name: 'QuoteList' },
          { name: 'QuoteCreate' },
        ],
      },
    });
    expect(mockNavigate).toHaveBeenNthCalledWith(3, 'Invoices', {
      state: { index: 0, routes: [{ name: 'InvoiceList' }] },
    });
    expect(mockNavigate).toHaveBeenNthCalledWith(4, 'More', {
      state: {
        index: 1,
        routes: [{ name: 'SettingsList' }, { name: 'ExpenseCreate' }],
      },
    });
    expect(mockNavigate).toHaveBeenNthCalledWith(5, 'Customers', {
      state: {
        index: 1,
        routes: [{ name: 'CustomerList' }, { name: 'CustomerCreate' }],
      },
    });
  });

  it('opens create invoice from an empty home and remembers Dismiss', async () => {
    const first = renderHome();
    const createButton = await first.findByRole('button', { name: 'Create invoice' });
    expect(flatStyle(createButton.props.style).backgroundColor).toBe(darkPalette.accent);
    fireEvent.press(createButton);
    expect(mockNavigate).toHaveBeenCalledWith('Invoices', {
      state: {
        index: 1,
        routes: [{ name: 'InvoiceList' }, { name: 'InvoiceCreate' }],
      },
    });

    fireEvent.press(first.getByRole('button', { name: 'Dismiss' }));
    expect(SecureStore.setItemAsync).toHaveBeenCalled();
    const [key, value] = (SecureStore.setItemAsync as jest.Mock).mock.calls.at(-1);
    first.unmount();

    (SecureStore.getItemAsync as jest.Mock).mockImplementation(async (storedKey: string) => (
      storedKey === key ? value : null
    ));
    const second = renderHome();
    expect(await second.findByText("You're all caught up")).toBeTruthy();
    expect(second.queryByText('Create your first invoice')).toBeNull();
    await waitFor(() => {
      expect(second.queryByRole('button', { name: 'Create invoice' })).toBeNull();
    });
  });

  it('shows Ask the assistant only when the server capability is available', async () => {
    const hidden = renderHome();
    await hidden.findByText('Business reports');
    expect(hidden.queryByRole('button', { name: 'Ask the assistant' })).toBeNull();
    hidden.unmount();

    jest.mocked(getServerCapabilities).mockResolvedValue({ email: 'unavailable', ai: 'unavailable', stripe: 'unavailable', assistant: 'available' });
    const shown = renderHome();
    fireEvent.press(await shown.findByRole('button', { name: 'Ask the assistant' }));
    expect(mockNavigate).toHaveBeenCalledWith('Assistant');
  });

  it('opens the tax estimate from Home', async () => {
    jest.mocked(useTaxSetAside).mockReturnValue({ data: taxSetAsideFixture(), isError: false, refetch: jest.fn() } as never);
    const screen = renderHome();
    expect(await screen.findByText('$19,220.50')).toBeTruthy();
    expect(screen.getByText('Estimate only — not tax advice and not a filed return')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'See how it is worked out' }));
    expect(mockNavigate).toHaveBeenCalledWith('More', { state: { index: 1, routes: [{ name: 'SettingsList' }, { name: 'TaxSetAside' }] } });
  });

  it('links a registered business without filing settings to GST reports', async () => {
    (businessProfileApi.get as jest.Mock).mockResolvedValue({ country: 'New Zealand', gstRegistrationStatus: 'registered', gstAccountingBasis: null, gstFilingFrequency: null, gstPeriodAnchor: null });
    const screen = renderHome();
    fireEvent.press(await screen.findByLabelText('Open GST settings'));
    expect(mockNavigate).toHaveBeenCalledWith('More', {
      state: { index: 1, routes: [{ name: 'SettingsList' }, { name: 'Reports' }] },
    });
  });

  it('keeps a new user on Home after onboarding and offers the first-invoice action', async () => {
    (SecureStore.getItemAsync as jest.Mock).mockImplementation(async (storedKey: string) => (
      storedKey === FIRST_INVOICE_PROMPT_KEY ? 'pending' : null
    ));
    const screen = renderHome();

    expect(await screen.findByText('Create your first invoice')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create invoice' })).toBeTruthy();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(mockNavigate).not.toHaveBeenCalled();
    expect(SecureStore.deleteItemAsync).not.toHaveBeenCalledWith(FIRST_INVOICE_PROMPT_KEY);
  });
});
