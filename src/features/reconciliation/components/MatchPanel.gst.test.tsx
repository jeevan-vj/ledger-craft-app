import type { AccountDto, BankTransactionDto } from '@ledgercraft/contracts';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { businessProfileApi } from '@/features/business-profile/api/businessProfileApi';
import type { BusinessProfile } from '@/types';
import { bankReconciliationApi } from '../api/bankReconciliationApi';
import { MatchPanel } from './MatchPanel';
import { gstInside } from './reconciliationMath';

const transaction = { id: 'row', bankAccountId: 'cheque', type: 'debit', amount: '115.00', transactionDate: '2026-10-12', description: 'BP Fuel', reference: null, isReconciled: false } as BankTransactionDto;
const profile = (gstRegistrationStatus: BusinessProfile['gstRegistrationStatus']) => ({ country: 'NZ', gstRegistrationStatus, gstRegisteredFrom: '2026-07-01' }) as BusinessProfile;
const motor = { id: 'motor', name: 'Motor vehicle expenses', accountNumber: '5400', type: 'expense', accountClass: 'expense' } as AccountDto;
const drawings = { id: 'drawings', name: 'Owner drawings', accountNumber: '3100', type: 'equity', accountClass: 'equity' } as AccountDto;

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  vi.spyOn(bankReconciliationApi, 'openBills').mockResolvedValue([]);
  vi.spyOn(bankReconciliationApi, 'accounts').mockResolvedValue([motor, drawings]);
  vi.spyOn(bankReconciliationApi, 'suggestions').mockResolvedValue({ transactionId: 'row', suggestions: [] });
  vi.spyOn(bankReconciliationApi, 'accept').mockResolvedValue({} as never);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const choose = async (label: string, option: RegExp | string) => {
  fireEvent.keyDown(screen.getByRole('combobox', { name: label }), { key: 'ArrowDown' });
  fireEvent.click(await screen.findByRole('option', { name: option }));
};
const open = async () => {
  render(<MatchPanel transaction={transaction} bankAccounts={[]} open onOpenChange={vi.fn()} onChanged={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Split remainder' }));
};
const save = () => screen.getByRole('button', { name: 'Save reconciliation' });

it('asks a GST registered business about GST before a purchase can be saved', async () => {
  vi.spyOn(businessProfileApi, 'get').mockResolvedValue(profile('registered'));
  await open();
  await choose('Remainder account', 'Motor vehicle expenses');
  expect(save()).toBeDisabled();
  await choose('GST on this purchase', /Includes GST \(\$15\.00\)/);
  expect(save()).toBeEnabled();
  fireEvent.click(save());
  await waitFor(() => expect(bankReconciliationApi.accept).toHaveBeenCalledWith('row', expect.objectContaining({ splits: [{ accountId: 'motor', amount: '115.00', gst: 'included' }] })));
});

it('does not ask about GST for accounts that are not purchases', async () => {
  vi.spyOn(businessProfileApi, 'get').mockResolvedValue(profile('registered'));
  await open();
  await choose('Remainder account', 'Owner drawings');
  expect(screen.queryByRole('combobox', { name: 'GST on this purchase' })).not.toBeInTheDocument();
  expect(save()).toBeEnabled();
});

it('shows no GST choice to an unregistered business', async () => {
  vi.spyOn(businessProfileApi, 'get').mockResolvedValue(profile('not_registered'));
  await open();
  await choose('Remainder account', 'Motor vehicle expenses');
  expect(screen.queryByRole('combobox', { name: 'GST on this purchase' })).not.toBeInTheDocument();
  fireEvent.click(save());
  await waitFor(() => expect(bankReconciliationApi.accept).toHaveBeenCalledWith('row', expect.objectContaining({ splits: [{ accountId: 'motor', amount: '115.00' }] })));
});

it('records a GST refund from IRD on a money-in line', async () => {
  vi.spyOn(businessProfileApi, 'get').mockResolvedValue(profile('registered'));
  vi.spyOn(bankReconciliationApi, 'openInvoices').mockResolvedValue([]);
  const settle = vi.spyOn(bankReconciliationApi, 'settleGst').mockResolvedValue({} as never);
  const onChanged = vi.fn();
  render(<MatchPanel transaction={{ ...transaction, type: 'credit' }} bankAccounts={[]} open onOpenChange={vi.fn()} onChanged={onChanged} />);
  fireEvent.click(await screen.findByRole('button', { name: 'GST refund from IRD' }));
  await waitFor(() => expect(onChanged).toHaveBeenCalled());
  expect(settle).toHaveBeenCalledWith('row');
});

it('keeps the GST accounts out of the account list', async () => {
  vi.spyOn(businessProfileApi, 'get').mockResolvedValue(profile('registered'));
  vi.spyOn(bankReconciliationApi, 'accounts').mockResolvedValue([motor, { ...drawings, id: 'gst', name: 'GST Collected on Sales', accountNumber: '2200' }]);
  await open();
  expect(screen.getByRole('button', { name: 'GST payment to IRD' })).toBeInTheDocument();
  fireEvent.keyDown(screen.getByRole('combobox', { name: 'Remainder account' }), { key: 'ArrowDown' });
  expect(await screen.findByRole('option', { name: 'Motor vehicle expenses' })).toBeInTheDocument();
  expect(screen.queryByRole('option', { name: 'GST Collected on Sales' })).not.toBeInTheDocument();
});

it('works out GST the same way as the server', () => {
  expect(['115', '19.99', '0.01', '100', '1234.56'].map(gstInside)).toEqual(['15.00', '2.61', '0.00', '13.04', '161.03']);
});
