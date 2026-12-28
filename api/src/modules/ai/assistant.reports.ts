import { generateGstPeriods, type AssistantPart, type FinancialReportResponse } from '@ledgercraft/contracts';
import { z } from 'zod';
import type { Database } from '../../db/client';
import { localDateIn } from '../accounting/organisation-date';
import { getLocalization } from '../currency/currency.repository';
import { decimal } from '../invoices/money';
import { financialReportInTx } from '../reports/reports.service';
import { gstSettingsInTx } from '../tax/gst-settings';

/**
 * Read-only financial reports for the assistant. Every figure shown comes from
 * the server report engine (financialReportInTx). This file only resolves the
 * date range and formats the engine's strings; it never adds, subtracts, or
 * otherwise derives a money amount.
 */

export const FINANCIAL_REPORTS = ['profit_loss', 'gst_summary', 'balance_sheet', 'cash_flow', 'aged_receivables', 'aged_payables', 'trial_balance', 'overview'] as const;
export const FINANCIAL_PERIODS = ['this_month', 'last_month', 'this_quarter', 'financial_year', 'current_gst_period', 'custom'] as const;
export type FinancialReportKind = typeof FINANCIAL_REPORTS[number];
export type FinancialPeriod = typeof FINANCIAL_PERIODS[number];

const TEXT_LIMIT = 500;

/** Models (Azure/OpenAI strict mode in particular) send null or "" for an unused optional field. */
const optional = <T extends z.ZodTypeAny>(schema: T) => z.preprocess(
  (value) => (value === null || value === '' ? undefined : value),
  schema.optional(),
);
const calendarDate = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').refine(isCalendarDate, 'Not a real calendar date');

export const financialReportArgsSchema = z.object({
  report: optional(z.enum(FINANCIAL_REPORTS)).transform((value) => value ?? 'overview'),
  period: optional(z.enum(FINANCIAL_PERIODS)),
  from: optional(calendarDate),
  to: optional(calendarDate),
  basis: optional(z.enum(['accrual', 'cash'])).transform((value) => value ?? 'accrual'),
}).strict();
export type FinancialReportArgs = z.infer<typeof financialReportArgsSchema>;

export const FINANCIAL_REPORT_TOOL_PARAMETERS = {
  type: 'object',
  properties: {
    report: { type: 'string', enum: [...FINANCIAL_REPORTS], description: 'Which report. Use overview for a general "how are my finances" question.' },
    period: { type: 'string', enum: [...FINANCIAL_PERIODS], description: 'Date range. Omit for the default (current GST period for gst_summary, otherwise this month). Use custom with from and to.' },
    from: { type: 'string', description: 'Start date YYYY-MM-DD, only with period custom.' },
    to: { type: 'string', description: 'End date YYYY-MM-DD, only with period custom.' },
    basis: { type: 'string', enum: ['accrual', 'cash'], description: 'Accounting basis. Default accrual.' },
  },
  additionalProperties: false,
} as const;

export type FinancialReportToolResult = { modelContent: unknown; parts: AssistantPart[] };

function isCalendarDate(value: string): boolean {
  const stamp = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === value;
}

function isoDate(year: number, monthIndex: number, day: number): string {
  return new Date(Date.UTC(year, monthIndex, day)).toISOString().slice(0, 10);
}

/** Day `day` of a month, clamped to that month's last day (31 March -> 30 April). */
function clampedDate(year: number, monthIndex: number, day: number): string {
  const last = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  return isoDate(year, monthIndex, Math.min(day, last));
}

function previousDay(value: string): string {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

function earlier(a: string, b: string): string {
  return a < b ? a : b;
}

export type ResolvedRange = { from: string; to: string; period: FinancialPeriod; label: string };

type RangeContext = {
  today: string;
  financialYearStartMonth: number;
  financialYearStartDay: number;
  gstPeriod: { periodStart: string; periodEnd: string } | null;
};

const RANGE_LABELS: Record<FinancialPeriod, string> = {
  this_month: 'This month',
  last_month: 'Last month',
  this_quarter: 'This quarter',
  financial_year: 'This financial year',
  current_gst_period: 'Current GST period',
  custom: 'Custom range',
};

/**
 * Turns a period name into report dates in the organisation's own calendar.
 * Current periods stop at today so ageing is as of today, never a future date.
 */
export function resolveFinancialRange(
  args: Pick<FinancialReportArgs, 'report' | 'period' | 'from' | 'to'>,
  context: RangeContext,
): ResolvedRange | { error: string } {
  const { today } = context;
  const [year, month] = today.split('-').map(Number);
  const monthIndex = month - 1;
  const hasCustomDates = args.from !== undefined || args.to !== undefined;
  const period: FinancialPeriod = args.period
    // gst_summary defaults to the current GST period; that branch falls back to this month when none is set up.
    ?? (hasCustomDates ? 'custom' : args.report === 'gst_summary' ? 'current_gst_period' : 'this_month');
  const range = (from: string, to: string): ResolvedRange => ({ from, to, period, label: RANGE_LABELS[period] });

  if (period === 'custom') {
    if (!args.from || !args.to) return { error: 'A custom range needs both a from and a to date (YYYY-MM-DD).' };
    if (args.from > args.to) return { error: 'The from date must be on or before the to date.' };
    return range(args.from, args.to);
  }
  if (hasCustomDates) return { error: 'Use from and to dates only with the custom period.' };

  if (period === 'this_month') return range(isoDate(year, monthIndex, 1), today);
  if (period === 'last_month') return range(isoDate(year, monthIndex - 1, 1), isoDate(year, monthIndex, 0));
  if (period === 'current_gst_period') {
    if (!context.gstPeriod) {
      // No active GST period is configured: fall back to this month, and say so.
      return { from: isoDate(year, monthIndex, 1), to: today, period: 'this_month', label: 'This month (no GST period is set up)' };
    }
    return range(context.gstPeriod.periodStart, earlier(context.gstPeriod.periodEnd, today));
  }

  const fyMonthIndex = context.financialYearStartMonth - 1;
  const fyDay = context.financialYearStartDay;
  let fyStart = clampedDate(year, fyMonthIndex, fyDay);
  if (fyStart > today) fyStart = clampedDate(year - 1, fyMonthIndex, fyDay);
  if (period === 'financial_year') return range(fyStart, today);

  // this_quarter: three-month blocks counted from the financial-year start month.
  const offset = (monthIndex - fyMonthIndex + 12) % 3;
  let quarterStart = clampedDate(year, monthIndex - offset, fyDay);
  if (quarterStart > today) quarterStart = clampedDate(year, monthIndex - offset - 3, fyDay);
  return range(quarterStart, today);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function displayDate(value: string): string {
  const [year, month, day] = value.split('-').map(Number);
  return `${day} ${MONTHS[month - 1]} ${year}`;
}

/** "-1234.5" -> "-$1,234.50". Formatting only: the server string is never re-computed. */
export function formatNzd(value: string): string {
  const negative = value.startsWith('-');
  const [whole, fraction = ''] = (negative ? value.slice(1) : value).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const cents = `${fraction}00`.slice(0, 2);
  const isZero = /^0*$/.test(whole) && /^0*$/.test(fraction);
  return `${negative && !isZero ? '-' : ''}$${grouped}.${cents}`;
}

const isZeroAmount = (value: string) => /^-?0*(\.0*)?$/.test(value);

function clipName(value: string): string {
  const trimmed = value.trim().replace(/\s+/g, ' ');
  return trimmed.length <= 40 ? trimmed : `${trimmed.slice(0, 39)}…`;
}

/** Packs lines into text parts that each stay within the 500-character contract limit. */
export function textParts(lines: readonly string[]): AssistantPart[] {
  const parts: AssistantPart[] = [];
  let current = '';
  for (const raw of lines) {
    const line = raw.length > TEXT_LIMIT ? `${raw.slice(0, TEXT_LIMIT - 1)}…` : raw;
    const next = current ? `${current}\n${line}` : line;
    if (next.length > TEXT_LIMIT) {
      if (current) parts.push({ type: 'text', text: current });
      current = line;
    } else current = next;
  }
  if (current) parts.push({ type: 'text', text: current });
  return parts;
}

type Report = FinancialReportResponse;
type Section = { lines: string[]; empty: boolean };

const BASIS_LABEL = { accrual: 'accrual basis', cash: 'cash basis' } as const;

function periodLine(range: ResolvedRange, basis: 'accrual' | 'cash'): string {
  return `${range.label}: ${displayDate(range.from)} – ${displayDate(range.to)} · ${BASIS_LABEL[basis]} · NZD`;
}

function topAccounts(report: Report, accountClass: 'revenue' | 'expense'): string | null {
  const rows = report.profitLoss.rows
    .filter((row) => row.accountClass === accountClass && !isZeroAmount(row.balance))
    .sort((a, b) => decimal(b.balance).compare(a.balance))
    .slice(0, 3);
  if (!rows.length) return null;
  return `Top ${accountClass === 'revenue' ? 'revenue' : 'expenses'}: ${rows.map((row) => `${clipName(row.accountName)} ${formatNzd(row.balance)}`).join(', ')}`;
}

function profitLoss(report: Report): Section {
  const { revenue, expenses, netIncome } = report.profitLoss;
  const negative = netIncome.startsWith('-') && !isZeroAmount(netIncome);
  const lines = [
    `- Revenue: ${formatNzd(revenue)}`,
    `- Expenses: ${formatNzd(expenses)}`,
    `- **Net ${negative ? 'loss' : 'profit'}: ${formatNzd(netIncome)}**`,
  ];
  const topRevenue = topAccounts(report, 'revenue');
  const topExpenses = topAccounts(report, 'expense');
  if (topRevenue) lines.push(topRevenue);
  if (topExpenses) lines.push(topExpenses);
  return { lines, empty: report.profitLoss.rows.length === 0 };
}

const GST_POSITION = { payable: 'GST to pay', refundable: 'GST refund due', nil: 'Nil GST position' } as const;

function gstSummary(report: Report): Section {
  const tax = report.taxSummary;
  const lines = [
    `- Output GST (collected): ${formatNzd(tax.outputGst)}`,
    `- Input GST (paid): ${formatNzd(tax.inputGst)}`,
    `- **Net GST: ${formatNzd(tax.netGst)} · ${GST_POSITION[tax.position]}**`,
    'GST is reported on the invoice basis from posted GST accounts. Review in Reports before filing.',
    ...tax.warnings.slice(0, 2).map((warning) => `Warning: ${warning}`),
  ];
  return { lines, empty: tax.gstAccounts.length === 0 };
}

function balanceSheet(report: Report, range: ResolvedRange): Section {
  const sheet = report.balanceSheet;
  return {
    lines: [
      `As of ${displayDate(range.to)}:`,
      `- Total assets: ${formatNzd(sheet.assets)}`,
      `- Total liabilities: ${formatNzd(sheet.liabilities)}`,
      `- Equity: ${formatNzd(sheet.equity)}`,
      sheet.balanced ? 'Balanced: assets equal liabilities plus equity.' : '**Not balanced.** Review the balance sheet in Reports.',
    ],
    empty: sheet.rows.length === 0,
  };
}

function cashFlow(report: Report): Section {
  const flow = report.cashFlow;
  return {
    lines: [
      `- Opening cash: ${formatNzd(flow.openingCash)}`,
      `- Inflows: ${formatNzd(flow.inflows)}`,
      `- Outflows: ${formatNzd(flow.outflows)}`,
      `- Net cash flow: ${formatNzd(flow.netCashFlow)}`,
      `- **Closing cash: ${formatNzd(flow.closingCash)}**`,
    ],
    empty: flow.rows.length === 0 && isZeroAmount(flow.openingCash),
  };
}

function aging(section: Report['receivablesAging'], title: string, range: ResolvedRange): Section {
  const overdue = section.items.filter((item) => item.bucket !== 'current').length;
  const lines = [
    `As of ${displayDate(range.to)}:`,
    `- **Total ${title}: ${formatNzd(section.total)}**`,
    `- Current: ${formatNzd(section.current)}`,
    `- 1–30 days: ${formatNzd(section.days1To30)}`,
    `- 31–60 days: ${formatNzd(section.days31To60)}`,
    `- 61–90 days: ${formatNzd(section.days61To90)}`,
    `- 90+ days: ${formatNzd(section.over90)}`,
  ];
  if (overdue > 0) lines.push(`${overdue} overdue ${overdue === 1 ? 'document' : 'documents'}.`);
  const unallocated = section.unallocatedControl ?? '0.00';
  if (!isZeroAmount(unallocated)) lines.push(`Unallocated control balance: ${formatNzd(unallocated)}.`);
  return { lines, empty: section.items.length === 0 && isZeroAmount(section.total) };
}

/** Closing (cumulative) trial balance totals, as the server computed them. */
function trialTotals(report: Report): { debits: string; credits: string } {
  const trial = report.trialBalance;
  return { debits: trial.closingDebits ?? trial.totalDebits, credits: trial.closingCredits ?? trial.totalCredits };
}

function trialBalance(report: Report): Section {
  const trial = report.trialBalance;
  const { debits, credits } = trialTotals(report);
  const balanced = trial.balanced && debits === credits;
  return {
    lines: [
      `- Total debits: ${formatNzd(debits)}`,
      `- Total credits: ${formatNzd(credits)}`,
      `- Accounts: ${trial.rows.length}`,
      balanced ? 'Balanced: debits equal credits.' : '**Not balanced.** Review the trial balance in Reports.',
    ],
    empty: trial.rows.length === 0,
  };
}

function overview(report: Report): Section {
  const pl = report.profitLoss;
  const tax = report.taxSummary;
  return {
    lines: [
      `- Revenue: ${formatNzd(pl.revenue)} · Expenses: ${formatNzd(pl.expenses)}`,
      `- **Net ${pl.netIncome.startsWith('-') && !isZeroAmount(pl.netIncome) ? 'loss' : 'profit'}: ${formatNzd(pl.netIncome)}**`,
      `- Closing cash: ${formatNzd(report.cashFlow.closingCash)}`,
      `- GST: ${formatNzd(tax.netGst)} · ${GST_POSITION[tax.position]}`,
      `- Owed to you: ${formatNzd(report.receivablesAging.total)} · You owe: ${formatNzd(report.payablesAging.total)}`,
    ],
    empty: report.trialBalance.rows.length === 0,
  };
}

const TITLES: Record<FinancialReportKind, string> = {
  profit_loss: 'Profit & Loss',
  gst_summary: 'GST summary',
  balance_sheet: 'Balance Sheet',
  cash_flow: 'Cash Flow',
  aged_receivables: 'Aged Receivables',
  aged_payables: 'Aged Payables',
  trial_balance: 'Trial Balance',
  overview: 'Financial overview',
};

const FOLLOW_UPS: Record<FinancialReportKind, Array<[label: string, message: string]>> = {
  profit_loss: [['Last month P&L', 'Show my profit and loss for last month'], ['Cash flow', 'Show my cash flow this month'], ['GST summary', 'Show my GST summary']],
  gst_summary: [['Profit & Loss', 'Show my profit and loss this month'], ['Last month GST', 'Show my GST summary for last month'], ['Overview', 'Give me a financial overview']],
  balance_sheet: [['Profit & Loss', 'Show my profit and loss this month'], ['Trial balance', 'Show my trial balance'], ['Cash flow', 'Show my cash flow this month']],
  cash_flow: [['Profit & Loss', 'Show my profit and loss this month'], ['Aged receivables', 'Show my aged receivables'], ['Balance sheet', 'Show my balance sheet']],
  aged_receivables: [['Who owes me money?', 'Who owes me money?'], ['Aged payables', 'Show my aged payables'], ['Cash flow', 'Show my cash flow this month']],
  aged_payables: [['Aged receivables', 'Show my aged receivables'], ['Cash flow', 'Show my cash flow this month'], ['Balance sheet', 'Show my balance sheet']],
  trial_balance: [['Balance sheet', 'Show my balance sheet'], ['Profit & Loss', 'Show my profit and loss this month'], ['Overview', 'Give me a financial overview']],
  overview: [['Profit & Loss', 'Show my profit and loss this month'], ['GST summary', 'Show my GST summary'], ['Aged receivables', 'Show my aged receivables']],
};

/** What each follow-up chip asks for, so a tap runs the report without the model. */
const COMMAND_ARGS: Record<string, { report: FinancialReportKind; period?: FinancialPeriod }> = {
  'show my profit and loss this month': { report: 'profit_loss', period: 'this_month' },
  'show my profit and loss for last month': { report: 'profit_loss', period: 'last_month' },
  'show my cash flow this month': { report: 'cash_flow', period: 'this_month' },
  'show my gst summary': { report: 'gst_summary' },
  'show my gst summary for last month': { report: 'gst_summary', period: 'last_month' },
  'show my trial balance': { report: 'trial_balance' },
  'show my balance sheet': { report: 'balance_sheet' },
  'show my aged receivables': { report: 'aged_receivables' },
  'show my aged payables': { report: 'aged_payables' },
  'give me a financial overview': { report: 'overview' },
};

export function financialReportCommand(message: string): { report: FinancialReportKind; period?: FinancialPeriod } | null {
  return COMMAND_ARGS[message.toLowerCase()] ?? null;
}

const REPORT_WORDS: ReadonlyArray<[RegExp, FinancialReportKind]> = [
  [/\bgst\b.*\b(?:reports?|returns?|summary|owe|owing|due|pay|position)\b|\b(?:reports?|returns?|summary|owe|pay)\b.*\bgst\b/i, 'gst_summary'],
  [/\bprofit\b|\bp\s*&\s*l\b|\bnet income\b|\bincome (?:statement|report)\b/i, 'profit_loss'],
  [/\bbalance sheet\b/i, 'balance_sheet'],
  [/\bcash\s*flow\b/i, 'cash_flow'],
  [/\btrial balance\b/i, 'trial_balance'],
];
const REPORT_PERIODS: ReadonlyArray<[RegExp, FinancialPeriod]> = [
  [/\blast month\b/i, 'last_month'],
  [/\bthis month\b/i, 'this_month'],
  [/\bthis quarter\b/i, 'this_quarter'],
  [/\b(?:this|financial|tax|current) year\b/i, 'financial_year'],
];

/** A plainly worded report request. A period it cannot name exactly is left alone, never swapped for another. */
export function reportIntent(message: string): { report: FinancialReportKind; period?: FinancialPeriod } | null {
  const report = REPORT_WORDS.find(([pattern]) => pattern.test(message))?.[1];
  if (!report || /\b(?:invoice|quote|bill|charge)\b/i.test(message)) return null;
  const period = REPORT_PERIODS.find(([pattern]) => pattern.test(message))?.[1];
  if (!period && /\b(?:last|previous|week|today|yesterday|since|between|from|january|february|march|april|may|june|july|august|september|october|november|december|(?:19|20)\d\d)\b/i.test(message)) return null;
  return { report, ...(period ? { period } : {}) };
}

function followUps(report: FinancialReportKind): AssistantPart {
  return { type: 'suggested_replies', replies: FOLLOW_UPS[report].map(([label, message]) => ({ label, message, mode: 'send' as const })) };
}

function errorResult(code: string, message: string): FinancialReportToolResult {
  return {
    modelContent: { error: code, message },
    parts: [
      { type: 'text', text: message.slice(0, TEXT_LIMIT) },
      { type: 'link', href: '/reports', label: 'Reports' },
      followUps('overview'),
    ],
  };
}

/** Figures handed back to the model. They are final: the model must quote them, never recompute them. */
function modelFigures(kind: FinancialReportKind, report: Report) {
  const aged = (section: Report['receivablesAging']) => ({
    total: section.total, current: section.current, days1To30: section.days1To30, days31To60: section.days31To60,
    days61To90: section.days61To90, over90: section.over90, documents: section.items.length,
  });
  const pl = { revenue: report.profitLoss.revenue, expenses: report.profitLoss.expenses, netIncome: report.profitLoss.netIncome };
  const gst = { outputGst: report.taxSummary.outputGst, inputGst: report.taxSummary.inputGst, netGst: report.taxSummary.netGst, position: report.taxSummary.position, basis: report.taxSummary.basis };
  switch (kind) {
    case 'profit_loss': return pl;
    case 'gst_summary': return gst;
    case 'balance_sheet': return { assets: report.balanceSheet.assets, liabilities: report.balanceSheet.liabilities, equity: report.balanceSheet.equity, balanced: report.balanceSheet.balanced };
    case 'cash_flow': return { openingCash: report.cashFlow.openingCash, inflows: report.cashFlow.inflows, outflows: report.cashFlow.outflows, netCashFlow: report.cashFlow.netCashFlow, closingCash: report.cashFlow.closingCash };
    case 'aged_receivables': return aged(report.receivablesAging);
    case 'aged_payables': return aged(report.payablesAging);
    case 'trial_balance': return { totalDebits: trialTotals(report).debits, totalCredits: trialTotals(report).credits, accounts: report.trialBalance.rows.length, balanced: report.trialBalance.balanced };
    case 'overview': return { ...pl, closingCash: report.cashFlow.closingCash, gst, receivables: report.receivablesAging.total, payables: report.payablesAging.total };
  }
}

async function rangeContext(tx: Database, organisationId: string, now: Date): Promise<RangeContext> {
  const [localization, settings] = await Promise.all([getLocalization(tx, organisationId), gstSettingsInTx(tx, organisationId)]);
  const today = localDateIn(now, localization.timezone);
  const periods = settings.configured && settings.gstRegistrationStatus === 'registered' ? generateGstPeriods(settings, today) : [];
  const current = periods.find((period) => period.periodStart <= today && period.periodEnd >= today);
  return {
    today,
    financialYearStartMonth: localization.financialYearStartMonth,
    financialYearStartDay: localization.financialYearStartDay,
    gstPeriod: current ? { periodStart: current.periodStart, periodEnd: current.periodEnd } : null,
  };
}

export async function financialReportTool(tx: Database, organisationId: string, args: unknown, now: Date): Promise<FinancialReportToolResult> {
  const parsed = financialReportArgsSchema.safeParse(args ?? {});
  if (!parsed.success) {
    const dateIssue = parsed.error.issues.some((issue) => issue.path[0] === 'from' || issue.path[0] === 'to');
    return errorResult('invalid_arguments', dateIssue
      ? 'Those dates are not valid. Use real calendar dates as YYYY-MM-DD.'
      : 'I could not read that report request. Try "Show my profit and loss this month".');
  }
  const input = parsed.data;
  const range = resolveFinancialRange(input, await rangeContext(tx, organisationId, now));
  if ('error' in range) return errorResult('invalid_range', range.error);

  const report = await financialReportInTx(tx, organisationId, { from: range.from, to: range.to, basis: input.basis, baseCurrency: 'NZD' });
  const section = (() => {
    switch (input.report) {
      case 'profit_loss': return profitLoss(report);
      case 'gst_summary': return gstSummary(report);
      case 'balance_sheet': return balanceSheet(report, range);
      case 'cash_flow': return cashFlow(report);
      case 'aged_receivables': return aging(report.receivablesAging, 'receivables', range);
      case 'aged_payables': return aging(report.payablesAging, 'payables', range);
      case 'trial_balance': return trialBalance(report);
      case 'overview': return overview(report);
    }
  })();

  const lines = [
    `**${TITLES[input.report]}**`,
    periodLine(range, input.basis),
    ...(section.empty ? ['No recorded activity for this period, so these figures are $0.00.'] : []),
    ...section.lines,
    ...(input.report !== 'gst_summary' ? (report.meta.warnings ?? []).slice(0, 2).map((warning) => `Warning: ${warning}`) : []),
  ];
  const links: AssistantPart[] = [{ type: 'link', href: '/reports', label: 'Open Reports' }];
  if (input.report === 'aged_receivables' || input.report === 'overview') links.push({ type: 'link', href: '/invoices', label: 'Invoices' });

  return {
    modelContent: {
      report: input.report,
      from: range.from,
      to: range.to,
      period: range.period,
      basis: input.basis,
      currency: 'NZD',
      empty: section.empty,
      figures: modelFigures(input.report, report),
      note: 'These figures are final and already shown to the owner. Do not recalculate or restate different totals.',
    },
    parts: [...textParts(lines), ...links, followUps(input.report)],
  };
}
