import React from 'react';
import { KeyboardAvoidingView, Platform } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createNavigationContainerRef, NavigationContainer } from '@react-navigation/native';
import { apiRequest } from '@/features/auth/api/http';
import { businessProfileApi } from '@/features/business-profile/api/businessProfileApi';
import { invoicesApi } from '@/features/invoices/api/invoicesApi';
import { useStore } from '@/store';
import { EMPTY_QUOTE_COUNTS, type Quote } from '@/types/quote';
import type { Invoice } from '@/types/invoice';
import AppNavigator from './AppNavigator';
import type { InvoiceStackParamList, MainTabParamList } from './types';

// The native tab bar has no Jest renderer. The stacks inside it are the real ones.
jest.mock('@bottom-tabs/react-navigation', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  const { createBottomTabNavigator } = jest.requireActual<typeof import('@react-navigation/bottom-tabs')>('@react-navigation/bottom-tabs');
  return {
    createNativeBottomTabNavigator: () => {
      const Tab = createBottomTabNavigator();
      const Navigator = ({ children, screenLayout }: Pick<React.ComponentProps<typeof Tab.Navigator>, 'children' | 'screenLayout'>) =>
        createElement(Tab.Navigator, { screenOptions: { headerShown: false }, tabBar: () => null, screenLayout, children });
      return { ...Tab, Navigator };
    },
  };
});
jest.mock('./keyboardLayout', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    keyboardLayout: ({ children }: { children: React.ReactNode }) =>
      createElement(View, { testID: 'keyboard-layout', style: { flex: 1 } }, children),
  };
});
jest.mock('@react-native-async-storage/async-storage', () => jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('react-native-bottom-tabs', () => ({ useBottomTabBarHeight: () => 0 }));
jest.mock('@/features/auth/api/http', () => ({ ...jest.requireActual('@/features/auth/api/http'), apiRequest: jest.fn() }));
jest.mock('@/components/invoice/InvoicePreviewWithTemplates', () => ({ __esModule: true, default: () => null }));

const quote: Quote = {
  id: 'q1', quoteNumber: 'QUO-7', kind: 'quote', revision: 1, customerId: 'c1', customerName: 'Acme',
  date: '2026-10-21', expiryDate: '2026-11-20', subtotal: '100.00', taxAmount: '15.00', taxRate: '15',
  taxInclusive: false, discountType: 'fixed', discountPercent: null, discount: null, additionalCharges: null,
  total: '115.00', notes: null, terms: null, currency: 'NZD', templateName: 'classic', status: 'draft',
  sentAt: null, publicViewedAt: null, respondedAt: null, respondedByName: null, responseNote: null,
  acceptedRevision: null, convertedInvoiceId: null, convertedInvoiceNumber: null,
  items: [{ id: 'l1', description: 'Design work', quantity: '1', unit: 'ea', rate: '100', rateUnit: 'ea', tax: null, total: '100.00' }],
  createdAt: '2026-10-21T00:00:00.000Z', updatedAt: '2026-10-21T00:00:00.000Z',
};

const invoice = {
  id: 'inv-1', invoiceNumber: 'INV-7', customerId: 'c1', date: '2026-10-21', dueDate: '2026-11-20',
  subtotal: 100, taxAmount: 15, total: 115, status: 'draft', currency: 'NZD', templateName: 'classic',
  items: [{ id: 'l1', description: 'Design work', quantity: 1, unit: 'each', rate: 100, total: 100 }],
} as Invoice;

class CrashBoundary extends React.Component<
  { onCrash: (message: string) => void; children: React.ReactNode },
  { crashed: boolean }
> {
  state = { crashed: false };
  static getDerivedStateFromError() { return { crashed: true }; }
  componentDidCatch(error: Error) { this.props.onCrash(error.message); }
  render() { return this.state.crashed ? null : this.props.children; }
}

type StackRoute = { [Name in keyof InvoiceStackParamList]: { name: Name; params?: InvoiceStackParamList[Name] } }[keyof InvoiceStackParamList];

describe('form screens presented as iOS modals', () => {
  const originalOS = Platform.OS;
  let client: QueryClient;

  beforeEach(() => {
    Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
    client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    useStore.setState({ permissions: ['invoices.read', 'invoices.write'] });
    jest.mocked(apiRequest).mockImplementation((async (path: string) => {
      if (path === '/api/customers') return { customers: [{ id: 'c1', name: 'Acme' }] };
      if (path === '/api/quotes/next-number') return { quoteNumber: 'QUO-8' };
      if (path === '/api/quotes/q1') return quote;
      if (path === '/api/quotes') return { quotes: [], counts: EMPTY_QUOTE_COUNTS };
      if (path.startsWith('/api/quote-requests')) return { requests: [], counts: { new: 0, quoted: 0, dismissed: 0 } };
      return {};
    }) as never);
    jest.spyOn(businessProfileApi, 'get').mockResolvedValue({ defaultTaxRate: 15, currency: 'NZD' } as never);
    jest.spyOn(invoicesApi, 'nextNumber').mockResolvedValue('INV-8');
    jest.spyOn(invoicesApi, 'customers').mockResolvedValue([{ id: 'c1', name: 'Acme' }] as never);
    jest.spyOn(invoicesApi, 'get').mockResolvedValue(invoice);
  });

  afterEach(() => {
    client.clear();
    jest.restoreAllMocks();
    Object.defineProperty(Platform, 'OS', { value: originalOS, configurable: true });
  });

  function openInvoicesTabAt(route: StackRoute) {
    const navigation = createNavigationContainerRef<MainTabParamList>();
    const crashes: string[] = [];
    const ui = render(
      <QueryClientProvider client={client}>
        <CrashBoundary onCrash={(message) => crashes.push(message)}>
          <NavigationContainer
            ref={navigation}
            initialState={{ routes: [{ name: 'Invoices', state: { routes: [route] } }] }}
          >
            <AppNavigator />
          </NavigationContainer>
        </CrashBoundary>
      </QueryClientProvider>,
    );
    return { ui, crashes, navigation };
  }

  /** Lets queries hydrate the form, which is when a remounting modal starts to loop. */
  const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 100)); });

  it('opens New quote from the quote list', async () => {
    const { ui, crashes } = openInvoicesTabAt({ name: 'QuoteList' });
    fireEvent.press(await ui.findByLabelText('New'));
    await settle();

    expect(crashes).toEqual([]);
    expect(ui.getByLabelText('Quote date')).toBeTruthy();
    expect(ui.getAllByRole('header', { name: 'New quote' })).toHaveLength(1);
    expect(ui.getByLabelText('Save')).toBeTruthy();
  });

  it('opens Edit quote from the quote detail with the saved lines', async () => {
    const { ui, crashes } = openInvoicesTabAt({ name: 'QuoteDetail', params: { quoteId: 'q1' } });
    fireEvent.press(await ui.findByText('Edit'));
    await settle();

    expect(crashes).toEqual([]);
    expect(ui.getByLabelText('Quote date')).toBeTruthy();
    expect(ui.getByText('Design work')).toBeTruthy();
    expect(ui.getAllByRole('header', { name: 'Edit quote' })).toHaveLength(1);
  });

  it('opens Edit invoice without mounting the form twice', async () => {
    const { ui, crashes, navigation } = openInvoicesTabAt({ name: 'InvoiceList' });
    await settle();
    act(() => navigation.navigate('Invoices', { screen: 'InvoiceEdit', params: { invoiceId: 'inv-1' } }));
    await settle();

    expect(crashes).toEqual([]);
    expect(ui.getByLabelText('Update')).toBeTruthy();
    expect(ui.getByText('Design work')).toBeTruthy();
    // The form loads its invoice once per mount.
    expect(invoicesApi.get).toHaveBeenCalledTimes(1);
  });

  it('leaves the keyboard to the tab layout on Android, so Edit invoice does not subtract it twice', async () => {
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    const { ui, crashes } = openInvoicesTabAt({ name: 'InvoiceEdit', params: { invoiceId: 'inv-1' } });
    await settle();

    expect(crashes).toEqual([]);
    expect(ui.getByTestId('keyboard-layout')).toContainElement(ui.getByLabelText('Update'));
    expect(ui.UNSAFE_getByType(KeyboardAvoidingView).props.behavior).toBeUndefined();
  });

  it('keeps the native header buttons on New invoice', async () => {
    const { ui, crashes, navigation } = openInvoicesTabAt({ name: 'InvoiceList' });
    await settle();
    act(() => navigation.navigate('Invoices', { screen: 'InvoiceCreate' }));
    await settle();

    expect(crashes).toEqual([]);
    expect(ui.getByText('Cancel')).toBeTruthy();
  });
});
