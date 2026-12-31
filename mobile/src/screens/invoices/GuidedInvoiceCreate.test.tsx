import React from 'react';
import { KeyboardAvoidingView, Platform } from 'react-native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import GuidedInvoiceCreate from './GuidedInvoiceCreate';
import { businessProfileService } from '@/services/businessProfileService';
import { customerService } from '@/services/customerService';
import { invoiceService } from '@/services/invoiceService';
import { itemService } from '@/services/itemService';

const mockReplace = jest.fn();
const mockGoBack = jest.fn();

jest.mock('@react-navigation/native', () => {
  const actual = jest.requireActual('@react-navigation/native');
  return {
    ...actual,
    useNavigation: () => ({
      replace: mockReplace,
      goBack: mockGoBack,
      setOptions: jest.fn(),
      navigate: jest.fn(),
    }),
  };
});

jest.mock('@/hooks/useTabScreenInsets', () => ({
  useTabScreenInsets: () => ({
    safeArea: { top: 0, bottom: 0, left: 0, right: 0 },
    tabBarClearance: 0,
    bottomPadding: 24,
  }),
}));

jest.mock('@/services/invoiceService', () => ({
  invoiceService: {
    generateInvoiceNumber: jest.fn(),
    fetchCustomers: jest.fn(),
    createInvoice: jest.fn(),
  },
}));

jest.mock('@/services/customerService', () => ({
  customerService: {
    createCustomer: jest.fn(),
  },
}));

jest.mock('@/services/itemService', () => ({
  itemService: {
    fetchItems: jest.fn(),
    fetchCategories: jest.fn(),
    createItem: jest.fn(),
  },
}));

jest.mock('@/services/businessProfileService', () => ({
  businessProfileService: {
    getBusinessProfile: jest.fn(),
  },
}));

const profile = {
  id: 'biz',
  userId: 'user-1',
  name: 'Kauri Studio',
  email: 'owner@example.com',
  country: 'Australia',
  invoiceNumberFormat: 'INV-{YYYY}-{SEQ}',
  invoiceNumberSequence: 4,
  gstRegistrationStatus: 'registered' as const,
  defaultTaxRate: 10,
  defaultNotes: 'Thanks',
  defaultTerms: 'Due on receipt',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const existingCustomer = { id: 'c-old', name: 'Old Client', email: 'old@example.com' };

function renderCreate(requestedCustomerId?: string) {
  return render(<GuidedInvoiceCreate requestedCustomerId={requestedCustomerId} />);
}

const catalogue = [
  { id: 'i-gutter', name: 'Gutter clean', type: 'service', salePrice: 120.5, unit: 'hour', enableSaleInfo: true, enablePurchaseInfo: false, isActive: true },
  { id: 'i-bulb', name: 'LED bulb', type: 'product', salePrice: 12, unit: 'each', enableSaleInfo: true, enablePurchaseInfo: false, isActive: true },
];

async function addOneOffLine(screen: ReturnType<typeof renderCreate>, description: string, price: string) {
  fireEvent.press(await screen.findByRole('button', { name: 'Add one-off line' }));
  const descriptions = screen.getAllByLabelText('Description');
  const prices = screen.getAllByLabelText('Price');
  fireEvent.changeText(descriptions[descriptions.length - 1], description);
  fireEvent.changeText(prices[prices.length - 1], price);
}

async function fillLine(screen: ReturnType<typeof renderCreate>) {
  await addOneOffLine(screen, 'Logo design', '80');
  fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
  expect(await screen.findByText('Review and save')).toBeTruthy();
}

describe('GuidedInvoiceCreate', () => {
  beforeEach(() => {
    mockReplace.mockClear();
    mockGoBack.mockClear();
    (invoiceService.generateInvoiceNumber as jest.Mock).mockResolvedValue('INV-2026-0004');
    (invoiceService.fetchCustomers as jest.Mock).mockResolvedValue([existingCustomer]);
    (invoiceService.createInvoice as jest.Mock).mockResolvedValue({ id: 'inv-1' });
    (customerService.createCustomer as jest.Mock).mockResolvedValue({
      id: 'c-new',
      name: 'Harbour Cafe',
      email: 'hi@harbour.test',
      phone: null,
      address: null,
      city: null,
      state: null,
      zip: null,
      country: 'Australia',
    });
    (businessProfileService.getBusinessProfile as jest.Mock).mockResolvedValue(profile);
    (itemService.fetchItems as jest.Mock).mockResolvedValue(catalogue);
    (itemService.fetchCategories as jest.Mock).mockResolvedValue([]);
    (itemService.createItem as jest.Mock).mockReset();
  });

  it('lets Android resize the invoice form once when the keyboard opens', async () => {
    const originalOS = Platform.OS;
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
    try {
      const screen = renderCreate();
      await screen.findByText('Who is this invoice for?');
      // The Android tab layout already removes the keyboard height. Subtracting it
      // again leaves the Amount field below a collapsed scroll viewport.
      expect(screen.UNSAFE_getByType(KeyboardAvoidingView).props.behavior).toBeUndefined();
    } finally {
      Object.defineProperty(Platform, 'OS', { configurable: true, value: originalOS });
    }
  });

  it('does not preselect a customer and keeps GST in the country currency', async () => {
    const screen = renderCreate();

    const existing = await screen.findByLabelText('Old Client');
    expect(existing).toHaveProp('accessibilityRole', 'radio');
    expect(existing).toHaveProp('accessibilityState', { selected: false });
    expect(screen.getByLabelText('Add someone new')).toHaveProp(
      'accessibilityState',
      { selected: false },
    );
    expect(screen.queryByLabelText('Customer name')).toBeNull();
    expect(screen.queryByTestId('profile-completeness-banner')).toBeNull();
    expect(screen.queryByText(/before you send/i)).toBeNull();

    fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByTestId('first-invoice-error')).toHaveTextContent('Choose a customer or add someone new.');

    fireEvent.press(existing);
    fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('GST at 10% will be added.')).toBeTruthy();
    expect(screen.getByText('Amounts are in AUD.')).toBeTruthy();

    await fillLine(screen);
    expect(screen.getAllByText('A$80.00').length).toBeGreaterThan(0);
    expect(screen.getByText('A$8.00')).toBeTruthy();
    expect(screen.getByText('A$88.00')).toBeTruthy();
    expect(screen.getByText('INV-2026-0004')).toBeTruthy();

    fireEvent.press(screen.getByRole('button', { name: 'Create draft' }));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('InvoiceDetail', {
      invoiceId: 'inv-1',
      entry: 'create',
    }));
    expect(customerService.createCustomer).not.toHaveBeenCalled();
    expect(invoiceService.createInvoice).toHaveBeenCalledWith(
      expect.objectContaining({
        customerId: 'c-old',
        currency: 'AUD',
        taxAmount: 8,
        total: 88,
        status: 'draft',
        invoiceNumber: 'INV-2026-0004',
        notes: 'Thanks',
        terms: 'Due on receipt',
      }),
      [expect.objectContaining({ description: 'Logo design', quantity: 1, rate: 80, total: 80 })],
    );
  });

  it('creates a customer from a name and optional email', async () => {
    (invoiceService.fetchCustomers as jest.Mock).mockResolvedValue([]);
    const screen = renderCreate();

    expect(await screen.findByText('Who is this invoice for?')).toBeTruthy();
    expect(screen.queryByRole('radio')).toBeNull();
    fireEvent.changeText(screen.getByLabelText('Customer name'), 'Harbour Cafe');
    fireEvent.changeText(screen.getByLabelText('Email'), 'hi@harbour.test');
    fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
    await fillLine(screen);
    fireEvent.press(screen.getByRole('button', { name: 'Create draft' }));

    await waitFor(() => expect(customerService.createCustomer).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Harbour Cafe', email: 'hi@harbour.test', country: 'Australia' }),
    ));
    expect(invoiceService.createInvoice).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: 'c-new', currency: 'AUD' }),
      expect.any(Array),
    );
  });

  it('builds the invoice from catalogue items, with quantity and several lines', async () => {
    const screen = renderCreate('c-old');
    await screen.findByText('Who is this invoice for?');
    fireEvent.press(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByText('What are you charging?')).toBeTruthy();
    expect(screen.queryByLabelText('Amount')).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByTestId('first-invoice-error')).toHaveTextContent('Add an item to charge for.');

    fireEvent.press(screen.getByRole('button', { name: 'Add item' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Gutter clean' }));
    expect(await screen.findByDisplayValue('Gutter clean')).toBeTruthy();
    expect(screen.getByDisplayValue('120.50')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('Quantity'), '2');

    fireEvent.press(screen.getByRole('button', { name: 'Add item' }));
    fireEvent.press(await screen.findByRole('button', { name: 'LED bulb' }));
    expect(await screen.findByDisplayValue('LED bulb')).toBeTruthy();
    // 2 × 120.50 + 12.00 = 253.00, plus 10% GST.
    expect(screen.getByTestId('invoice-lines-total')).toHaveTextContent('A$278.30');

    fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Review and save')).toBeTruthy();
    expect(screen.getByText('Gutter clean')).toBeTruthy();
    expect(screen.getByText('2 × A$120.50')).toBeTruthy();
    expect(screen.getByText('A$241.00')).toBeTruthy();
    expect(screen.getByText('LED bulb')).toBeTruthy();
    expect(screen.getByText('A$25.30')).toBeTruthy();
    expect(screen.getByText('A$278.30')).toBeTruthy();

    fireEvent.press(screen.getByRole('button', { name: 'Create draft' }));
    await waitFor(() => expect(invoiceService.createInvoice).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: 'c-old', subtotal: 253, taxAmount: 25.3, total: 278.3 }),
      [
        expect.objectContaining({ description: 'Gutter clean', quantity: 2, unit: 'hour', rate: 120.5, total: 241 }),
        expect.objectContaining({ description: 'LED bulb', quantity: 1, unit: 'each', rate: 12, total: 12 }),
      ],
    ));
  });

  it('creates a missing item in the catalogue and adds it to the invoice', async () => {
    (itemService.createItem as jest.Mock).mockResolvedValue({
      id: 'i-new', name: 'Roof inspection', type: 'product', salePrice: '95', unit: 'unit', enableSaleInfo: true, enablePurchaseInfo: false,
    });
    const screen = renderCreate('c-old');
    await screen.findByText('Who is this invoice for?');
    fireEvent.press(screen.getByRole('button', { name: 'Continue' }));

    fireEvent.press(await screen.findByRole('button', { name: 'Add item' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Create new item' }));
    fireEvent.changeText(screen.getByLabelText('Item name'), 'Roof inspection');
    fireEvent.changeText(screen.getByLabelText('Sale price'), '95');
    fireEvent.press(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => expect(itemService.createItem).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Roof inspection', salePrice: '95', enableSaleInfo: true }),
    ));
    expect(await screen.findByDisplayValue('Roof inspection')).toBeTruthy();
    expect(screen.getByDisplayValue('95.00')).toBeTruthy();
  });

  it('removes a line', async () => {
    const screen = renderCreate('c-old');
    await screen.findByText('Who is this invoice for?');
    fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
    await addOneOffLine(screen, 'Call-out', '50');
    fireEvent.press(screen.getByRole('button', { name: 'Remove Call-out' }));
    expect(screen.queryByDisplayValue('Call-out')).toBeNull();
  });

  it('preselects only a requested customer', async () => {
    const screen = renderCreate('c-old');
    const existing = await screen.findByRole('radio', { name: 'Old Client' });
    expect(existing).toHaveProp('accessibilityState', { selected: true });
  });

  it('retries when the invoice number cannot be prepared', async () => {
    (invoiceService.generateInvoiceNumber as jest.Mock)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce('INV-2026-0004');
    const screen = renderCreate();

    expect(await screen.findByText('Invoice not ready')).toBeTruthy();
    expect(screen.queryByText(/INV-/)).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Who is this invoice for?')).toBeTruthy();
  });
});

it('saves an unregistered business invoice with GST off and no zero-rated code', async () => {
  (invoiceService.createInvoice as jest.Mock).mockClear();
  (businessProfileService.getBusinessProfile as jest.Mock).mockResolvedValue({ ...profile, country: 'New Zealand', gstRegistrationStatus: 'not_registered', defaultTaxRate: 0 });
  const screen = renderCreate('c-old');
  await screen.findByText('Who is this invoice for?');
  fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
  await addOneOffLine(screen, 'Consulting', '80');
  expect(screen.queryByRole('button', { name: 'Zero-rated' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Exempt' })).toBeNull();
  fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
  await screen.findByText('Review and save');
  fireEvent.press(screen.getByRole('button', { name: 'Create draft' }));
  await waitFor(() => expect(invoiceService.createInvoice).toHaveBeenCalled());
  expect(screen.queryByText('Choose zero-rated or exempt for a sale with no GST.')).toBeNull();
});

it('still asks a registered business to choose zero-rated or exempt when GST is off', async () => {
  (invoiceService.createInvoice as jest.Mock).mockClear();
  (businessProfileService.getBusinessProfile as jest.Mock).mockResolvedValue({ ...profile, country: 'Singapore', gstRegistrationStatus: 'registered', defaultTaxRate: 0 });
  const screen = renderCreate('c-old');
  await screen.findByText('Who is this invoice for?');
  fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
  expect(await screen.findByRole('button', { name: 'Zero-rated' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Exempt' })).toBeTruthy();
  await addOneOffLine(screen, 'Consulting', '80');
  fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
  await screen.findByText('Review and save');
  fireEvent.press(screen.getByRole('button', { name: 'Create draft' }));
  expect(await screen.findByTestId('first-invoice-error')).toHaveTextContent('Choose zero-rated or exempt for a sale with no GST.');
  expect(invoiceService.createInvoice).not.toHaveBeenCalled();
});

it('blocks an NZ tax invoice over1000 when the selected buyer lacks every identifier', async () => {
 (invoiceService.createInvoice as jest.Mock).mockClear();
 (invoiceService.fetchCustomers as jest.Mock).mockResolvedValue([{ id: 'no-id', name: 'Buyer without identifier', email: '' }]);
 (businessProfileService.getBusinessProfile as jest.Mock).mockResolvedValue({ ...profile, country: 'New Zealand', gstRegistrationStatus: 'registered', defaultTaxRate: 15 });
 const screen = renderCreate('no-id'); await screen.findByText('Who is this invoice for?'); fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
 await addOneOffLine(screen, 'Consulting', '1001'); fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
 await screen.findByText('Review and save'); fireEvent.press(screen.getByRole('button', { name: 'Create draft' }));
 expect(await screen.findByTestId('first-invoice-error')).toHaveTextContent(/buyer identifier/i); expect(invoiceService.createInvoice).not.toHaveBeenCalled();
});
