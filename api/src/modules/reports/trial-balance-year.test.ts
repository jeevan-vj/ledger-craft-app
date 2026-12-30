import { describe, expect, it } from 'vitest';
import { RETAINED_EARNINGS_ROW_ID, type FinancialReportResponse, type GeneralLedgerResponse } from '@ledgercraft/contracts';
import { withTestDb } from '../../test/harness';
import { settlementFixture } from '../currency/settlement.test-helper';
import { decimal, roundMoney } from '../invoices/money';

type Fixture = Awaited<ReturnType<typeof settlementFixture>> & { ids: Record<string, string> };

const run = (test: (f: Fixture) => Promise<void>) => async () => withTestDb(async () => {
  const base = await settlementFixture();
  try {
    const ids: Record<string, string> = {};
    for (const [accountNumber, name, type, accountClass] of [['T-BANK', 'Till', 'cash', 'asset'], ['T-SALES', 'Shop sales', 'custom', 'revenue'], ['T-RENT', 'Rent', 'custom', 'expense']]) {
      ids[accountNumber] = (await base.request<{ id: string }>('/api/accounts', 'POST', { name, type, accountNumber, accountClass }, 201)).id;
    }
    await test({ ...base, ids });
  } finally { await base.sql.end({ timeout: 5 }); }
});

async function post(f: Fixture, entryDate: string, debit: string, credit: string, amount: string) {
  const entry = await f.request<{ id: string }>('/api/journal-entries', 'POST', { description: 'Year test', entryDate, debitAccountId: f.ids[debit], creditAccountId: f.ids[credit], amount }, 201);
  await f.request(`/api/journal-entries/${entry.id}`, 'PATCH', { status: 'posted' });
}

async function trial(f: Fixture, from: string, to: string, extra = '') {
  const report = await f.request<FinancialReportResponse>(`/api/reports/financial?from=${from}&to=${to}${extra}`, 'GET');
  const total = (key: 'openingDebit' | 'openingCredit' | 'closingDebit' | 'closingCredit') => roundMoney(report.trialBalance.rows.reduce((sum, row) => sum.add(row[key]), decimal(0)));
  if (!extra.includes('accountIds')) {
    expect(total('openingDebit')).toBe(total('openingCredit'));
    expect(total('closingDebit')).toBe(total('closingCredit'));
  }
  const row = (number: string) => report.trialBalance.rows.find((entry) => entry.accountNumber === number);
  return { report, row, retained: report.trialBalance.rows.find((entry) => entry.accountId === RETAINED_EARNINGS_ROW_ID), notes: report.trialBalance.notes?.join(' ') ?? '' };
}

/** 5,000 of sales and 1,200 of rent in the year to 31 March 2026, then 300 of sales in April. */
async function twoYears(f: Fixture) {
  await post(f, '2026-03-10', 'T-BANK', 'T-SALES', '5000');
  await post(f, '2026-03-31', 'T-RENT', 'T-BANK', '1200');
  await post(f, '2026-04-01', 'T-BANK', 'T-SALES', '300');
}

describe('trial balance across financial years', () => {
  it('opens a new year with income and costs at zero and earlier profit in retained earnings', run(async (f) => {
    await twoYears(f);
    const april = await trial(f, '2026-04-01', '2026-04-30');
    expect(april.row('T-SALES')).toMatchObject({ openingCredit: '0.00', openingDebit: '0.00', credit: '300.00', closingCredit: '300.00', balance: '300.00' });
    expect(april.row('T-RENT')).toBeUndefined();
    expect(april.retained).toMatchObject({ accountClass: 'equity', openingCredit: '3800.00', debit: '0.00', credit: '0.00', closingCredit: '3800.00' });
    expect(april.row('T-BANK')).toMatchObject({ openingDebit: '3800.00', closingDebit: '4100.00' });
    expect(april.notes).toContain('start from zero on 2026-04-01');
    // Nothing is posted, so the other reports are the same as before.
    expect(april.report.balanceSheet).toMatchObject({ balanced: true, accumulatedEarnings: '4100.00', equity: '4100.00' });
    expect(april.report.balanceSheet.rows.some((row) => row.accountId === RETAINED_EARNINGS_ROW_ID)).toBe(false);
    expect(april.report.profitLoss).toMatchObject({ revenue: '300.00', netIncome: '300.00' });
  }));

  it('keeps income and costs brought forward from earlier in the same year', run(async (f) => {
    await twoYears(f);
    const may = await trial(f, '2026-05-01', '2026-05-31');
    expect(may.row('T-SALES')).toMatchObject({ openingCredit: '300.00', closingCredit: '300.00' });
    expect(may.retained).toMatchObject({ openingCredit: '3800.00' });
    const lastDay = await trial(f, '2026-03-31', '2026-03-31');
    expect(lastDay.row('T-SALES')).toMatchObject({ openingCredit: '5000.00' });
    expect(lastDay.row('T-RENT')).toMatchObject({ debit: '1200.00', closingDebit: '1200.00' });
    expect(lastDay.retained).toBeUndefined();
    expect(lastDay.report.trialBalance.notes).toBeUndefined();
  }));

  it('counts everything since the first year when the dates cross a year end, and says so', run(async (f) => {
    await twoYears(f);
    const crossing = await trial(f, '2026-03-01', '2026-04-30');
    expect(crossing.row('T-SALES')).toMatchObject({ openingCredit: '0.00', credit: '5300.00', closingCredit: '5300.00' });
    expect(crossing.retained).toBeUndefined();
    expect(crossing.notes).toContain('cross a year end');
    expect(crossing.notes).toContain('from 2025-04-01');
  }));

  it('shows an earlier loss as a debit and follows the company financial year', run(async (f) => {
    await post(f, '2026-06-30', 'T-RENT', 'T-BANK', '900');
    await f.request('/api/currency-settings', 'PATCH', { financialYearStartMonth: 7, financialYearStartDay: 1 });
    expect((await trial(f, '2026-06-01', '2026-06-30')).row('T-RENT')).toMatchObject({ closingDebit: '900.00' });
    const july = await trial(f, '2026-07-01', '2026-07-31');
    expect(july.row('T-RENT')).toBeUndefined();
    expect(july.retained).toMatchObject({ openingDebit: '900.00', openingCredit: '0.00', closingDebit: '900.00', balance: '-900.00' });
  }));

  it('does not count profit twice when an accountant has posted a closing journal', run(async (f) => {
    f.ids['T-RE'] = (await f.request<{ id: string }>('/api/accounts', 'POST', { name: 'Retained earnings', type: 'custom', accountNumber: 'T-RE', accountClass: 'equity' }, 201)).id;
    await post(f, '2026-03-10', 'T-BANK', 'T-SALES', '5000');
    await post(f, '2026-03-31', 'T-SALES', 'T-RE', '5000');
    const april = await trial(f, '2026-04-01', '2026-04-30');
    expect(april.row('T-RE')).toMatchObject({ openingCredit: '5000.00' });
    expect(april.retained).toBeUndefined();
  }));

  it('works on the cash basis, and leaves the worked-out row out of account filters', run(async (f) => {
    await twoYears(f);
    const cash = await trial(f, '2026-04-01', '2026-04-30', '&basis=cash');
    expect(cash.retained).toMatchObject({ openingCredit: '3800.00' });
    const filtered = await trial(f, '2026-04-01', '2026-04-30', `&accountIds=${f.ids['T-SALES']}`);
    expect(filtered.report.trialBalance.rows).toHaveLength(1);
    expect(filtered.row('T-SALES')).toMatchObject({ openingCredit: '0.00', closingCredit: '300.00' });
    // Phones already in use open journal lines for any row they are given.
    const lines = await f.request<GeneralLedgerResponse>(`/api/reports/general-ledger?from=0001-01-01&to=2026-04-30&accountIds=${RETAINED_EARNINGS_ROW_ID}`, 'GET');
    expect(lines.lines).toEqual([]);
  }));
});
