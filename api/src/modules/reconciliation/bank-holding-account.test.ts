import { describe, expect, it } from 'vitest';
import type { BankTransactionDto, FinancialReportResponse, ReconciliationSummaryDto } from '@ledgercraft/contracts';
import { withTestDb } from '../../test/harness';
import { settlementFixture } from '../currency/settlement.test-helper';

type Fixture = Awaited<ReturnType<typeof settlementFixture>>;
const october = { statementStartDate: '2026-10-01', statementEndDate: '2026-10-31' };

async function importLines(f: Fixture, rows: Array<[string, string, 'debit' | 'credit', string?]>) {
  return (await f.request<{ transactions: BankTransactionDto[] }>('/api/bank-transactions/import', 'POST', { bankAccountId: f.bank.id,
    transactions: rows.map(([description, amount, type, transactionDate = '2026-10-12']) => ({ description, amount, type, transactionDate })) }, 201)).transactions;
}
const statement = (f: Fixture, closing: string) => f.request<{ id: string }>('/api/reconciliation-sessions', 'POST',
  { bankAccountId: f.bank.id, ...october, statementOpeningBalance: '0', statementClosingBalance: closing }, 201);
const summary = (f: Fixture, id: string) => f.request<ReconciliationSummaryDto>(`/api/reconciliation-sessions/${id}/summary`, 'GET');
async function books(f: Fixture, basis = 'accrual') {
  const report = await f.request<FinancialReportResponse>(`/api/reports/financial?from=2026-10-01&to=2026-10-31&basis=${basis}`, 'GET');
  expect(report.trialBalance.balanced && report.balanceSheet.balanced).toBe(true);
  const closing = (number: string) => report.trialBalance.rows.find((row) => row.accountNumber === number)?.balance ?? '0.00';
  return { revenue: report.profitLoss.revenue, expenses: report.profitLoss.expenses, holding: closing('SUSPENSE'), cost: closing('5300'), cash: report.cashFlow.closingCash };
}
const run = (test: (f: Fixture) => Promise<void>) => async () => withTestDb(async () => {
  const f = await settlementFixture();
  try { await test(f); } finally { await f.sql.end({ timeout: 5 }); }
});

describe('uncoded bank lines', () => {
  it.each(['accrual', 'cash'])('stay out of %s profit until coded, and return to holding on undo', (basis) => run(async (f) => {
    const [fuel, receipt] = await importLines(f, [['Fuel', '115', 'debit'], ['Unknown receipt', '300', 'credit']]);
    expect(await books(f, basis)).toEqual({ revenue: '0.00', expenses: '0.00', holding: '-185.00', cost: '0.00', cash: '185.00' });
    await f.request(`/api/bank-transactions/${fuel.id}/accept`, 'POST', { splits: [{ accountId: f.cost.id, amount: '115' }] }, 201);
    expect(await books(f, basis)).toEqual({ revenue: '0.00', expenses: '115.00', holding: '-300.00', cost: '115.00', cash: '185.00' });
    await f.request(`/api/bank-transactions/${receipt.id}/personal`, 'POST', {}, 201);
    expect(await books(f, basis)).toMatchObject({ revenue: '0.00', holding: '0.00' });
    await f.request(`/api/bank-transactions/${fuel.id}/undo`, 'POST', { reason: 'Wrong account', reversalDate: '2026-10-12' });
    expect(await books(f, basis)).toMatchObject({ expenses: '0.00', holding: '115.00', cost: '0.00', cash: '185.00' });
  })());

  it('cannot be coded to the holding account itself', run(async (f) => {
    const [fuel] = await importLines(f, [['Fuel', '115', 'debit']]);
    const { accounts } = await f.request<{ accounts: Array<{ id: string; accountNumber: string }> }>('/api/accounts', 'GET');
    const holding = accounts.find((row) => row.accountNumber === 'SUSPENSE')!;
    await f.request(`/api/bank-transactions/${fuel.id}/accept`, 'POST', { splits: [{ accountId: holding.id, amount: '115' }] }, 400);
  }));

  it('clear the original account when imported before the holding account existed', run(async (f) => {
    // Posted lines are immutable, so relabel each line's contra account as the
    // one earlier releases used: money out to 5000, money in to 4900.
    const relabel = (number: string, accountClass: string, normalBalance: string) => f.sql.unsafe(
      "UPDATE accounts SET account_number = ?, type = ?, account_class = ?, normal_balance = ? WHERE account_number = 'SUSPENSE'", [number, accountClass, accountClass, normalBalance]);
    const [fuel] = await importLines(f, [['Old fuel', '115', 'debit']]);
    await relabel('5000', 'expense', 'debit');
    const [receipt] = await importLines(f, [['Old receipt', '40', 'credit']]);
    await relabel('4900', 'revenue', 'credit');
    expect(await books(f)).toMatchObject({ revenue: '40.00', expenses: '115.00', holding: '0.00' });
    await f.request(`/api/bank-transactions/${fuel.id}/accept`, 'POST', { splits: [{ accountId: f.cost.id, amount: '115' }] }, 201);
    await f.request(`/api/bank-transactions/${receipt.id}/personal`, 'POST', {}, 201);
    expect(await books(f)).toMatchObject({ revenue: '0.00', expenses: '115.00', cost: '115.00', holding: '0.00' });
  }));

  it('block statement completion until every line in the period is reconciled', run(async (f) => {
    const [fuel, stationery] = await importLines(f, [['Fuel', '115', 'debit'], ['Stationery', '20', 'debit'], ['November rent', '50', 'debit', '2026-11-02']]);
    const session = await statement(f, '-135');
    const before = await summary(f, session.id);
    expect(before).toMatchObject({ finalDifference: '0.00', isReconciled: false });
    expect(before.warnings).toEqual(['2 bank lines in this statement still need to be matched or coded.']);
    expect(await f.request(`/api/reconciliation-sessions/${session.id}/complete`, 'POST', {}, 400)).toMatchObject({ error: { code: 'BANK_LINES_UNRECONCILED' } });
    await f.request(`/api/bank-transactions/${fuel.id}/accept`, 'POST', { splits: [{ accountId: f.cost.id, amount: '115' }] }, 201);
    expect((await summary(f, session.id)).warnings).toEqual(['1 bank line in this statement still needs to be matched or coded.']);
    await f.request(`/api/bank-transactions/${stationery.id}/accept`, 'POST', { splits: [{ accountId: f.cost.id, amount: '20' }] }, 201);
    expect(await summary(f, session.id)).toMatchObject({ isReconciled: true, warnings: [] });
    expect(await f.request(`/api/reconciliation-sessions/${session.id}/complete`, 'POST', {})).toMatchObject({ status: 'completed' });
  }));

  it('warn without trapping a statement whose line was split in transaction details', run(async (f) => {
    const [fuel] = await importLines(f, [['Fuel', '115', 'debit']]);
    // Only earlier releases could store a split without posting it.
    await f.sql.unsafe("INSERT INTO bank_transaction_splits (id,organisation_id,transaction_id,category,amount) SELECT ?,organisation_id,id,'Fuel','115' FROM bank_transactions WHERE id=?", [crypto.randomUUID(), fuel.id]);
    const session = await statement(f, '-115');
    const result = await summary(f, session.id);
    expect(result.isReconciled).toBe(true);
    expect(result.warnings?.[0]).toMatch(/1 bank line was split or linked in transaction details/);
    await f.request(`/api/reconciliation-sessions/${session.id}/complete`, 'POST', {});
  }));
});
