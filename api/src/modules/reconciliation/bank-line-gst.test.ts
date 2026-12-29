import { describe, expect, it } from 'vitest';
import type { AccountDto, BankTransactionDto, ExpenseListResponse, FinancialReportResponse, GstPreparationResponse } from '@ledgercraft/contracts';
import { withTestDb } from '../../test/harness';
import { gstCompany, PERIOD } from '../tax/gst-workflow.test-helper';

type Company = Awaited<ReturnType<typeof gstCompany>> & { bank: { id: string }; motor: { id: string } };

const run = (test: (c: Company) => Promise<void>, options?: { registeredFrom?: string }) => async () => withTestDb(async () => {
  const company = await gstCompany(options);
  try {
    const bank = await company.owner.request<{ id: string }>('/api/bank-accounts', 'POST', { accountName: 'Cheque', accountNumber: crypto.randomUUID(), bankName: 'Test Bank', accountType: 'checking', currency: 'NZD' }, 201);
    const motor = await company.owner.request<{ id: string }>('/api/accounts', 'POST', { name: 'Motor vehicle expenses', accountNumber: '5400', type: 'expense', accountClass: 'expense' }, 201);
    await test({ ...company, bank, motor });
  } finally { await company.sql.end({ timeout: 5 }); }
});
async function line(c: Company, amount: string, type: 'debit' | 'credit' = 'debit', description = 'BP Fuel', transactionDate = '2026-10-12') {
  return (await c.owner.request<{ transactions: BankTransactionDto[] }>('/api/bank-transactions/import', 'POST', { bankAccountId: c.bank.id, transactions: [{ description, amount, type, transactionDate }] }, 201)).transactions[0];
}
const code = (c: Company, id: string, splits: object[], expected = 201) => c.owner.request<{ error?: { code: string } }>(`/api/bank-transactions/${id}/accept`, 'POST', { splits }, expected);
const undo = (c: Company, id: string) => c.owner.request(`/api/bank-transactions/${id}/undo`, 'POST', { reason: 'Wrong GST treatment', reversalDate: '2026-10-20' });

async function books(c: Company, basis = 'accrual') {
  const report = await c.owner.request<FinancialReportResponse>(`/api/reports/financial?from=${PERIOD.from}&to=${PERIOD.to}&basis=${basis}`);
  expect(report.trialBalance.balanced && report.balanceSheet.balanced).toBe(true);
  const row = (number: string) => report.trialBalance.rows.find((entry) => entry.accountNumber === number)?.balance ?? '0.00';
  return { motor: row('5400'), general: row('5000'), gstPaid: row('2150'), holding: row('SUSPENSE'), expenses: report.profitLoss.expenses, cash: report.cashFlow.closingCash, out: report.cashFlow.outflows };
}
const gstReturn = async (c: Company) => {
  const figures = await c.owner.request<GstPreparationResponse>(`/api/tax/gst-preparation?from=${PERIOD.from}&to=${PERIOD.to}`);
  return { purchases: figures.claimablePurchases, gst: figures.gstOnPurchases, review: figures.warnings.filter((warning) => /unsupported|missing|differs|classification/i.test(warning)) };
};
const coded = { motor: '100.00', general: '0.00', gstPaid: '15.00', holding: '0.00', expenses: '100.00', cash: '-115.00', out: '115.00' };

describe('coding a bank line with GST', () => {
  it.each(['invoice', 'payments'] as const)('claims the GST inside the amount on the %s basis, and undo reverses it', (basis) => run(async (c) => {
    if (basis === 'payments') await c.owner.request('/api/tax/gst-settings', 'PUT', { gstRegistrationStatus: 'registered', taxId: '49091850', gstRegisteredFrom: '2026-07-01', gstAccountingBasis: 'payments', gstFilingFrequency: 'two_monthly', gstPeriodAnchor: 10 });
    const fuel = await line(c, '115');
    await code(c, fuel.id, [{ accountId: c.motor.id, amount: '115', gst: 'included' }]);
    expect(await books(c)).toEqual(coded);
    expect(await books(c, 'cash')).toEqual(coded);
    expect(await gstReturn(c)).toEqual({ purchases: '115.00', gst: '15.00', review: [] });

    await undo(c, fuel.id);
    expect(await books(c)).toMatchObject({ motor: '0.00', gstPaid: '0.00', holding: '115.00', expenses: '0.00', cash: '-115.00' });
    expect(await gstReturn(c)).toEqual({ purchases: '0.00', gst: '0.00', review: [] });
    await code(c, fuel.id, [{ accountId: c.motor.id, amount: '115', gst: 'included' }]);
    expect(await books(c)).toMatchObject({ motor: '100.00', gstPaid: '15.00', holding: '0.00' });
  })());

  it('keeps GST only on the splits that include it, and rounds inside the amount', run(async (c) => {
    const shop = await line(c, '100');
    await code(c, shop.id, [{ accountId: c.motor.id, amount: '19.99', gst: 'included' }, { accountId: c.motor.id, amount: '80.01', gst: 'none' }]);
    expect(await books(c)).toMatchObject({ motor: '97.39', gstPaid: '2.61', holding: '0.00', cash: '-100.00' });
    expect(await gstReturn(c)).toEqual({ purchases: '19.99', gst: '2.61', review: [] });
  }));

  it('treats a split without a GST choice as before, for older app versions', run(async (c) => {
    const fuel = await line(c, '115');
    await code(c, fuel.id, [{ accountId: c.motor.id, amount: '115' }]);
    expect(await books(c)).toMatchObject({ motor: '115.00', gstPaid: '0.00', holding: '0.00' });
    expect((await c.owner.request<ExpenseListResponse>('/api/expenses')).expenses).toEqual([]);
  }));

  it('refuses GST on money in, on accounts that are not purchases, and before registration', run(async (c) => {
    const { accounts } = await c.owner.request<{ accounts: AccountDto[] }>('/api/accounts');
    const sale = await line(c, '230', 'credit', 'Cash sale');
    expect((await code(c, sale.id, [{ accountId: c.motor.id, amount: '230', gst: 'included' }], 422)).error?.code).toBe('GST_SALE_RECORD_REQUIRED');
    const fuel = await line(c, '115');
    const bank = accounts.find((account) => account.accountNumber?.startsWith('BANK-')) ?? (await c.owner.request<{ accounts: AccountDto[] }>('/api/accounts')).accounts.find((account) => account.accountNumber?.startsWith('BANK-'))!;
    expect((await code(c, fuel.id, [{ accountId: bank.id, amount: '115', gst: 'included' }], 422)).error?.code).toBe('GST_ACCOUNT_UNSUPPORTED');
    const early = await line(c, '115', 'debit', 'Before GST', '2026-06-20');
    expect((await code(c, early.id, [{ accountId: c.motor.id, amount: '115', gst: 'included' }], 422)).error?.code).toBe('GST_NOT_REGISTERED');
    expect((await c.owner.request<ExpenseListResponse>('/api/expenses')).expenses).toEqual([]);
  }));

  it('does not offer the recorded expense to another line or let it be deleted on its own', run(async (c) => {
    const fuel = await line(c, '115');
    await code(c, fuel.id, [{ accountId: c.motor.id, amount: '115', gst: 'included' }]);
    const [expense] = (await c.owner.request<ExpenseListResponse>('/api/expenses')).expenses;
    expect(expense).toMatchObject({ status: 'approved', amount: '115.00', taxAmount: '15.00' });
    const second = await line(c, '115', 'debit', 'BP Fuel again', '2026-10-13');
    const { suggestions } = await c.owner.request<{ suggestions: Array<{ id: string }> }>(`/api/bank-transactions/${second.id}/suggestions`);
    expect(suggestions.map((row) => row.id)).not.toContain(expense.id);
    const session = await c.owner.request<{ id: string }>('/api/reconciliation-sessions', 'POST', { bankAccountId: c.bank.id, statementStartDate: '2026-10-01', statementEndDate: '2026-10-31', statementOpeningBalance: '0', statementClosingBalance: '-230' }, 201);
    await c.owner.request(`/api/reconciliation-sessions/${session.id}/matches`, 'POST', { bankTransactionId: second.id, bookItemType: 'expense', bookItemId: expense.id, status: 'confirmed' }, 409);
    await c.owner.request(`/api/expenses/${expense.id}`, 'DELETE', undefined, 409);
    await undo(c, fuel.id);
    expect((await c.owner.request<ExpenseListResponse>('/api/expenses')).expenses[0].status).toBe('rejected');
  }));
});
