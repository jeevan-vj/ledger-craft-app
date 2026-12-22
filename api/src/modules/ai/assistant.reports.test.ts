import { assistantPartSchema, type AssistantPart, type FinancialReportResponse } from '@ledgercraft/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { createApp } from '../../app';
import type { Database } from '../../db/client';
import { assertLocalDatabaseReachable, withTestDb } from '../../test/harness';
import { withOrganisationTx } from '../auth/bind-organisation';
import { financialReportInTx } from '../reports/reports.service';
import { fullMonthCloseFixture } from '../reports/full-month-close.test-helper';
import type { AssistantModel, AssistantModelTurn } from './assistant.config';
import { HELP_GUIDANCE_TEXT, HELP_REPLIES } from './assistant.guidance';
import { isExpenseRequest, runAssistantLoop } from './assistant.loop';
import { financialReportArgsSchema, formatNzd, resolveFinancialRange, textParts } from './assistant.reports';
import { ASSISTANT_TOOL_DEFINITIONS, executeAssistantTool, isAllowedTool } from './assistant.tools';

/** 31 Oct 2026, 11pm in Auckland: the whole of the fixture's October GST month is "this month". */
const OCT_31 = new Date('2026-10-31T10:00:00.000Z');
const origin = { Origin: 'http://localhost:8080', 'Content-Type': 'application/json' };

type Fixture = Awaited<ReturnType<typeof fullMonthCloseFixture>>;
type ToolOutput = Awaited<ReturnType<typeof executeAssistantTool>>;

function expectValidParts(parts: AssistantPart[]) {
  expect(parts.length).toBeGreaterThan(0);
  z.array(assistantPartSchema).min(1).max(30).parse(parts);
  for (const part of parts) if (part.type === 'text') expect(part.text.length).toBeLessThanOrEqual(500);
  expect(parts.some((part) => part.type === 'link' && part.href === '/reports')).toBe(true);
  expect(parts.at(-1)?.type).toBe('suggested_replies');
}

function textOf(result: ToolOutput): string {
  return result.parts.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n');
}

function modelOf(result: ToolOutput) {
  return result.modelContent as { report: string; from: string; to: string; period: string; basis: string; empty: boolean; error?: string; figures: Record<string, unknown> };
}

async function userIdOf(app: ReturnType<typeof createApp>, cookie: string): Promise<string> {
  const response = await app.request('/api/auth/get-session', { headers: { ...origin, Cookie: cookie } });
  expect(response.status).toBe(200);
  return ((await response.json()) as { user: { id: string } }).user.id;
}

async function signUp(app: ReturnType<typeof createApp>): Promise<string> {
  const response = await app.request('/api/auth/sign-up/email', {
    method: 'POST', headers: origin,
    body: JSON.stringify({ name: 'Second owner', email: `owner-${crypto.randomUUID()}@example.test`, password: 'password123' }),
  });
  expect(response.status).toBeLessThan(400);
  return userIdOf(app, response.headers.getSetCookie().map((value) => value.split(';')[0]).join('; '));
}

async function fixtureUserId(f: Fixture): Promise<string> {
  return (await f.request<{ user: { id: string } }>('/api/auth/get-session')).user.id;
}

function report(db: Database, userId: string, args: unknown, now = OCT_31): Promise<ToolOutput> {
  return withOrganisationTx(db, userId, (tx, ctx) => executeAssistantTool(tx, ctx.organisationId, { id: 'call_1', name: 'get_financial_report', arguments: args }, now));
}

function serverReport(db: Database, userId: string, from: string, to: string, basis: 'accrual' | 'cash' = 'accrual'): Promise<FinancialReportResponse> {
  return withOrganisationTx(db, userId, (tx, ctx) => financialReportInTx(tx, ctx.organisationId, { from, to, basis, baseCurrency: 'NZD' }));
}

async function withFixture(run: (f: Fixture, userId: string) => Promise<void>) {
  await withTestDb(async () => {
    const f = await fullMonthCloseFixture();
    try { await run(f, await fixtureUserId(f)); } finally { await f.sql.end(); }
  });
}

describe('get_financial_report tool definition', () => {
  it('is a registered read-only tool with the documented enums', () => {
    expect(isAllowedTool('get_financial_report')).toBe(true);
    const definition = ASSISTANT_TOOL_DEFINITIONS.find((tool) => tool.name === 'get_financial_report')!;
    const properties = definition.parameters.properties as Record<string, { enum?: readonly string[] }>;
    expect(properties.report.enum).toEqual(['profit_loss', 'gst_summary', 'balance_sheet', 'cash_flow', 'aged_receivables', 'aged_payables', 'trial_balance', 'overview']);
    expect(properties.period.enum).toEqual(['this_month', 'last_month', 'this_quarter', 'financial_year', 'current_gst_period', 'custom']);
    expect(properties.basis.enum).toEqual(['accrual', 'cash']);
    expect(definition.description).toMatch(/does not change records/);
  });
});

describe('financial report argument validation', () => {
  it('defaults report to overview and basis to accrual, and treats null or "" as omitted', () => {
    expect(financialReportArgsSchema.parse({})).toEqual({ report: 'overview', basis: 'accrual' });
    expect(financialReportArgsSchema.parse({ report: null, period: '', from: null, to: null, basis: null })).toEqual({ report: 'overview', basis: 'accrual' });
    expect(financialReportArgsSchema.parse({ report: 'gst_summary', period: 'custom', from: '2026-10-01', to: '2026-10-31', basis: 'cash' }))
      .toEqual({ report: 'gst_summary', period: 'custom', from: '2026-10-01', to: '2026-10-31', basis: 'cash' });
  });

  it('rejects unknown reports, periods, bases, fields, and non-calendar dates', () => {
    for (const bad of [
      { report: 'profit' }, { period: 'next_month' }, { basis: 'hybrid' }, { organisationId: 'x' },
      { from: '2026-02-30', to: '2026-03-01' }, { from: '01/10/2026', to: '2026-10-31' }, { from: 20261001 }, 'not an object',
    ]) expect(financialReportArgsSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });
});

describe('financial report date ranges', () => {
  type RangeContext = Parameters<typeof resolveFinancialRange>[1];
  const nz: RangeContext = { today: '2026-10-20', financialYearStartMonth: 4, financialYearStartDay: 1, gstPeriod: { periodStart: '2026-09-01', periodEnd: '2026-10-31' } };
  const resolve = (args: Parameters<typeof resolveFinancialRange>[0], context: RangeContext = nz) => resolveFinancialRange(args, context);

  it('resolves each named period in the organisation calendar and never past today', () => {
    expect(resolve({ report: 'profit_loss', period: 'this_month' })).toMatchObject({ from: '2026-10-01', to: '2026-10-20' });
    expect(resolve({ report: 'profit_loss', period: 'last_month' })).toMatchObject({ from: '2026-09-01', to: '2026-09-30' });
    expect(resolve({ report: 'profit_loss', period: 'this_quarter' })).toMatchObject({ from: '2026-10-01', to: '2026-10-20' });
    expect(resolve({ report: 'profit_loss', period: 'financial_year' })).toMatchObject({ from: '2026-04-01', to: '2026-10-20' });
    expect(resolve({ report: 'gst_summary', period: 'current_gst_period' })).toMatchObject({ from: '2026-09-01', to: '2026-10-20', period: 'current_gst_period' });
  });

  it('handles year boundaries and a non-April financial year', () => {
    const january = { ...nz, today: '2027-01-15' };
    expect(resolve({ report: 'profit_loss', period: 'last_month' }, january)).toMatchObject({ from: '2026-12-01', to: '2026-12-31' });
    expect(resolve({ report: 'profit_loss', period: 'financial_year' }, january)).toMatchObject({ from: '2026-04-01', to: '2027-01-15' });
    expect(resolve({ report: 'profit_loss', period: 'this_quarter' }, january)).toMatchObject({ from: '2027-01-01', to: '2027-01-15' });
    const julyYear = { ...nz, financialYearStartMonth: 7, financialYearStartDay: 1 };
    expect(resolve({ report: 'profit_loss', period: 'financial_year' }, julyYear)).toMatchObject({ from: '2026-07-01' });
    expect(resolve({ report: 'profit_loss', period: 'this_quarter' }, julyYear)).toMatchObject({ from: '2026-10-01' });
    const marchYear = { ...nz, financialYearStartMonth: 3, financialYearStartDay: 1 };
    expect(resolve({ report: 'profit_loss', period: 'this_quarter' }, marchYear)).toMatchObject({ from: '2026-09-01' });
  });

  it('defaults to the current GST period for gst_summary, falling back to this month', () => {
    expect(resolve({ report: 'gst_summary' })).toMatchObject({ from: '2026-09-01', period: 'current_gst_period' });
    expect(resolve({ report: 'gst_summary' }, { ...nz, gstPeriod: null })).toMatchObject({ from: '2026-10-01', to: '2026-10-20', period: 'this_month' });
    expect(resolve({ report: 'gst_summary', period: 'current_gst_period' }, { ...nz, gstPeriod: null })).toMatchObject({ from: '2026-10-01', period: 'this_month' });
    expect(resolve({ report: 'balance_sheet' })).toMatchObject({ from: '2026-10-01', period: 'this_month' });
  });

  it('uses from and to as a custom range and rejects incomplete or reversed ranges', () => {
    expect(resolve({ report: 'overview', from: '2026-01-01', to: '2026-03-31' })).toMatchObject({ from: '2026-01-01', to: '2026-03-31', period: 'custom' });
    expect(resolve({ report: 'overview', period: 'custom', from: '2026-03-31', to: '2026-01-01' })).toEqual({ error: 'The from date must be on or before the to date.' });
    expect(resolve({ report: 'overview', period: 'custom', from: '2026-03-31' })).toHaveProperty('error');
    expect(resolve({ report: 'overview', period: 'custom' })).toHaveProperty('error');
    expect(resolve({ report: 'overview', period: 'this_month', from: '2026-03-31', to: '2026-04-30' })).toHaveProperty('error');
  });
});

describe('financial report formatting helpers', () => {
  it('formats server money strings without recalculating them', () => {
    expect(formatNzd('12480.00')).toBe('$12,480.00');
    expect(formatNzd('-1500.5')).toBe('-$1,500.50');
    expect(formatNzd('0.00')).toBe('$0.00');
    expect(formatNzd('-0.00')).toBe('$0.00');
    expect(formatNzd('1234567.89')).toBe('$1,234,567.89');
  });

  it('splits long text into parts of at most 500 characters', () => {
    const parts = textParts(Array.from({ length: 30 }, (_, index) => `Line ${index} ${'x'.repeat(60)}`).concat('y'.repeat(900)));
    expect(parts.length).toBeGreaterThan(2);
    for (const part of parts) expect(part.type === 'text' && part.text.length <= 500).toBe(true);
  });
});

describe('get_financial_report with seeded October books', () => {
  beforeAll(async () => { await assertLocalDatabaseReachable(); });

  it('reports every report type with the exact server-computed October figures', () => withFixture(async (f, userId) => {
    const server = await serverReport(f.db, userId, '2026-10-01', '2026-10-31');

    const pl = await report(f.db, userId, { report: 'profit_loss' });
    expectValidParts(pl.parts);
    expect(modelOf(pl)).toMatchObject({ report: 'profit_loss', from: '2026-10-01', to: '2026-10-31', period: 'this_month', basis: 'accrual', empty: false });
    expect(modelOf(pl).figures).toEqual({ revenue: '2700.00', expenses: '1200.00', netIncome: '1500.00' });
    expect(server.profitLoss).toMatchObject({ revenue: '2700.00', expenses: '1200.00', netIncome: '1500.00' });
    expect(textOf(pl)).toContain('**Profit & Loss**');
    expect(textOf(pl)).toContain('This month: 1 Oct 2026 – 31 Oct 2026 · accrual basis · NZD');
    expect(textOf(pl)).toContain('- Revenue: $2,700.00');
    expect(textOf(pl)).toContain('- Expenses: $1,200.00');
    expect(textOf(pl)).toContain('**Net profit: $1,500.00**');
    expect(textOf(pl)).toMatch(/Top revenue: .+ \$2,700\.00/);
    expect(textOf(pl)).toMatch(/Top expenses: .+ \$1,200\.00/);

    const gst = await report(f.db, userId, { report: 'gst_summary' });
    expectValidParts(gst.parts);
    expect(modelOf(gst)).toMatchObject({ period: 'current_gst_period', from: '2026-10-01', to: '2026-10-31' });
    expect(modelOf(gst).figures).toEqual({ outputGst: '405.00', inputGst: '180.00', netGst: '225.00', position: 'payable', basis: 'invoice' });
    expect(server.taxSummary).toMatchObject({ outputGst: '405.00', inputGst: '180.00', netGst: '225.00', position: 'payable' });
    expect(textOf(gst)).toContain('Current GST period: 1 Oct 2026 – 31 Oct 2026');
    expect(textOf(gst)).toContain('- Output GST (collected): $405.00');
    expect(textOf(gst)).toContain('- Input GST (paid): $180.00');
    expect(textOf(gst)).toContain('**Net GST: $225.00 · GST to pay**');
    expect(textOf(gst)).toContain('invoice basis');

    const sheet = await report(f.db, userId, { report: 'balance_sheet' });
    expectValidParts(sheet.parts);
    expect(modelOf(sheet).figures).toEqual({ assets: '12480.00', liabilities: '980.00', equity: '11500.00', balanced: true });
    expect(textOf(sheet)).toContain('As of 31 Oct 2026:');
    expect(textOf(sheet)).toContain('- Total assets: $12,480.00');
    expect(textOf(sheet)).toContain('- Total liabilities: $980.00');
    expect(textOf(sheet)).toContain('- Equity: $11,500.00');
    expect(textOf(sheet)).toContain('Balanced: assets equal liabilities plus equity.');

    const cash = await report(f.db, userId, { report: 'cash_flow' });
    expectValidParts(cash.parts);
    expect(modelOf(cash).figures).toEqual({
      openingCash: '10000.00', inflows: server.cashFlow.inflows, outflows: server.cashFlow.outflows, netCashFlow: '1380.00', closingCash: '11380.00',
    });
    expect(textOf(cash)).toContain('- Opening cash: $10,000.00');
    expect(textOf(cash)).toContain(`- Inflows: ${formatNzd(server.cashFlow.inflows)}`);
    expect(textOf(cash)).toContain(`- Outflows: ${formatNzd(server.cashFlow.outflows)}`);
    expect(textOf(cash)).toContain('- Net cash flow: $1,380.00');
    expect(textOf(cash)).toContain('**Closing cash: $11,380.00**');

    const receivables = await report(f.db, userId, { report: 'aged_receivables' });
    expectValidParts(receivables.parts);
    expect(receivables.parts).toContainEqual({ type: 'link', href: '/invoices', label: 'Invoices' });
    expect(modelOf(receivables).figures).toMatchObject({ total: '920.00', current: '920.00', days1To30: '0.00', days31To60: '0.00', days61To90: '0.00', over90: '0.00' });
    expect(textOf(receivables)).toContain('- **Total receivables: $920.00**');
    expect(textOf(receivables)).toContain('- Current: $920.00');
    expect(textOf(receivables)).toContain('- 90+ days: $0.00');
    expect(textOf(receivables)).not.toContain('overdue');

    const payables = await report(f.db, userId, { report: 'aged_payables' });
    expectValidParts(payables.parts);
    expect(payables.parts.some((part) => part.type === 'link' && part.href === '/invoices')).toBe(false);
    expect(modelOf(payables).figures).toMatchObject({ total: '575.00', current: '575.00', over90: '0.00' });
    expect(textOf(payables)).toContain('- **Total payables: $575.00**');

    const trial = await report(f.db, userId, { report: 'trial_balance' });
    expectValidParts(trial.parts);
    expect(modelOf(trial).figures).toEqual({ totalDebits: '13680.00', totalCredits: '13680.00', accounts: server.trialBalance.rows.length, balanced: true });
    expect(textOf(trial)).toContain('- Total debits: $13,680.00');
    expect(textOf(trial)).toContain('- Total credits: $13,680.00');
    expect(textOf(trial)).toContain(`- Accounts: ${server.trialBalance.rows.length}`);
    expect(textOf(trial)).toContain('Balanced: debits equal credits.');

    const overview = await report(f.db, userId, {});
    expectValidParts(overview.parts);
    expect(modelOf(overview)).toMatchObject({ report: 'overview', period: 'this_month' });
    expect(textOf(overview)).toContain('**Financial overview**');
    expect(textOf(overview)).toContain('- Revenue: $2,700.00 · Expenses: $1,200.00');
    expect(textOf(overview)).toContain('**Net profit: $1,500.00**');
    expect(textOf(overview)).toContain('- Closing cash: $11,380.00');
    expect(textOf(overview)).toContain('- GST: $225.00 · GST to pay');
    expect(textOf(overview)).toContain('- Owed to you: $920.00 · You owe: $575.00');
  }));

  it('matches the server report for every period option and the cash basis', () => withFixture(async (f, userId) => {
    const last = await report(f.db, userId, { report: 'profit_loss', period: 'last_month' });
    expectValidParts(last.parts);
    expect(modelOf(last)).toMatchObject({ from: '2026-09-01', to: '2026-09-30', period: 'last_month', empty: true });
    expect(textOf(last)).toContain('No recorded activity for this period');
    expect(textOf(last)).toContain('- Revenue: $0.00');
    expect(textOf(last)).toContain('**Net profit: $0.00**');

    const septemberSheet = await report(f.db, userId, { report: 'balance_sheet', period: 'last_month' });
    expect(modelOf(septemberSheet).figures).toEqual({ assets: '10000.00', liabilities: '0.00', equity: '10000.00', balanced: true });
    expect(textOf(septemberSheet)).toContain('As of 30 Sep 2026:');

    const quarter = await report(f.db, userId, { report: 'profit_loss', period: 'this_quarter' });
    expect(modelOf(quarter)).toMatchObject({ from: '2026-10-01', to: '2026-10-31', period: 'this_quarter' });
    expect(textOf(quarter)).toContain('This quarter: 1 Oct 2026 – 31 Oct 2026');

    const year = await report(f.db, userId, { report: 'cash_flow', period: 'financial_year' });
    const yearServer = await serverReport(f.db, userId, '2026-04-01', '2026-10-31');
    expect(modelOf(year)).toMatchObject({ from: '2026-04-01', to: '2026-10-31', period: 'financial_year' });
    expect(modelOf(year).figures).toMatchObject({ openingCash: '0.00', closingCash: '11380.00', inflows: yearServer.cashFlow.inflows, outflows: yearServer.cashFlow.outflows });
    expect(textOf(year)).toContain('This financial year: 1 Apr 2026 – 31 Oct 2026');

    const gstPeriod = await report(f.db, userId, { report: 'gst_summary', period: 'current_gst_period' });
    expect(modelOf(gstPeriod)).toMatchObject({ from: '2026-10-01', to: '2026-10-31', period: 'current_gst_period' });

    const custom = await report(f.db, userId, { report: 'profit_loss', period: 'custom', from: '2026-10-01', to: '2026-10-05' });
    const customServer = await serverReport(f.db, userId, '2026-10-01', '2026-10-05');
    expect(modelOf(custom)).toMatchObject({ from: '2026-10-01', to: '2026-10-05', period: 'custom' });
    expect(modelOf(custom).figures).toEqual({ revenue: customServer.profitLoss.revenue, expenses: customServer.profitLoss.expenses, netIncome: customServer.profitLoss.netIncome });
    expect(textOf(custom)).toContain(`- Revenue: ${formatNzd(customServer.profitLoss.revenue)}`);
    expect(textOf(custom)).toContain('Custom range: 1 Oct 2026 – 5 Oct 2026');

    const implicitCustom = await report(f.db, userId, { report: 'gst_summary', from: '2026-10-01', to: '2026-10-31' });
    expect(modelOf(implicitCustom)).toMatchObject({ period: 'custom' });
    expect(modelOf(implicitCustom).figures).toMatchObject({ netGst: '225.00' });

    const cashBasis = await report(f.db, userId, { report: 'profit_loss', basis: 'cash' });
    const cashServer = await serverReport(f.db, userId, '2026-10-01', '2026-10-31', 'cash');
    expect(modelOf(cashBasis)).toMatchObject({ basis: 'cash' });
    expect(modelOf(cashBasis).figures).toEqual({ revenue: cashServer.profitLoss.revenue, expenses: cashServer.profitLoss.expenses, netIncome: cashServer.profitLoss.netIncome });
    expect(textOf(cashBasis)).toContain('cash basis');

    // Mid-month: the current month stops at today, so ageing is as of today.
    const midMonth = await report(f.db, userId, { report: 'aged_receivables' }, new Date('2026-10-20T01:00:00.000Z'));
    expect(modelOf(midMonth)).toMatchObject({ from: '2026-10-01', to: '2026-10-20' });
    expect(textOf(midMonth)).toContain('As of 20 Oct 2026:');
  }));

  it('returns a clean error for invalid ranges and arguments without querying the report', () => withFixture(async (f, userId) => {
    const cases: Array<[unknown, string, RegExp]> = [
      [{ report: 'profit_loss', period: 'custom', from: '2026-10-31', to: '2026-10-01' }, 'invalid_range', /on or before the to date/],
      [{ report: 'profit_loss', period: 'custom', from: '2026-10-01' }, 'invalid_range', /both a from and a to date/],
      [{ report: 'profit_loss', from: '2026-02-30', to: '2026-03-31' }, 'invalid_arguments', /not valid/],
      [{ report: 'profit_loss', period: 'last_month', from: '2026-10-01', to: '2026-10-31' }, 'invalid_range', /only with the custom period/],
      [{ report: 'cashflow' }, 'invalid_arguments', /could not read/],
      [{ report: 'overview', basis: 'hybrid' }, 'invalid_arguments', /could not read/],
      [{ report: 'overview', organisationId: '22222222-2222-2222-2222-222222222222' }, 'invalid_arguments', /could not read/],
    ];
    for (const [args, code, message] of cases) {
      const result = await report(f.db, userId, args);
      expect(modelOf(result).error, JSON.stringify(args)).toBe(code);
      expect(textOf(result)).toMatch(message);
      expectValidParts(result.parts);
      expect(textOf(result)).not.toMatch(/\$\d/);
    }
  }));
});

describe('get_financial_report with no data and across organisations', () => {
  beforeAll(async () => { await assertLocalDatabaseReachable(); });

  it('answers every report cleanly for an empty business', () => withFixture(async (f) => {
    const empty = await signUp(f.app);
    for (const kind of ['profit_loss', 'gst_summary', 'balance_sheet', 'cash_flow', 'aged_receivables', 'aged_payables', 'trial_balance', 'overview'] as const) {
      const result = await report(f.db, empty, { report: kind });
      expectValidParts(result.parts);
      expect(modelOf(result), kind).toMatchObject({ report: kind, empty: true, from: '2026-10-01', to: '2026-10-31' });
      expect(textOf(result), kind).toContain('No recorded activity for this period, so these figures are $0.00.');
      expect(textOf(result), kind).toContain('$0.00');
      expect(textOf(result), kind).not.toMatch(/\$[1-9]/);
    }
    // No GST registration: the GST summary falls back to this month and says so.
    const gst = await report(f.db, empty, { report: 'gst_summary' });
    expect(modelOf(gst).period).toBe('this_month');
    expect(textOf(gst)).toContain('This month (no GST period is set up)');
    expect(textOf(gst)).toContain('Nil GST position');
  }));

  it('never shows one organisation\'s figures to another', () => withFixture(async (f, ownerId) => {
    const other = await signUp(f.app);
    const ownerOverview = textOf(await report(f.db, ownerId, { report: 'overview' }));
    expect(ownerOverview).toContain('$2,700.00');
    for (const kind of ['overview', 'profit_loss', 'gst_summary', 'balance_sheet', 'aged_receivables', 'trial_balance'] as const) {
      const result = await report(f.db, other, { report: kind });
      const text = textOf(result);
      for (const figure of ['$2,700.00', '$1,500.00', '$405.00', '$225.00', '$12,480.00', '$920.00', '$11,380.00', '$13,680.00']) {
        expect(text, `${kind} ${figure}`).not.toContain(figure);
      }
      expect(JSON.stringify(result.modelContent)).not.toMatch(/2700\.00|12480\.00|920\.00/);
    }
  }));
});

describe('financial reports through the assistant loop', () => {
  beforeAll(async () => { await assertLocalDatabaseReachable(); });

  function scripted(steps: AssistantModelTurn[], seen: { systems: string[] }): AssistantModel {
    let index = 0;
    return {
      async complete({ messages }) {
        seen.systems.push(String(messages[0]?.content ?? ''));
        return steps[index++] ?? { text: 'Your profit is $9,999,999.', toolCalls: [], inputTokens: 1, outputTokens: 1 };
      },
    };
  }

  it('answers an expenses question with server figures, ignoring any model-written totals', () => withFixture(async (f, userId) => {
    const seen = { systems: [] as string[] };
    const result = await runAssistantLoop({
      db: f.db,
      userId,
      message: 'What are my expenses this month?',
      // Azure AI Foundry and OpenAI return tool arguments as a JSON string.
      model: scripted([{ toolCalls: [{ id: 'call_1', name: 'get_financial_report', arguments: '{"report":"profit_loss","period":"this_month","from":null,"to":null}' }], inputTokens: 5, outputTokens: 5 }], seen),
      now: OCT_31,
      maxSteps: 3,
      timeoutMs: 10_000,
    });
    expect(result.outcome).toBe('reply');
    expect(result.toolNames).toEqual(['get_financial_report']);
    expectValidParts(result.parts);
    const text = result.parts.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n');
    expect(text).toContain('- Expenses: $1,200.00');
    expect(text).not.toContain('9,999,999');
    expect(seen.systems[0]).toContain('get_financial_report');
    expect(seen.systems[0]).toMatch(/Profit & Loss.*GST summary.*Balance Sheet.*Cash Flow.*Aged Receivables.*Aged Payables.*Trial Balance/);
  }));
});

describe('financial report intent', () => {
  it('lets report questions about expenses through and still refuses expense creation', () => {
    for (const message of [
      'What are my expenses this month?',
      'Show my income and expenses',
      'expense report',
      'Expense report for last month',
      'How much did I spend on expenses last quarter?',
      'Total expenses this financial year',
      'Profit and loss with expenses',
      'What were my expenses in October?',
    ]) expect(isExpenseRequest(message), message).toBe(false);
    for (const message of ['Add a $45 fuel expense', 'ADD AN EXPENSE for fuel', 'Record a $120 expense for the expense report', 'Log a new expense', 'expenses']) {
      expect(isExpenseRequest(message), message).toBe(true);
    }
  });

  it('advertises financial reports in the help reply within the contract limits', () => {
    expect(HELP_GUIDANCE_TEXT).toContain('Show financial reports');
    expect(HELP_GUIDANCE_TEXT).toContain('Profit & Loss');
    expect(HELP_GUIDANCE_TEXT.length).toBeLessThanOrEqual(500);
    assistantPartSchema.parse({ type: 'text', text: HELP_GUIDANCE_TEXT });
    assistantPartSchema.parse(HELP_REPLIES);
    expect(HELP_REPLIES.type === 'suggested_replies' && HELP_REPLIES.replies.map((reply) => reply.label)).toEqual(
      ['Draft an invoice', 'Who owes me money?', 'Business summary', 'Profit & Loss', 'GST summary'],
    );
  });
});
