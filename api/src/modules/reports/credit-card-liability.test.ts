import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { AccountDto, BankTransactionDto, FinancialReportResponse } from '@ledgercraft/contracts';
import { accounts, journalEntryLines } from '../../db/schema/accounts';
import { withTestDb } from '../../test/harness';
import { settlementFixture } from '../currency/settlement.test-helper';

type Fixture = Awaited<ReturnType<typeof settlementFixture>> & { card: { id: string }; code: string };

const run = (test: (f: Fixture) => Promise<void>) => async () => withTestDb(async () => {
  const base = await settlementFixture();
  try {
    const card = await base.request<{ id: string }>('/api/bank-accounts', 'POST', { accountName: 'Visa', accountNumber: crypto.randomUUID(), bankName: 'Test Bank', accountType: 'credit_card' }, 201);
    await test({ ...base, card, code: `BANK-${card.id.slice(0, 8).toUpperCase()}` });
  } finally { await base.sql.end({ timeout: 5 }); }
});
async function line(f: Fixture, account: { id?: unknown }, type: 'debit' | 'credit', amount: string, transactionDate = '2026-10-12') {
  return (await f.request<{ transactions: BankTransactionDto[] }>('/api/bank-transactions/import', 'POST',
    { bankAccountId: account.id, skipDuplicates: false, transactions: [{ description: 'Card activity', amount, type, transactionDate }] }, 201)).transactions[0];
}
async function report(f: Fixture, extra = '') {
  const value = await f.request<FinancialReportResponse>(`/api/reports/financial?from=2026-10-01&to=2026-10-31${extra}`, 'GET');
  expect(value.trialBalance.balanced && value.balanceSheet.balanced).toBe(true);
  return value;
}
const cardRow = (f: Fixture, value: FinancialReportResponse) => value.balanceSheet.rows.find((row) => row.accountNumber === f.code);
const chart = async (f: Fixture) => (await f.request<{ accounts: AccountDto[] }>('/api/accounts', 'GET')).accounts.find((row) => row.accountNumber === f.code)!;
const expense = (f: Fixture, accountId: string) => f.request<{ id: string }>('/api/expenses', 'POST', { description: 'Office supplies', amount: '920', expenseDate: '2026-10-12', accountId, status: 'approved', gstTreatment: 'exempt', taxAmount: '0' }, 201);
/** What the app stored for every card before this rule existed. */
const storeAsOldAsset = (f: Fixture) => f.db.update(accounts).set({ type: 'bank', accountClass: 'asset', normalBalance: 'debit' }).where(eq(accounts.accountNumber, f.code));

describe('credit cards are money owed', () => {
  it.each([['new', false], ['existing', true]] as const)('lists a %s card under liabilities and leaves it out of cash', (_name, old) => run(async (f) => {
    await line(f, f.bank, 'credit', '1000');
    await line(f, f.card, 'debit', '920');
    if (old) await storeAsOldAsset(f);
    const [before] = await f.db.select().from(accounts).where(eq(accounts.accountNumber, f.code));
    const postings = await f.db.select().from(journalEntryLines);

    const result = await report(f);
    expect(cardRow(f, result)).toMatchObject({ accountClass: 'liability', balance: '920.00' });
    expect(result.balanceSheet).toMatchObject({ liabilities: '920.00' });
    expect(result.trialBalance.rows.find((row) => row.accountNumber === f.code)).toMatchObject({ closingDebit: '0.00', closingCredit: '920.00' });
    expect(result.cashFlow).toMatchObject({ inflows: '1000.00', outflows: '0.00', closingCash: '1000.00' });
    expect(await chart(f)).toMatchObject({ type: 'credit_card', accountClass: 'liability' });

    // Reading reports never rewrites what is stored.
    expect((await f.db.select().from(accounts).where(eq(accounts.accountNumber, f.code)))[0]).toEqual(before);
    expect(await f.db.select().from(journalEntryLines)).toEqual(postings);
  })());

  it('takes a card repayment out of cash and off the debt', run(async (f) => {
    await line(f, f.card, 'debit', '920');
    const repayment = await line(f, f.bank, 'debit', '400', '2026-10-20');
    await f.request(`/api/bank-transactions/${repayment.id}/transfer`, 'POST', { otherAccountId: f.card.id }, 201);
    const result = await report(f);
    expect(cardRow(f, result)).toMatchObject({ balance: '520.00' });
    expect(result.cashFlow).toMatchObject({ outflows: '400.00', closingCash: '-400.00' });
  }));

  it('shows an overpaid card as a negative liability', run(async (f) => {
    await line(f, f.card, 'credit', '50');
    expect(cardRow(f, await report(f))).toMatchObject({ accountClass: 'liability', balance: '-50.00' });
  }));

  it('counts a cost paid by card on the cash basis on the day it was bought', run(async (f) => {
    await line(f, f.card, 'debit', '1');
    await expense(f, (await chart(f)).id);
    for (const basis of ['accrual', 'cash']) {
      const result = await report(f, `&basis=${basis}`);
      expect(result.profitLoss.expenses, basis).toBe('920.00');
      expect(cardRow(f, result), basis).toMatchObject({ balance: '921.00' });
      expect(result.cashFlow.closingCash, basis).toBe('0.00');
    }
  }));

  it('follows the bank account when its type is corrected', run(async (f) => {
    await line(f, f.card, 'credit', '300');
    await f.request(`/api/bank-accounts/${f.card.id}`, 'PATCH', { accountType: 'savings' });
    const result = await report(f);
    expect(cardRow(f, result)).toMatchObject({ accountClass: 'asset', balance: '300.00' });
    expect(result.cashFlow.closingCash).toBe('300.00');
    expect(await chart(f)).toMatchObject({ type: 'bank', accountClass: 'asset' });
  }));

  it.each([['new', false], ['existing', true]] as const)('prepares a %s card for opening balances and keeps its class when renamed', (_name, old) => run(async (f) => {
    const prepare = () => f.request<AccountDto>('/api/accounts/bank-ledger', 'POST', { bankAccountId: f.card.id });
    await prepare();
    if (old) await storeAsOldAsset(f);
    const prepared = await prepare();
    expect(prepared).toMatchObject({ type: 'credit_card', accountClass: 'liability' });
    expect(await f.request(`/api/accounts/${prepared.id}`, 'PATCH', { name: 'Business Visa', type: prepared.type, accountClass: prepared.accountClass }))
      .toMatchObject({ name: 'Business Visa', type: 'credit_card', accountClass: 'liability' });
  })());

  it('treats a loan account with no class as a liability', run(async (f) => {
    const loan = await f.request<{ id: string }>('/api/accounts', 'POST', { name: 'Van loan', type: 'loan', accountNumber: 'LOAN' }, 201);
    await expense(f, loan.id);
    expect((await report(f)).balanceSheet.rows.find((row) => row.accountNumber === 'LOAN')).toMatchObject({ accountClass: 'liability', balance: '920.00' });
  }));
});
