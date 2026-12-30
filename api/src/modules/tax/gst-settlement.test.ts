import { describe, expect, it } from 'vitest';
import type { BankTransactionDto, FinancialReportResponse, GstPreparationResponse, GstReturnRecalculationResponse } from '@ledgercraft/contracts';
import { withTestDb } from '../../test/harness';
import { gstCompany, PERIOD } from './gst-workflow.test-helper';

type Company = Awaited<ReturnType<typeof gstCompany>> & { bank: { id: string } };
const NEXT = { from: '2026-11-01', to: '2026-12-31' };
/** Filing posts on the day it is recorded, so "everything so far" has to include today. */
const ALL = { from: '2026-07-01', to: '2040-12-31' };

const run = (test: (c: Company) => Promise<void>) => async () => withTestDb(async () => {
  const company = await gstCompany();
  try {
    const bank = await company.owner.request<{ id: string }>('/api/bank-accounts', 'POST', { accountName: 'Cheque', accountNumber: crypto.randomUUID(), bankName: 'Test Bank', accountType: 'checking', currency: 'NZD' }, 201);
    await company.owner.request('/api/expenses', 'POST', { description: 'Stationery', amount: '115', taxAmount: '15', expenseDate: '2026-10-05', status: 'approved', gstTreatment: 'standard', gstClaimablePercentage: 100, privateUsePercentage: 0 }, 201);
    await company.invoice('2026-10-12');
    await test({ ...company, bank });
  } finally { await company.sql.end({ timeout: 5 }); }
});
async function line(c: Company, amount: string, type: 'debit' | 'credit' = 'debit') {
  return (await c.owner.request<{ transactions: BankTransactionDto[] }>('/api/bank-transactions/import', 'POST', { bankAccountId: c.bank.id, transactions: [{ description: 'INLAND REVENUE GST', amount, type, transactionDate: '2026-11-27' }] }, 201)).transactions[0];
}
const file = async (c: Company) => {
  const draft = await c.draft();
  await c.owner.request(`/api/tax-returns/${draft.id}/file`, 'POST', { irdReference: 'IRD-1', acknowledgeRounding: true });
  return draft.id;
};
const settle = (c: Company, id: string, expected = 201) => c.owner.request(`/api/bank-transactions/${id}/gst-settlement`, 'POST', {}, expected);

async function books(c: Company, period = ALL, basis = 'accrual') {
  const report = await c.owner.request<FinancialReportResponse>(`/api/reports/financial?from=${period.from}&to=${period.to}&basis=${basis}`);
  expect(report.trialBalance.balanced && report.balanceSheet.balanced).toBe(true);
  const row = (number: string) => report.trialBalance.rows.find((entry) => entry.accountNumber === number)?.balance ?? '0.00';
  return { ledger: { output: row('2200'), input: row('2150'), ird: row('GST-IRD'), holding: row('SUSPENSE') }, tax: [report.taxSummary.outputGst, report.taxSummary.inputGst, report.taxSummary.netGst], net: report.profitLoss.netIncome, out: report.cashFlow.outflows };
}
const prepared = async (c: Company, period: { from: string; to: string }) => {
  const figures = await c.owner.request<GstPreparationResponse>(`/api/tax/gst-preparation?from=${period.from}&to=${period.to}`);
  return { net: figures.netGstPosition, sales: figures.gstOnSales, mapping: figures.calculation?.mappingStatus, boxes: figures.calculation?.myIrBoxes, warnings: figures.warnings };
};

describe('settling GST with Inland Revenue', () => {
  it('moves the filed amount to the IRD account without changing any GST figure', run(async (c) => {
    const next = await prepared(c, NEXT);
    const id = await file(c);
    const after = await books(c);
    expect(after.ledger).toEqual({ output: '0.00', input: '0.00', ird: '135.00', holding: '0.00' });
    expect(after.tax).toEqual(['150.00', '15.00', '135.00']);
    expect((await books(c, PERIOD)).tax).toEqual(['150.00', '15.00', '135.00']);
    expect((await books(c, NEXT)).tax).toEqual(['0.00', '0.00', '0.00']);
    expect(await prepared(c, NEXT)).toEqual(next);
    const check = await c.owner.request<GstReturnRecalculationResponse>(`/api/tax-returns/${id}/recalculation`);
    expect(check.difference.netGst).toBe('0.00');
    expect(check.current.calculation?.fingerprint).toBe(check.recorded.returnData?.gstCalculation?.fingerprint);
  }));

  it('settles an IRD payment from the bank, and undo brings the debt back', run(async (c) => {
    const next = await prepared(c, NEXT);
    await file(c);
    const before = await books(c);
    const payment = await line(c, '135');
    await settle(c, payment.id);
    const paid = await books(c);
    expect(paid).toEqual({ ...before, ledger: { output: '0.00', input: '0.00', ird: '0.00', holding: '0.00' }, out: '250.00' });
    expect((await books(c, NEXT)).tax).toEqual(['0.00', '0.00', '0.00']);
    expect((await books(c, ALL, 'cash')).out).toBe('250.00');
    expect(await prepared(c, NEXT)).toEqual(next);
    await settle(c, payment.id, 409);

    await c.owner.request(`/api/bank-transactions/${payment.id}/undo`, 'POST', { reason: 'Wrong line', reversalDate: '2026-11-28' });
    expect((await books(c)).ledger).toMatchObject({ ird: '135.00', holding: '135.00' });
  }));

  it('takes a refund, and a payment made before the return is recorded as filed', run(async (c) => {
    await settle(c, (await line(c, '20', 'credit')).id);
    expect((await books(c)).ledger).toMatchObject({ ird: '20.00', output: '150.00', input: '15.00' });
    await settle(c, (await line(c, '155')).id);
    await file(c);
    expect((await books(c)).ledger).toEqual({ output: '0.00', input: '0.00', ird: '0.00', holding: '0.00' });
  }));

  it('puts the GST back when a filed return is reopened, and moves it once when filed again', run(async (c) => {
    const id = await file(c);
    await c.owner.request(`/api/tax-returns/${id}/reopen`, 'POST', { reason: 'Missed an invoice' });
    expect((await books(c)).ledger).toMatchObject({ output: '150.00', input: '15.00', ird: '0.00' });
    expect((await books(c)).tax).toEqual(['150.00', '15.00', '135.00']);
    await file(c);
    expect((await books(c)).ledger).toMatchObject({ output: '0.00', input: '0.00', ird: '135.00' });
  }));

  it('refuses to code a bank line straight to the GST accounts', run(async (c) => {
    const payment = await line(c, '135');
    const { accounts } = await c.owner.request<{ accounts: Array<{ id: string; accountNumber: string | null }> }>('/api/accounts');
    for (const number of ['2200', '2150']) {
      const accountId = accounts.find((account) => account.accountNumber === number)!.id;
      const refused = await c.owner.request<{ error: { code: string } }>(`/api/bank-transactions/${payment.id}/accept`, 'POST', { splits: [{ accountId, amount: '135' }] }, 422);
      expect(refused.error.code).toBe('GST_ACCOUNT_NOT_ALLOWED');
    }
    expect((await books(c, NEXT)).tax).toEqual(['0.00', '0.00', '0.00']);
  }));
});
