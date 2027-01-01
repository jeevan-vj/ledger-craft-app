import React from 'react';
import { ScrollView, TextInput } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import WelcomeStep from '@/components/onboarding/WelcomeStep';
import type { OnboardingData } from '@/types/onboarding';
import BillDetailScreen from '@/screens/purchases/BillDetailScreen';

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ setOptions: jest.fn(), navigate: jest.fn() }),
  useRoute: () => ({ params: { billId: 'b1' } }),
}));
jest.mock('@/features/purchases/api/purchasesApi', () => ({
  purchasesApi: {
    getBill: jest.fn().mockResolvedValue({
      id: 'b1', billNumber: 'BILL-1', vendorName: 'Paint Supplies', issueDate: '2026-10-01', dueDate: '2026-10-21', currency: 'NZD',
      subtotal: '100.00', taxAmount: '15.00', total: '115.00', totalPaid: '0.00', balanceDue: '115.00',
      lifecycleStatus: 'received', paymentStatus: 'unpaid', displayStatus: 'received', lines: [], attachments: [], history: [],
    }),
    listBankAccounts: jest.fn().mockResolvedValue([]),
  },
}));
jest.mock('@/features/purchases/model/pendingBillPayment', () => ({ pendingBillPayment: { load: jest.fn().mockResolvedValue(null) } }));

/** Every list around the field. Touches follow the component tree, so lists outside a Modal count too. */
function tapSettings(inputs: ReturnType<ReturnType<typeof render>['UNSAFE_getAllByType']>, field: string) {
  const input = inputs.find(({ props }) => props.accessibilityLabel === field);
  if (!input) throw new Error(`No field called ${field}`);
  const found: unknown[] = [];
  for (let node = input.parent; node; node = node.parent) {
    if (node.type === ScrollView) found.push(node.props.keyboardShouldPersistTaps);
  }
  return found;
}

it('lets the payment panel take the first tap while the keyboard is open', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const screen = render(<QueryClientProvider client={client}><BillDetailScreen /></QueryClientProvider>);
  fireEvent.press(await screen.findByText('Record payment'));
  expect(tapSettings(screen.UNSAFE_getAllByType(TextInput), 'Reference (optional)')).toEqual(['handled', 'handled']);
  client.clear();
});

it('lets the sign-up country list take the first tap while the keyboard is open', () => {
  const screen = render(<WelcomeStep data={{ businessName: '', businessEmail: '', country: '' } as OnboardingData} onDataChange={jest.fn()} onNext={jest.fn()} />);
  fireEvent.press(screen.getByTestId('onboarding-country'));
  expect(tapSettings(screen.UNSAFE_getAllByType(TextInput), 'Search countries')).toEqual(['handled']);
});
