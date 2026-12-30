import type { BankTransactionDto } from '@ledgercraft/contracts';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { bankReconciliationApi } from '@/features/reconciliation/api/bankReconciliationApi';
import { MatchPanel } from '@/features/reconciliation/components/MatchPanel';
import { BankTransactionDetails } from '../BankTransactionDetails';

const line = { id: 'row', bankAccountId: 'cheque', transactionDate: '2026-10-12', description: 'BP Fuel', amount: '115.00', type: 'debit', source: 'import', isReconciled: false, splits: [], documentConnections: [], attachments: [] } as unknown as BankTransactionDto;
const split = { ...line, splits: [{ id: 's', category: 'Fuel', description: null, amount: '115.00' }] } as BankTransactionDto;
const details = (transaction: BankTransactionDto, onChanged = vi.fn()) => render(<MemoryRouter><BankTransactionDetails transaction={transaction} open onOpenChange={vi.fn()} onChanged={onChanged} /></MemoryRouter>);
afterEach(() => vi.restoreAllMocks());

it('offers files here and sends matching to Reconciliation', () => {
  details(line);
  expect(screen.getByRole('link', { name: 'Match in Reconciliation' })).toHaveAttribute('href', '/reconciliation');
  fireEvent.click(screen.getByRole('button', { name: 'Attach files' }));
  expect(screen.getByLabelText(/Choose images or PDFs/)).toBeInTheDocument();
  expect(screen.queryByText(/Split allocation|Connect documents/)).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Save files' })).toBeDisabled();
});

it('shows an old allocation as unposted and clears it', async () => {
  const clear = vi.spyOn(bankReconciliationApi, 'clearAllocations').mockResolvedValue(line);
  const onChanged = vi.fn();
  details(split, onChanged);
  expect(screen.getByText('This allocation is not in your accounts')).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Match in Reconciliation' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Clear allocation' }));
  await waitFor(() => expect(onChanged).toHaveBeenCalled());
  expect(clear).toHaveBeenCalledWith('row');
});

it('shows a posted split as a normal allocation', () => {
  details({ ...split, isReconciled: true });
  expect(screen.getByText('Split allocation')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Clear allocation' })).not.toBeInTheDocument();
});

it('asks for an old allocation to be cleared before the line can be matched', async () => {
  vi.spyOn(bankReconciliationApi, 'suggestions').mockResolvedValue({ transactionId: 'row', suggestions: [] });
  vi.spyOn(bankReconciliationApi, 'openBills').mockResolvedValue([]);
  vi.spyOn(bankReconciliationApi, 'accounts').mockResolvedValue([]);
  render(<MatchPanel transaction={split} bankAccounts={[]} open onOpenChange={vi.fn()} onChanged={vi.fn()} />);
  expect(await screen.findByRole('button', { name: 'Clear allocation' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Save reconciliation' })).not.toBeInTheDocument();
});
