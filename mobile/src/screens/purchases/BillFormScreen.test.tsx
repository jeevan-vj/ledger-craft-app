/** @jest-environment ./jest.nz-environment.js */
import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import BillFormScreen from './BillFormScreen';

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ goBack: jest.fn(), replace: jest.fn(), dispatch: jest.fn() }),
  useRoute: () => ({ name: 'BillCreate' }),
  usePreventRemove: jest.fn(),
}));
jest.mock('@/features/purchases/api/purchasesApi', () => ({
  purchasesApi: {
    listVendors: jest.fn().mockResolvedValue([{ id: 'paint', name: 'Paint Supplies', isActive: true, paymentTermDays: 30, defaultAccountId: null, defaultTaxRate: '15' }]),
    listAccounts: jest.fn().mockResolvedValue([]),
  },
}));
jest.mock('@/components/ui/SmartDatePicker', () => {
  const { Text } = jest.requireActual('react-native');
  return { SmartDatePicker: ({ label, value }: { label: string; value: string }) => <Text>{`${label} ${value}`}</Text> };
});
jest.mock('@/components/purchases/VendorCreateForm', () => {
  const { Text } = jest.requireActual('react-native');
  return { VendorCreateForm: ({ onCreated }: { onCreated: (vendor: unknown) => void }) => <Text onPress={() => onCreated({ id: 'new', name: 'New Vendor', isActive: true, paymentTermDays: 30 })}>Create test vendor</Text> };
});

// 9:30 am on 1 November in New Zealand, during daylight saving. Adding the days through UTC
// gave 29 days for 30-day terms.
beforeEach(() => {
  jest.useFakeTimers({
    now: new Date('2026-10-31T20:30:00Z'),
    doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'performance', 'hrtime', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback'],
  });
});
afterEach(() => jest.useRealTimers());

it.each(['Paint Supplies', 'Create test vendor'])("gives the full 30 days from a supplier's terms: %s", async (choice) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const screen = render(<QueryClientProvider client={client}><BillFormScreen /></QueryClientProvider>);
  expect(screen.getByText(/2026-11-01$/)).toBeTruthy();
  fireEvent.press(screen.getByText('Vendor'));
  fireEvent.press(await screen.findByText(choice));
  await waitFor(() => expect(screen.getByText(/2026-12-01$/)).toBeTruthy());
  client.clear();
});
