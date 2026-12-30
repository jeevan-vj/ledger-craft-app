import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import BankReconciliationMatchScreen from './BankReconciliationMatchScreen';
import { bankingApi } from '@/features/banking/api/bankingApi';
import { businessProfileApi } from '@/features/business-profile/api/businessProfileApi';

jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ goBack: jest.fn(), navigate: jest.fn() }), useRoute: () => ({ params: { transactionId: 'row' } }) }));
jest.mock('@/components/banking/StatementSummaryPanel', () => ({ StatementSummaryPanel: () => null }));
jest.mock('@/components/banking/ExistingSettlementPanel', () => ({ ExistingSettlementPanel: () => null }));
jest.mock('@/features/banking/api/bankingApi', () => ({ bankingApi: { getTransaction: jest.fn(), suggestions: jest.fn(), listReconciliationDocuments: jest.fn(), listLedgerAccounts: jest.fn(), clearAllocations: jest.fn() } }));
jest.mock('@/features/business-profile/api/businessProfileApi', () => ({ businessProfileApi: { get: jest.fn() } }));
const api = jest.mocked(bankingApi);
const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
const show = () => render(<QueryClientProvider client={client}><BankReconciliationMatchScreen /></QueryClientProvider>);

it('clears an allocation that was never posted before the line can be matched', async () => {
  const line = { id: 'row', bankAccountId: 'cheque', type: 'debit', amount: '115.00', transactionDate: '2026-10-12', description: 'BP Fuel', reference: null, isReconciled: false, splits: [{ id: 's', category: 'Fuel', description: null, amount: '115.00' }], documentConnections: [], attachments: [] };
  jest.mocked(businessProfileApi.get).mockResolvedValue({ country: 'NZ', gstRegistrationStatus: 'not_registered', gstRegisteredFrom: null } as never);
  api.getTransaction.mockResolvedValueOnce(line as never).mockResolvedValue({ ...line, splits: [] } as never);
  api.suggestions.mockResolvedValue({ transactionId: 'row', suggestions: [] } as never);
  api.listReconciliationDocuments.mockResolvedValue([]);
  api.listLedgerAccounts.mockResolvedValue([]);
  api.clearAllocations.mockResolvedValue({ ...line, splits: [] } as never);
  const screen = show();
  expect(await screen.findByText('Not in your accounts')).toBeTruthy();
  expect(screen.queryByText('Save reconciliation')).toBeNull();
  fireEvent.press(screen.getByText('Clear allocation'));
  await waitFor(() => expect(api.clearAllocations).toHaveBeenCalledWith('row'));
  expect(await screen.findByText('Save reconciliation')).toBeTruthy();
});
