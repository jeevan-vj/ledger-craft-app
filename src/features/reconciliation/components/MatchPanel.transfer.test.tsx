import type { BankTransactionDto } from '@ledgercraft/contracts';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { bankApi } from '@/features/bank/api/bankApi';
import { bankReconciliationApi } from '../api/bankReconciliationApi';
import { MatchPanel } from './MatchPanel';

const transaction = { id: 'row', bankAccountId: 'cheque', type: 'debit', amount: '400.00', transactionDate: '2026-10-12', description: 'Card repayment', reference: null, isReconciled: false } as BankTransactionDto;
const bankAccounts = [{ id: 'cheque', accountName: 'Cheque', isActive: true }, { id: 'card', accountName: 'Card', isActive: true }];

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  vi.spyOn(bankReconciliationApi, 'openBills').mockResolvedValue([]);
  vi.spyOn(bankReconciliationApi, 'accounts').mockResolvedValue([]);
  vi.spyOn(bankReconciliationApi, 'suggestions').mockResolvedValue({ transactionId: 'row', suggestions: [] });
});
afterEach(() => vi.restoreAllMocks());

it('records a transfer from the imported line instead of creating two new ones', async () => {
  const create = vi.spyOn(bankApi, 'createTransfer');
  const transfer = vi.spyOn(bankReconciliationApi, 'transfer').mockResolvedValue({ transactionId: 'row', transferId: 'transfer', outcome: 'linked', otherTransactionId: 'other' });
  const onChanged = vi.fn(); const onOpenChange = vi.fn();
  render(<MatchPanel transaction={transaction} bankAccounts={bankAccounts} open onOpenChange={onOpenChange} onChanged={onChanged} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Transfer' }));
  expect(screen.getByRole('button', { name: 'Record transfer' })).toBeDisabled();
  fireEvent.keyDown(screen.getByRole('combobox', { name: 'Other bank account' }), { key: 'ArrowDown' });
  expect(screen.queryByRole('option', { name: 'Cheque' })).not.toBeInTheDocument();
  fireEvent.click(await screen.findByRole('option', { name: 'Card' }));
  fireEvent.click(screen.getByRole('button', { name: 'Record transfer' }));
  await waitFor(() => expect(transfer).toHaveBeenCalledWith('row', 'card'));
  await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  expect(onChanged).toHaveBeenCalled();
  expect(create).not.toHaveBeenCalled();
});
