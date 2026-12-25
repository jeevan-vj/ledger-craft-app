import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiRequest } from '@/features/auth/api/http';
import { entityTypeNeeded, taxSetAsideFixture } from '@/features/tax/taxSetAside.fixture';
import { useStore } from '@/store';
import TaxSetAsideScreen from './TaxSetAsideScreen';

jest.mock('@/features/auth/api/http', () => ({ ...jest.requireActual('@/features/auth/api/http'), apiRequest: jest.fn() }));
jest.mock('@/hooks/useTabScreenInsets', () => ({ useTabScreenInsets: () => ({ bottomPadding: 100 }) }));
jest.mock('@react-navigation/native', () => ({ ...jest.requireActual('@react-navigation/native'), useNavigation: () => ({ navigate: jest.fn() }) }));

const label = 'Estimate only — not tax advice and not a filed return';
const clients: QueryClient[] = [];
function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); clients.push(client);
  return render(<QueryClientProvider client={client}><TaxSetAsideScreen /></QueryClientProvider>);
}
beforeEach(() => { jest.mocked(apiRequest).mockReset(); act(() => useStore.setState({ permissions: ['reports.read', 'banking.write'] })); });
afterEach(() => { for (const client of clients.splice(0)) client.clear(); });

it('shows the total, how it was worked out and the estimate label', async () => {
  jest.mocked(apiRequest).mockResolvedValue(taxSetAsideFixture() as never);
  const screen = show();
  expect(await screen.findByText('$19,220.50')).toBeTruthy();
  expect(screen.getByText(/\$37,900\.00 at 17\.5%/)).toBeTruthy();
  expect(screen.getByText('Finished, not filed · due 15 Jan 2027')).toBeTruthy();
  expect(screen.getAllByText(label).length).toBeGreaterThan(0);
});
it('asks for the business type first, then saves exact amounts', async () => {
  jest.mocked(apiRequest).mockImplementation((async (_path: string, init: { method: string }) => (init.method === 'PUT' ? taxSetAsideFixture() : entityTypeNeeded())) as never);
  const screen = show();
  expect(await screen.findByText('Choose sole trader or company to estimate income tax.')).toBeTruthy();
  fireEvent.press(screen.getByText('Save tax details'));
  expect(screen.getByText('Choose sole trader or company.')).toBeTruthy();
  fireEvent.press(screen.getByRole('radio', { name: 'Sole trader' }));
  fireEvent.changeText(screen.getByLabelText('Last year’s residual income tax'), '8,000');
  fireEvent.press(screen.getByText('Save tax details'));
  expect(await screen.findByText('$19,220.50')).toBeTruthy();
  const saved = jest.mocked(apiRequest).mock.calls.find(([, init]) => init?.method === 'PUT')!;
  expect(JSON.parse(String(saved[1]!.body))).toEqual({ taxYear: 2027, entityType: 'sole_trader', otherIncome: '0.00', lastYearResidualTax: '8000.00', provisionalTaxPaid: '0.00' });
});
it('has no form for read-only people', async () => {
  act(() => useStore.setState({ permissions: ['reports.read'] }));
  jest.mocked(apiRequest).mockResolvedValue(taxSetAsideFixture() as never);
  const screen = show();
  await screen.findByText('$19,220.50');
  expect(screen.queryByText('Save tax details')).toBeNull();
});
it('can retry after a failed load', async () => {
  jest.mocked(apiRequest).mockRejectedValueOnce(new Error('No connection'));
  const screen = show();
  expect(await screen.findByText('No connection')).toBeTruthy();
  jest.mocked(apiRequest).mockResolvedValue(taxSetAsideFixture() as never);
  fireEvent.press(screen.getByText('Try again'));
  await waitFor(() => expect(screen.getByText('$19,220.50')).toBeTruthy());
});
