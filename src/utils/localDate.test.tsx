import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { today } from '@/components/accounting/PreparationFields';
import { BankTransferDialog, BankTransactionDialog } from '@/components/bank-account/BankingActions';
import { ReconciliationSetupDialog } from '@/components/reconciliation/ReconciliationSetupDialog';
import JournalEntriesPage from '@/pages/JournalEntriesPage';
import { parseCSVTransactions } from '@/services/csvTransactionParser';

const { getJournalEntries } = vi.hoisted(() => ({ getJournalEntries: vi.fn(async (..._range: unknown[]) => []) }));
vi.mock('@/context/StableAuthContext', () => ({ useAuth: () => ({ user: { id: 'owner' } }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/components/layout/PageHeader', () => ({ PageHeader: () => null }));
vi.mock('@/services/supabaseDataService', () => ({ supabaseDataService: { getAccounts: vi.fn(async () => []), getJournalEntries } }));

// 9:30 am on 1 October in New Zealand, still 30 September in UTC. GitHub runs in UTC, where the
// two days never differ, so the time zone is set here.
beforeEach(() => {
  vi.stubEnv('TZ', 'Pacific/Auckland');
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-09-30T20:30:00Z') });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

it('runs in New Zealand time', () => {
  expect([new Date().getDate(), new Date().getUTCDate()]).toEqual([1, 30]);
});

it('starts accounting, GST and bill forms on the local day', () => {
  expect(today()).toBe('2026-10-01');
});

it('dates new bank entries and transfers today', () => {
  const props = { open: true, onOpenChange: vi.fn(), accounts: [], onSaved: vi.fn() };
  const entry = render(<BankTransactionDialog {...props} />);
  expect(screen.getByDisplayValue('2026-10-01')).toBeInTheDocument();
  entry.unmount();
  render(<BankTransferDialog {...props} />);
  expect(screen.getByDisplayValue('2026-10-01')).toBeInTheDocument();
});

it('sets a new reconciliation to the whole local month', () => {
  render(<ReconciliationSetupDialog open onOpenChange={vi.fn()} bankAccountId="" bankAccounts={[]} onSessionCreated={vi.fn()} />);
  expect(screen.getByDisplayValue('2026-10-01')).toBeInTheDocument();
  expect(screen.getByDisplayValue('2026-10-31')).toBeInTheDocument();
});

it('lists this month of journals from the 1st to the last day', async () => {
  render(<JournalEntriesPage />);
  await waitFor(() => expect(getJournalEntries).toHaveBeenCalled());
  expect(getJournalEntries.mock.calls[0]).toEqual(expect.arrayContaining(['2026-10-01', '2026-10-31']));
});

it.each([
  ['MM/DD/YYYY', '01/15/2026', '2026-01-15'],
  [undefined, '15 Jan 2026', '2026-01-15'],
  [undefined, '2026-01-15', '2026-01-15'],
  [undefined, '2026-01-15T00:00:00Z', '2026-01-15'],
  ['DD/MM/YYYY', '15/01/2026', '2026-01-15'],
])('imports a %s statement date %s as %s', async (format, value, expected) => {
  const result = await parseCSVTransactions(`Date,Description,Amount\n${value},Coffee,-4.50`, { date: 'Date', description: 'Description', amount: 'Amount' }, format);
  expect(result.errors).toEqual([]);
  expect(result.transactions[0].date).toBe(expected);
});

it.each(['2026-02-30', '02/30/2026'])('names the row of an impossible statement date %s', async (value) => {
  const result = await parseCSVTransactions(`Date,Description,Amount\n${value},Coffee,-4.50`, { date: 'Date', description: 'Description', amount: 'Amount' });
  expect(result.transactions).toEqual([]);
  expect(JSON.stringify(result.errors)).toContain(value);
});

// Nothing imports these leftovers from the old backend, apart from each other, or the live app
// never reaches the code in question. Do not add to this list.
const legacy = [
  'components/expense/ExpenseTaxInterface.tsx', 'components/tax/ComplianceStatus.tsx', 'components/tax/QuarterlyTrends.tsx',
  'components/tax/TaxConfigurationPanel.tsx', 'services/financialReportsService.ts', 'services/paymentService.ts',
  'services/simpleTaxService.ts', 'services/supabaseDataService.ts', 'utils/paymentDiagnostics.ts', 'utils/taxDataExample.ts',
];

it('finds no other new Date().toISOString() day outside the old backend', () => {
  const root = join(process.cwd(), 'src');
  const offenders = readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file) && !/__tests__|\.test\./.test(file))
    .filter((file) => /\.toISOString\(\)\s*\.(split|slice\(\s*0\s*,\s*10)/.test(readFileSync(join(root, file), 'utf8')))
    .map((file) => relative('.', file));
  // These two build the date in UTC, or shift it to local time first, so the UTC day is right.
  const correct = ['components/payment/PaymentReversalDialog.tsx', 'features/assistant/guidedQuestion.ts'];
  expect(offenders.filter((file) => !legacy.includes(file) && !correct.includes(file))).toEqual([]);
});
