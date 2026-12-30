import { describe, expect, it } from 'vitest';
import type { BankAccountDto, BankTransactionDto, ImportBankTransactionsResponse } from '@ledgercraft/contracts';
import { withTestDb } from '../../test/harness';
import { gstCompany } from '../tax/gst-workflow.test-helper';

type Row = { transactionDate: string; description: string; amount: string; type: 'debit' | 'credit' };
const coffee: Row = { transactionDate: '2026-10-12', description: 'PARKING', amount: '46.00', type: 'debit' };
const rent: Row = { transactionDate: '2026-10-13', description: 'RENT', amount: '500.00', type: 'debit' };

const run = (test: (books: { load: (rows: Row[], skipDuplicates?: boolean) => Promise<number[]>; state: () => Promise<{ rows: number; balance: string }> }) => Promise<void>) => async () => withTestDb(async () => {
  const { owner, sql } = await gstCompany();
  try {
    const bank = await owner.request<{ id: string }>('/api/bank-accounts', 'POST', { accountName: 'Cheque', accountNumber: crypto.randomUUID(), bankName: 'Test Bank', accountType: 'checking', currency: 'NZD' }, 201);
    await test({
      load: async (transactions, skipDuplicates) => {
        const result = await owner.request<ImportBankTransactionsResponse>('/api/bank-transactions/import', 'POST', { bankAccountId: bank.id, transactions, ...(skipDuplicates === undefined ? {} : { skipDuplicates }) }, 201);
        expect(result.transactions).toHaveLength(result.importedCount);
        return [result.importedCount, result.duplicatesSkipped];
      },
      state: async () => ({
        rows: (await owner.request<{ transactions: BankTransactionDto[] }>(`/api/bank-transactions?bankAccountId=${bank.id}`)).transactions.length,
        balance: (await owner.request<{ bankAccounts: BankAccountDto[] }>('/api/bank-accounts')).bankAccounts.find((account) => account.id === bank.id)!.currentBalance,
      }),
    });
  } finally { await sql.end({ timeout: 5 }); }
});

describe('duplicate rows in a bank import', () => {
  it('imports identical rows in one file, and nothing when the file is imported again', run(async ({ load, state }) => {
    expect(await load([coffee, coffee])).toEqual([2, 0]);
    expect(await state()).toEqual({ rows: 2, balance: '-92.00' });
    expect(await load([coffee, coffee])).toEqual([0, 2]);
    expect(await state()).toEqual({ rows: 2, balance: '-92.00' });
  }));

  it('adds only the rows an overlapping file has beyond those already stored', run(async ({ load, state }) => {
    expect(await load([coffee])).toEqual([1, 0]);
    expect(await load([coffee, rent, coffee])).toEqual([2, 1]);
    expect(await load([rent, coffee])).toEqual([0, 2]);
    expect(await state()).toEqual({ rows: 3, balance: '-592.00' });
  }));

  it('treats a different amount format as the same row, and a different direction as a new one', run(async ({ load }) => {
    await load([coffee]);
    expect(await load([{ ...coffee, amount: '46' }, { ...coffee, type: 'credit' }])).toEqual([1, 1]);
  }));

  it('still imports everything when duplicate checking is off', run(async ({ load }) => {
    await load([coffee]);
    expect(await load([coffee, coffee], false)).toEqual([2, 0]);
  }));
});
