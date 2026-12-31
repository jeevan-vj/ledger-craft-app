import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReconciliationSession } from '@/types/reconciliation';
import { ReconciliationWorkspace } from './ReconciliationWorkspace';

const service = vi.hoisted(() => ({
  getBankTransactions: vi.fn(), getBookEntries: vi.fn(), generateSummary: vi.fn(), autoMatch: vi.fn(),
}));
vi.mock('@/services/reconciliationService', () => ({ reconciliationService: service }));

const session = {
  id: 's1', statementStartDate: '2026-10-01', statementEndDate: '2026-10-31', status: 'in_progress',
  statementOpeningBalance: 0, statementClosingBalance: 115, matchedCount: 0,
} as unknown as ReconciliationSession;
const line = (id: string, description: string, isReconciled: boolean) =>
  ({ id, description, isReconciled, amount: 115, type: 'credit', transactionDate: '2026-10-03' });
const entry = { id: 'b1', type: 'invoice', description: 'Invoice INV-1', date: '2026-10-02', amount: 115, isReconciled: false };

/** Fixed light backgrounds with no dark variant: theme text is near-white on these in dark mode. */
function lightOnlySurfaces(root: HTMLElement) {
  return [...root.querySelectorAll('[class]')]
    .map(element => (element.getAttribute('class') ?? '').split(/\s+/))
    .filter(classes => classes.some(name => /^bg-(white|(slate|gray|blue|green|red|amber|emerald)-(50|100))(\/\d+)?$/.test(name))
      && !classes.some(name => name.startsWith('dark:bg-')))
    .map(classes => classes.join(' '));
}

beforeEach(() => {
  service.getBankTransactions.mockResolvedValue([line('t1', 'Matched line', true), line('t2', 'Open line', false)]);
  service.getBookEntries.mockResolvedValue([entry]);
  service.generateSummary.mockResolvedValue({
    session, bookBalance: 115, adjustedBankBalance: 115, finalDifference: 0, isReconciled: false,
    outstandingDeposits: [], outstandingChecks: [], otherAdjustments: [], warnings: [],
  });
  service.autoMatch.mockResolvedValue([{
    bankTransaction: line('t2', 'Open line', false), bookItem: entry, confidenceScore: 90, matchReasons: ['Same date'],
  }]);
});

it('uses surfaces that follow the theme for the page, rows, selection and suggestions', async () => {
  const { container } = render(
    <ReconciliationWorkspace session={session} bankAccountId="bank" onClose={vi.fn()} onSessionUpdate={vi.fn()} />,
  );
  fireEvent.click(await screen.findByText('Open line'));
  fireEvent.click(screen.getByRole('button', { name: 'Auto-Match' }));
  expect(await screen.findByRole('checkbox', { name: 'Select match for Open line' })).toBeChecked();
  expect(screen.getByText('Matched line')).toBeInTheDocument();
  expect(lightOnlySurfaces(container)).toEqual([]);
});

it('counts deposits, checks and other adjustments on the Adjustments tab', async () => {
  const adjustment = (id: string) => ({ id, description: id, amount: 1, adjustmentType: 'bank_error' });
  service.generateSummary.mockResolvedValue({
    session, bookBalance: 115, adjustedBankBalance: 115, finalDifference: 0, isReconciled: false,
    outstandingDeposits: [adjustment('d1')], outstandingChecks: [adjustment('c1'), adjustment('c2')],
    otherAdjustments: [adjustment('o1')], warnings: [],
  });
  render(<ReconciliationWorkspace session={session} bankAccountId="bank" onClose={vi.fn()} onSessionUpdate={vi.fn()} />);
  expect(await screen.findByRole('tab', { name: 'Adjustments (4)' })).toBeInTheDocument();
});
