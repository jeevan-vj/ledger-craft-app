import React from 'react';
import { KeyboardAvoidingView, Modal, Platform, TextInput } from 'react-native';
import { fireEvent, render, type RenderAPI } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationContainer } from '@react-navigation/native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import CountryPicker from '@/components/onboarding/CountryPicker';
import { CustomerPicker } from '@/components/customers/CustomerPicker';
import { CompactLineItem } from '@/components/invoice/CompactLineItem';
import { PaymentReversalModal } from '@/components/invoice/PaymentReversalModal';
import { ItemPicker } from '@/components/items/ItemPicker';
import { BillPaymentSheet } from '@/components/purchases/BillPaymentSheet';
import { QuoteEmailSheet } from '@/components/quotes/QuoteEmailSheet';
import { ChargeSheet } from '@/components/sales/ChargeSheet';
import { SelectionSheet } from '@/components/ui/SelectionSheet';
import { quotesApi } from '@/features/quotes/api/quotesApi';
import QuoteDetailScreen from '@/screens/quotes/QuoteDetailScreen';
import type { BillDto } from '@ledgercraft/contracts';
import type { Payment } from '@/types/payment';
import type { Quote } from '@/types/quote';

jest.mock('react-native-bottom-tabs', () => ({ useBottomTabBarHeight: () => 0 }));
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useRoute: () => ({ params: { quoteId: 'q1' } }),
}));

const noop = () => undefined;

const quote = {
  id: 'q1', quoteNumber: 'QUO-7', kind: 'quote', revision: 1, customerId: 'c1', customerName: 'Acme',
  customerDetails: { name: 'Acme', email: 'buyer@example.test' },
  date: '2026-10-21', expiryDate: '2026-11-20', subtotal: '100.00', taxAmount: '15.00', taxRate: '15',
  taxInclusive: false, total: '115.00', currency: 'NZD', templateName: 'classic', status: 'sent', items: [],
} as unknown as Quote;

const stay = async () => undefined;
const panels: [string, () => React.ReactElement, string, (view: RenderAPI) => Promise<void>][] = [
  ['Customer picker', () => <CustomerPicker visible onSelect={noop} onClose={noop} />, 'Search customers', stay],
  ['Item picker', () => <ItemPicker visible onSelect={noop} onClose={noop} />, 'Search items', stay],
  ['Country picker', () => <CountryPicker visible onSelect={noop} onClose={noop} />, 'Search countries', stay],
  ['List picker', () => (
    <SelectionSheet visible title="Accounts" searchPlaceholder="Search accounts" searchQuery="" onSearchChange={noop}
      onClose={noop} loading={false} empty emptyTitle="None">{null}</SelectionSheet>
  ), 'Search accounts', stay],
  ['Payment reversal', () => (
    <PaymentReversalModal visible payment={{ id: 'p1', amount: '100.00', paymentDate: '2026-10-25' } as Payment}
      onClose={noop} onSubmit={async () => undefined} />
  ), 'Reversal reason', stay],
  ['Bill payment', () => (
    <BillPaymentSheet visible bill={{ id: 'b1', billNumber: 'BILL-1', balanceDue: '100.00', currency: 'NZD' } as BillDto}
      ownerId="u1" attemptRevision={0} bankAccounts={[]} saving={false} onClose={noop} onSubmit={noop} />
  ), 'Reference (optional)', stay],
  ['Quote email', () => <QuoteEmailSheet quote={quote} onClose={noop} onSent={noop} />, 'Message', stay],
  ['Charge', () => (
    <ChargeSheet visible total="115.00" paymentMethod="credit_card" referenceNumber="" tendered="" submitting={false} online
      formError={null} onMethod={noop} onReference={noop} onTendered={noop} onConfirm={noop} onClose={noop} />
  ), 'Payment reference', stay],
  ['Line item editor', () => (
    <CompactLineItem item={{ id: 'l1', description: 'Design work', quantity: 1, unit: 'each', rate: 100, total: 100 }} index={0}
      onUpdate={noop} onRemove={noop} onSelectItem={noop} canRemove={false} formatCurrency={String} />
  ), 'Tax %', async (view) => { fireEvent.press(view.getByText('Edit')); }],
  ['Quote response', () => <QuoteDetailScreen />, 'Name', async (view) => { fireEvent.press(await view.findByText('Mark accepted')); }],
];

/** The keyboard handling between a field and the Modal it is in. Handling outside the Modal cannot reach it. */
function keyboardHandling(view: RenderAPI, field: string) {
  const input = view.UNSAFE_getAllByType(TextInput)
    .find(({ props }) => [props.accessibilityLabel, props.placeholder].includes(field));
  if (!input) throw new Error(`No field called ${field}`);
  const found: { behavior?: string; enabled: boolean }[] = [];
  let node = input.parent;
  while (node && node.type !== Modal) {
    if (node.type === KeyboardAvoidingView) found.push({ behavior: node.props.behavior, enabled: node.props.enabled ?? true });
    node = node.parent;
  }
  if (!node) throw new Error(`${field} is not in a Modal`);
  return found;
}

describe('pop-up panels on Android', () => {
  const originalOS = Platform.OS;
  let client: QueryClient;

  beforeEach(() => {
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
    client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    jest.spyOn(quotesApi, 'get').mockResolvedValue(quote);
  });

  afterEach(() => {
    client.clear();
    jest.restoreAllMocks();
    Object.defineProperty(Platform, 'OS', { configurable: true, value: originalOS });
  });

  it.each(panels)('%s keeps its fields above the keyboard, once', async (_name, panel, field, open) => {
    const view = render(
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 400, height: 800 }, insets: { top: 24, bottom: 24, left: 0, right: 0 } }}>
        <QueryClientProvider client={client}><NavigationContainer>{panel()}</NavigationContainer></QueryClientProvider>
      </SafeAreaProvider>,
    );
    await open(view);
    expect(keyboardHandling(view, field)).toEqual([{ behavior: 'padding', enabled: true }]);
  });
});
