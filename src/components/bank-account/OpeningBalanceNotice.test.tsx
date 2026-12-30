import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { bankLedgerApi } from '@/features/accounting-completion/bankLedgerApi';
import type { BankAccount } from '@/types/bankTransaction';
import { OpeningBalanceNotice } from './OpeningBalanceNotice';

const auth = vi.hoisted(() => ({ permissions: ['banking.read', 'banking.write'] }));
vi.mock('@/context/StableAuthContext', () => ({ useAuth: () => ({ me: { organisation: { id: 'company' }, permissions: auth.permissions } }) }));
vi.mock('@/features/accounting-completion/bankLedgerApi', () => ({ bankLedgerApi: { prepare: vi.fn() } }));

const account = (id: string, openingBalance: number, extra: Partial<BankAccount> = {}): BankAccount => ({ id, accountName: id, accountNumber: '1', bankName: 'Test', accountType: 'checking', currency: 'NZD', openingBalance, currentBalance: openingBalance, isActive: true, openingBalanceStatus: 'not_posted', ...extra });
const Target = () => <pre data-testid="state">{JSON.stringify(useLocation().state)}</pre>;
const mount = (accounts: BankAccount[]) => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><Routes><Route path="/" element={<OpeningBalanceNotice accounts={accounts} />} /><Route path="/accounts" element={<Target />} /></Routes></MemoryRouter></QueryClientProvider>);

beforeEach(() => {
  auth.permissions = ['banking.read', 'banking.write'];
  vi.mocked(bankLedgerApi.prepare).mockReset().mockImplementation(async (id) => ({ id: `ledger-${id}` }) as never);
});

it('stays quiet when every opening balance is in the reports', () => {
  mount([account('Cheque', 10000, { openingBalanceStatus: 'posted' }), account('New', 0, { openingBalanceStatus: 'none' })]);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('takes every unposted account to the one opening entry, with money owed as a credit', async () => {
  mount([account('Cheque', 10000), account('Card', -250.5), account('Dollars', 90, { currency: 'USD' })]);
  expect(screen.getByRole('alert')).toHaveTextContent('Cheque: $10,000.00');
  expect(screen.getByRole('alert')).toHaveTextContent('active NZD accounts only');
  await userEvent.click(screen.getByRole('button', { name: 'Review and post opening balances' }));
  expect(JSON.parse((await screen.findByTestId('state')).textContent!)).toEqual({ openingLines: [
    { accountId: 'ledger-Cheque', debit: '10000.00', credit: '0.00' },
    { accountId: 'ledger-Card', debit: '0.00', credit: '250.50' },
  ] });
});

it('points to journals, not a second opening entry, when one is already posted', () => {
  mount([account('Savings', 500, { openingBalanceStatus: 'needs_correction' })]);
  expect(screen.getByRole('alert')).toHaveTextContent('Don’t post it again');
  expect(screen.getByRole('link', { name: 'View journal entries' })).toHaveAttribute('href', '/journal-entries');
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

it('shows the notice without the action to someone who cannot post', () => {
  auth.permissions = ['banking.read'];
  mount([account('Cheque', 10000)]);
  expect(screen.getByRole('alert')).toBeInTheDocument();
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});
