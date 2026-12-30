import React from 'react';
import { Alert } from 'react-native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import BankReconciliationMatchScreen from './BankReconciliationMatchScreen';
import { bankingApi } from '@/features/banking/api/bankingApi';
import { businessProfileApi } from '@/features/business-profile/api/businessProfileApi';

jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ goBack: jest.fn(), navigate: jest.fn() }), useRoute: () => ({ params: { transactionId: 'row' } }) }));
jest.mock('@/components/banking/StatementSummaryPanel', () => ({ StatementSummaryPanel: () => null }));
jest.mock('@/components/banking/ExistingSettlementPanel', () => ({ ExistingSettlementPanel: () => null }));
jest.mock('@/features/banking/api/bankingApi', () => ({ bankingApi: { getTransaction: jest.fn(), suggestions: jest.fn(), listReconciliationDocuments: jest.fn(), listLedgerAccounts: jest.fn(), acceptSuggestion: jest.fn(), settleGst: jest.fn() } }));
jest.mock('@/features/business-profile/api/businessProfileApi', () => ({ businessProfileApi: { get: jest.fn() } }));
const api = jest.mocked(bankingApi);
const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
const show = () => render(<QueryClientProvider client={client}><BankReconciliationMatchScreen /></QueryClientProvider>);
const registration = (gstRegistrationStatus: string) => jest.mocked(businessProfileApi.get).mockResolvedValue({ country: 'NZ', gstRegistrationStatus, gstRegisteredFrom: gstRegistrationStatus === 'registered' ? '2026-07-01' : null } as never);

beforeEach(() => {
  jest.clearAllMocks(); client.clear();
  api.getTransaction.mockResolvedValue({ id: 'row', bankAccountId: 'cheque', type: 'debit', amount: '115.00', transactionDate: '2026-10-12', description: 'BP Fuel', reference: null, isReconciled: false } as never);
  api.suggestions.mockResolvedValue({ transactionId: 'row', suggestions: [] } as never);
  api.listReconciliationDocuments.mockResolvedValue([]);
  api.listLedgerAccounts.mockResolvedValue([{ id: 'motor', name: 'Motor vehicle expenses', accountNumber: '5400', type: 'expense', accountClass: 'expense', currency: 'NZD', isActive: true }]);
  api.acceptSuggestion.mockResolvedValue({} as never);
});

it('asks a registered business about GST on a purchase and sends the answer', async () => {
  registration('registered');
  const screen = show();
  fireEvent.press(await screen.findByText('Motor vehicle expenses'));
  fireEvent.press(await screen.findByText('Includes GST ($15.00)'));
  expect(await screen.findByText('Includes $15.00 GST')).toBeTruthy();
  fireEvent.press(screen.getByText('Save reconciliation'));
  await waitFor(() => expect(api.acceptSuggestion).toHaveBeenCalledWith('row', expect.objectContaining({ splits: [{ accountId: 'motor', amount: '115.00', gst: 'included' }] })));
});

it('shows no GST choice to an unregistered business', async () => {
  registration('not_registered');
  const screen = show();
  fireEvent.press(await screen.findByText('Motor vehicle expenses'));
  fireEvent.press(await screen.findByText('Split $115.00'));
  expect(screen.queryByText(/GST/)).toBeNull();
  fireEvent.press(screen.getByText('Save reconciliation'));
  await waitFor(() => expect(api.acceptSuggestion).toHaveBeenCalledWith('row', expect.objectContaining({ splits: [{ accountId: 'motor', amount: '115.00' }] })));
});

it('does not code a purchase while GST settings are unavailable', async () => {
  jest.mocked(businessProfileApi.get).mockRejectedValue(new Error('Could not load business details'));
  const screen = show();
  fireEvent.press(await screen.findByText('Motor vehicle expenses'));
  expect(await screen.findByText('Could not load business details')).toBeTruthy();
  fireEvent.press(screen.getByText('Split $115.00'));
  fireEvent.press(screen.getByText('Save reconciliation'));
  expect(api.acceptSuggestion).not.toHaveBeenCalled();
});

it('records a GST payment to IRD and keeps the GST accounts out of the list', async () => {
  registration('registered');
  api.settleGst.mockResolvedValue({} as never);
  api.listLedgerAccounts.mockResolvedValue([{ id: 'gst', name: 'GST Collected on Sales', accountNumber: '2200', type: 'liability', accountClass: 'liability', currency: 'NZD', isActive: true }]);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const screen = show();
  fireEvent.press(await screen.findByText('GST payment to IRD'));
  expect(screen.queryByText('GST Collected on Sales')).toBeNull();
  expect(api.settleGst).not.toHaveBeenCalled();
  alert.mock.calls[0][2]!.find((button) => button.text === 'Record')!.onPress!();
  await waitFor(() => expect(api.settleGst).toHaveBeenCalledWith('row'));
});

it('asks before accepting a matching rule for a purchase', async () => {
  registration('registered');
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  api.suggestions.mockResolvedValue({ transactionId: 'row', suggestions: [{ id: 'rule', type: 'matching_rule', description: 'Fuel rule', amount: null, score: 90, reasons: ['Rule'], targetAccountId: 'motor' }] } as never);
  const screen = show();
  await screen.findByText('Motor vehicle expenses');
  await waitFor(() => { fireEvent.press(screen.getByText('Accept')); expect(alert).toHaveBeenCalled(); });
  expect(api.acceptSuggestion).not.toHaveBeenCalled();
  const buttons = alert.mock.calls[0][2]!;
  buttons.find((button) => button.text === 'Includes GST')!.onPress!();
  await waitFor(() => expect(api.acceptSuggestion).toHaveBeenCalledWith('row', { allocations: [], splits: [{ accountId: 'motor', amount: '115.00', gst: 'included' }] }));
});
