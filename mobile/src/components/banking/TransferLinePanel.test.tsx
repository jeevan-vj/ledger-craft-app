import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TransferLinePanel } from './TransferLinePanel';
import { bankingApi, type BankTransactionDto } from '@/features/banking/api/bankingApi';

jest.mock('@/features/banking/api/bankingApi', () => ({ bankingApi: { listAccounts: jest.fn(), transferLine: jest.fn(), createTransfer: jest.fn() } }));
const api = jest.mocked(bankingApi);
const line = { id: 'line', bankAccountId: 'card', type: 'credit', amount: '400.00' } as BankTransactionDto;
const account = (id: string, accountName: string, isActive = true) => ({ id, accountName, bankName: 'Test Bank', isActive });
const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
const show = (onTransferred = jest.fn()) => ({ onTransferred, ...render(<QueryClientProvider client={client}><TransferLinePanel transaction={line} onTransferred={onTransferred} /></QueryClientProvider>) });

beforeEach(() => {
  jest.clearAllMocks(); client.clear();
  api.listAccounts.mockResolvedValue([account('card', 'Card'), account('cheque', 'Cheque'), account('old', 'Closed account', false)] as never);
  api.transferLine.mockResolvedValue({ transferId: 'transfer', outcome: 'linked' });
});

it('uses the imported line as one side, including money coming in', async () => {
  const screen = show();
  expect(screen.getByText('This money came from another account')).toBeTruthy();
  fireEvent.press(screen.getByText('Transfer between my accounts'));
  const cheque = await screen.findByText('Cheque');
  expect(screen.queryByText('Card')).toBeNull();
  expect(screen.queryByText('Closed account')).toBeNull();
  fireEvent.press(cheque);
  await waitFor(() => expect(screen.onTransferred).toHaveBeenCalled());
  expect(api.transferLine).toHaveBeenCalledWith('line', 'cheque');
  expect(api.createTransfer).not.toHaveBeenCalled();
});

it('shows the server message and stays open when the transfer is refused', async () => {
  api.transferLine.mockRejectedValue(new Error('Bank transaction is already reconciled'));
  const screen = show();
  fireEvent.press(screen.getByText('Transfer between my accounts'));
  fireEvent.press(await screen.findByText('Cheque'));
  expect(await screen.findByText('Bank transaction is already reconciled')).toBeTruthy();
  expect(screen.onTransferred).not.toHaveBeenCalled();
});

it('explains when there is no other active account', async () => {
  api.listAccounts.mockResolvedValue([account('card', 'Card')] as never);
  const screen = show();
  fireEvent.press(screen.getByText('Transfer between my accounts'));
  expect(await screen.findByText('Add another active bank account to record a transfer.')).toBeTruthy();
});
