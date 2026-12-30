import { describe, expect, it } from 'vitest';
import type { BankTransactionDto, FinancialReportResponse, TransferBankLineResponse } from '@ledgercraft/contracts';
import { withTestDb } from '../../test/harness';
import { decimal, roundMoney } from '../invoices/money';
import { settlementFixture } from '../currency/settlement.test-helper';

type Fixture = Awaited<ReturnType<typeof settlementFixture>> & { card: { id: string } };
type Side = 'debit' | 'credit';

const run = (test: (f: Fixture) => Promise<void>) => async () => withTestDb(async () => {
  const base = await settlementFixture();
  try {
    const card = await base.request<{ id: string }>('/api/bank-accounts', 'POST', { accountName: 'Card', accountNumber: crypto.randomUUID(), bankName: 'Test Bank', accountType: 'credit_card' }, 201);
    await test({ ...base, card });
  } finally { await base.sql.end({ timeout: 5 }); }
});
async function line(f: Fixture, account: { id?: unknown }, type: Side, transactionDate = '2026-10-12', amount = '400', description = 'Card repayment') {
  return (await f.request<{ transactions: BankTransactionDto[] }>('/api/bank-transactions/import', 'POST',
    { bankAccountId: account.id, skipDuplicates: false, transactions: [{ description, amount, type, transactionDate }] }, 201)).transactions[0];
}
const transfer = (f: Fixture, id: string, other: { id?: unknown }) =>
  f.request<TransferBankLineResponse>(`/api/bank-transactions/${id}/transfer`, 'POST', { otherAccountId: other.id }, 201);
const undo = (f: Fixture, id: string, expected = 200) =>
  f.request(`/api/bank-transactions/${id}/undo`, 'POST', { reason: 'Not a transfer', reversalDate: '2026-10-31' }, expected);

/** Stored balances and ledger balances must always tell the same story. */
async function position(f: Fixture) {
  const report = await f.request<FinancialReportResponse>('/api/reports/financial?from=2026-10-01&to=2026-11-30', 'GET');
  expect(report.trialBalance.balanced && report.balanceSheet.balanced).toBe(true);
  expect(report.profitLoss).toMatchObject({ revenue: '0.00', expenses: '0.00' });
  const ledger = (number: string) => report.trialBalance.rows.find((row) => row.accountNumber === number)?.balance ?? '0.00';
  // The bank page shows money held as positive; a card ledger shows money owed as positive.
  const held = (number: string) => {
    const row = report.trialBalance.rows.find((entry) => entry.accountNumber === number);
    return row ? roundMoney(decimal(row.closingDebit).sub(row.closingCredit)) : '0.00';
  };
  const { bankAccounts } = await f.request<{ bankAccounts: Array<{ id: string; currentBalance: string }> }>('/api/bank-accounts', 'GET');
  const one = (id: string) => {
    const stored = bankAccounts.find((row) => row.id === id)!.currentBalance;
    expect(held(`BANK-${id.slice(0, 8).toUpperCase()}`)).toBe(stored);
    return stored;
  };
  return { cheque: one(String(f.bank.id)), card: one(f.card.id), holding: ledger('SUSPENSE') };
}
async function rows(f: Fixture, account: { id?: unknown }) {
  const list = await f.request<{ transactions: BankTransactionDto[] }>(`/api/bank-transactions?bankAccountId=${account.id}`, 'GET');
  return list.transactions.map((row) => ({ source: row.source, reconciled: row.isReconciled })).sort((a, b) => a.source.localeCompare(b.source));
}
const once = { cheque: '-400.00', card: '400.00', holding: '0.00' };

describe('recording a transfer from an imported bank line', () => {
  it.each(['debit', 'credit'] as const)('links the two imported lines when started from the %s side, and undo reopens both', (side) => run(async (f) => {
    const out = await line(f, f.bank, 'debit');
    const into = await line(f, f.card, 'credit', '2026-10-13');
    const result = side === 'debit' ? await transfer(f, out.id, f.card) : await transfer(f, into.id, f.bank);
    expect(result).toMatchObject({ outcome: 'linked', otherTransactionId: side === 'debit' ? into.id : out.id });
    expect(await position(f)).toEqual(once);
    expect(await rows(f, f.bank)).toEqual([{ source: 'import', reconciled: true }]);
    expect(await rows(f, f.card)).toEqual([{ source: 'import', reconciled: true }]);
    expect(await f.request(`/api/bank-transfers/${result.transferId}`, 'GET')).toMatchObject({ sourceTransaction: { id: out.id }, destinationTransaction: { id: into.id }, amount: '400.00' });

    // Undo from the line the user did not start from.
    await undo(f, side === 'debit' ? into.id : out.id);
    expect(await position(f)).toEqual(once);
    expect(await rows(f, f.bank)).toEqual([{ source: 'import', reconciled: false }]);
    expect(await rows(f, f.card)).toEqual([{ source: 'import', reconciled: false }]);
    expect((await transfer(f, out.id, f.card)).outcome).toBe('linked');
  })());

  it('records the other side now and lets its imported line take over later', run(async (f) => {
    const out = await line(f, f.bank, 'debit', '2026-10-31');
    expect((await transfer(f, out.id, f.card)).outcome).toBe('recorded');
    expect(await position(f)).toEqual(once);
    expect(await rows(f, f.card)).toEqual([{ source: 'transfer', reconciled: true }]);

    const into = await line(f, f.card, 'credit', '2026-11-02');
    expect((await transfer(f, into.id, f.bank)).outcome).toBe('replaced');
    expect(await position(f)).toEqual(once);
    expect(await rows(f, f.card)).toEqual([{ source: 'import', reconciled: true }]);

    // Undoing the later line puts the recorded side back.
    await undo(f, into.id);
    expect(await position(f)).toEqual({ cheque: '-400.00', card: '800.00', holding: '-400.00' });
    expect(await rows(f, f.card)).toEqual([{ source: 'import', reconciled: false }, { source: 'transfer', reconciled: true }]);

    // Undoing the first line cancels the whole transfer, whoever holds the other side.
    expect((await transfer(f, into.id, f.bank)).outcome).toBe('replaced');
    await undo(f, out.id);
    expect(await position(f)).toEqual(once);
    expect(await rows(f, f.bank)).toEqual([{ source: 'import', reconciled: false }]);
    expect(await rows(f, f.card)).toEqual([{ source: 'import', reconciled: false }]);
  }));

  it('repairs a transfer that was already recorded separately from both imported lines', run(async (f) => {
    const out = await line(f, f.bank, 'debit');
    const into = await line(f, f.card, 'credit');
    await f.request('/api/bank-transfers', 'POST', { sourceAccountId: f.bank.id, destinationAccountId: f.card.id, transactionDate: '2026-10-12', amount: '400' }, 201);
    expect(await position(f)).toEqual({ cheque: '-800.00', card: '800.00', holding: '0.00' });
    expect((await transfer(f, out.id, f.card)).outcome).toBe('replaced');
    expect((await transfer(f, into.id, f.bank)).outcome).toBe('replaced');
    expect(await position(f)).toEqual(once);
    expect(await rows(f, f.bank)).toEqual([{ source: 'import', reconciled: true }]);
    expect(await rows(f, f.card)).toEqual([{ source: 'import', reconciled: true }]);
  }));

  it('only links a line with the same amount, opposite direction and a nearby date', run(async (f) => {
    const out = await line(f, f.bank, 'debit');
    await line(f, f.card, 'credit', '2026-10-12', '399.99');
    await line(f, f.card, 'debit', '2026-10-12');
    await line(f, f.card, 'credit', '2026-10-25');
    expect((await transfer(f, out.id, f.card)).outcome).toBe('recorded');
  }));

  it('refuses unusable lines and accounts, and other organisations', run(async (f) => {
    const out = await line(f, f.bank, 'debit');
    const post = (id: string, otherAccountId: unknown, expected: number) => f.request(`/api/bank-transactions/${id}/transfer`, 'POST', { otherAccountId }, expected);
    await post(out.id, f.bank.id, 400);
    await post(out.id, crypto.randomUUID(), 400);
    await post(crypto.randomUUID(), f.card.id, 404);
    const headers = { Origin: 'http://localhost:8080', 'Content-Type': 'application/json' };
    const signup = await f.app.request('/api/auth/sign-up/email', { method: 'POST', headers, body: JSON.stringify({ name: 'Outsider', email: `${crypto.randomUUID()}@example.test`, password: 'Local-password123' }) });
    const Cookie = signup.headers.getSetCookie().map((x) => x.split(';')[0]).join('; ');
    const foreign = await f.app.request(`/api/bank-transactions/${out.id}/transfer`, { method: 'POST', headers: { ...headers, Cookie }, body: JSON.stringify({ otherAccountId: f.card.id }) });
    expect(foreign.status).toBe(404);
    await transfer(f, out.id, f.card);
    await post(out.id, f.card.id, 409);
    expect(await position(f)).toEqual(once);
  }));

  it('cannot be undone once the other account has a completed statement', run(async (f) => {
    const out = await line(f, f.bank, 'debit');
    await transfer(f, out.id, f.card);
    const session = await f.request('/api/reconciliation-sessions', 'POST', { bankAccountId: f.card.id, statementStartDate: '2026-10-01', statementEndDate: '2026-10-30', statementOpeningBalance: '0', statementClosingBalance: '400' }, 201);
    await f.request(`/api/reconciliation-sessions/${session.id}/complete`, 'POST', {});
    await undo(f, out.id, 409);
    expect(await position(f)).toEqual(once);
  }));
});
