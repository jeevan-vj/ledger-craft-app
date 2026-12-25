import { TAX_SET_ASIDE_LABEL, financialYearForDate, formatSetAsideDate as day, generateGstPeriods, isNzBusinessCountry, taxSetAsideResponseSchema, type TaxSetAsideResponse, type UpdateTaxSetAsideRequest } from '@ledgercraft/contracts';
import type { Database } from '../../db/client';
import { apiError } from '../../http-error';
import { runSequentially } from '../../lib/run-sequentially';
import { localDateIn } from '../accounting/organisation-date';
import { withOrganisationTx } from '../auth/bind-organisation';
import { getBusinessProfile } from '../business-profile/business-profile.repository';
import { getLocalization } from '../currency/currency.repository';
import { decimal, roundMoney } from '../invoices/money';
import { financialReportInTx } from '../reports/reports.service';
import { companyIncomeTaxFigures, positive } from './company-income-tax';
import { gstPreparationInTx } from './gst-preparation';
import { gstPeriodsInTx } from './gst-settings';
import { incomeTaxRates, soleTraderIncomeTax } from './income-tax-rates';
import { provisionalTax } from './provisional-tax';
import * as repo from './tax-set-aside.repository';

type Context = { organisationId: string; userId: string };
type Gst = TaxSetAsideResponse['gst'];
type IncomeTax = TaxSetAsideResponse['incomeTax'];

/** The financial year containing `asOf`, and the IRD tax year it belongs to. */
export function taxYearFor(asOf: string, startMonth: number, startDay: number): TaxSetAsideResponse['taxYear'] {
  // 29 February does not exist in most years.
  const { from, to } = financialYearForDate(asOf, startMonth, startMonth === 2 ? Math.min(startDay, 28) : startDay);
  // Balance dates from 1 October to 31 March belong to the tax year ending that March; later ones to the March before.
  return { year: Number(to.slice(0, 4)) + (to.slice(5, 7) >= '10' ? 1 : 0), from, to };
}

async function gstPart(tx: Database, ctx: Context, asOf: string): Promise<{ gst: Gst; sixMonthly: boolean }> {
  const { settings, periods } = await gstPeriodsInTx(tx, ctx.organisationId, asOf);
  if (settings.gstRegistrationStatus === 'not_registered') return { sixMonthly: false, gst: { status: 'not_registered', amount: '0.00', periods: [], notes: [] } };
  if (!settings.configured) return { sixMonthly: false, gst: { status: 'settings_needed', amount: null, periods: [], notes: ['Confirm your GST settings to include GST.'] } };
  // A stray draft with other dates would count the same sales twice, so only the registered calendar is used.
  const calendar = new Set(generateGstPeriods(settings, asOf).map((period) => `${period.periodStart}/${period.periodEnd}`));
  const registered = periods.filter((period) => calendar.has(`${period.periodStart}/${period.periodEnd}`));
  const unfiled = registered.filter((period) => period.status !== 'filed');
  const included: Gst['periods'] = [];
  const notes: string[] = [];
  await runSequentially(unfiled.filter((period) => period.dueDate >= asOf), async (period) => {
    const prepared = await gstPreparationInTx(tx, ctx, { from: period.periodStart, to: period.periodEnd });
    if (prepared.requiresReview) notes.push(`GST for ${day(period.periodStart)} to ${day(period.periodEnd)} has items to review, so it may change.`);
    included.push({
      periodStart: period.periodStart, periodEnd: period.periodEnd, dueDate: period.dueDate,
      kind: period.periodEnd >= asOf ? 'current' : 'finished',
      netGst: prepared.netGstPosition, amount: roundMoney(positive(decimal(prepared.netGstPosition))),
    });
  });
  const overdue = unfiled.filter((period) => period.dueDate < asOf).length;
  if (overdue) notes.push(`${overdue} earlier GST ${overdue === 1 ? 'period is' : 'periods are'} past due and not recorded as filed. ${overdue === 1 ? 'It is' : 'They are'} not in this figure.`);
  for (const period of registered) {
    if (period.status === 'filed' && period.dueDate >= asOf && decimal(period.netGst).compare(0) > 0) {
      notes.push(`GST of $${period.netGst} for ${day(period.periodStart)} to ${day(period.periodEnd)} is recorded as filed and due ${day(period.dueDate)}. It is not in this figure.`);
    }
  }
  const amount = roundMoney(included.reduce((sum, period) => sum.add(period.amount), decimal(0)));
  return { sixMonthly: settings.gstFilingFrequency === 'six_monthly', gst: { status: 'included', amount, periods: included, notes } };
}

async function incomeTaxPart(tx: Database, ctx: Context, asOf: string, taxYear: TaxSetAsideResponse['taxYear'], inputs: TaxSetAsideResponse['inputs']): Promise<{ entityType: TaxSetAsideResponse['entityType']; incomeTax: IncomeTax }> {
  const entityType = await repo.entityTypeInTx(tx, ctx.organisationId);
  const withheld = (status: IncomeTax['status'], notes: string[]) => ({ entityType, incomeTax: { status, profit: null, bands: [], tax: null, amount: null, notes } });
  if (!entityType) return withheld('entity_type_needed', ['Choose sole trader or company to estimate income tax.']);
  const rates = incomeTaxRates(taxYear.year);
  if (!rates) return withheld('rates_unavailable', ['Rates not available for this tax year.']);
  const report = await financialReportInTx(tx, ctx.organisationId, { from: taxYear.from, to: asOf, basis: 'accrual', baseCurrency: 'NZD' });
  const profit = roundMoney(report.profitLoss.netIncome);
  let figures: Pick<IncomeTax, 'bands'> & { tax: string };
  if (entityType === 'company') {
    const { taxable, incomeTax } = companyIncomeTaxFigures(decimal(profit), rates.company);
    figures = { tax: roundMoney(incomeTax), bands: taxable.compare(0) > 0 ? [{ rate: rates.company, from: '0.00', to: null, taxable: roundMoney(taxable), tax: roundMoney(incomeTax) }] : [] };
  } else figures = soleTraderIncomeTax(profit, inputs.otherIncome, rates.individual);
  return { entityType, incomeTax: {
    status: 'estimated', profit, ...figures,
    amount: roundMoney(positive(decimal(figures.tax).sub(inputs.provisionalTaxPaid))),
    notes: [
      'Based on posted profit so far this year. Tax adjustments, past losses and tax credits are not included.',
      ...(entityType === 'sole_trader' ? ['ACC levies, student loan and KiwiSaver are not included.'] : []),
    ],
  } };
}

export async function taxSetAsideInTx(tx: Database, ctx: Context, now = new Date()): Promise<TaxSetAsideResponse> {
  const profile = await getBusinessProfile(tx, ctx.organisationId);
  const localization = await getLocalization(tx, ctx.organisationId);
  const asOf = localDateIn(now, localization.timezone);
  const taxYear = taxYearFor(asOf, localization.financialYearStartMonth, localization.financialYearStartDay);
  const inputs = await repo.estimateInputsInTx(tx, ctx.organisationId, taxYear.year);
  const common = { label: TAX_SET_ASIDE_LABEL, asOf, taxYear, inputs };
  if ((profile && !isNzBusinessCountry(profile.country)) || localization.baseCurrency !== 'NZD') {
    const notes = ['This estimate is for New Zealand businesses that keep their books in NZD.'];
    return taxSetAsideResponseSchema.parse({
      ...common, entityType: await repo.entityTypeInTx(tx, ctx.organisationId), total: null,
      gst: { status: 'unsupported', amount: null, periods: [], notes },
      incomeTax: { status: 'unsupported', profit: null, bands: [], tax: null, amount: null, notes },
      provisional: { status: 'unavailable', total: null, instalments: [], notes: [] },
    });
  }
  const { gst, sixMonthly } = await gstPart(tx, ctx, asOf);
  const { entityType, incomeTax } = await incomeTaxPart(tx, ctx, asOf, taxYear, inputs);
  return taxSetAsideResponseSchema.parse({
    ...common, entityType, gst, incomeTax,
    provisional: provisionalTax(inputs.lastYearResidualTax, taxYear, sixMonthly),
    total: gst.amount === null || incomeTax.amount === null ? null : roundMoney(decimal(gst.amount).add(incomeTax.amount)),
  });
}

export async function taxSetAsideForUser(db: Database, userId: string, now?: Date): Promise<TaxSetAsideResponse> {
  return withOrganisationTx(db, userId, (tx, ctx) => taxSetAsideInTx(tx, ctx, now));
}

export async function updateTaxSetAsideForUser(db: Database, userId: string, input: UpdateTaxSetAsideRequest, now?: Date): Promise<TaxSetAsideResponse> {
  return withOrganisationTx(db, userId, async (tx, ctx) => {
    const localization = await getLocalization(tx, ctx.organisationId);
    const current = taxYearFor(localDateIn(now ?? new Date(), localization.timezone), localization.financialYearStartMonth, localization.financialYearStartDay);
    if (input.taxYear !== current.year) throw apiError(409, 'TAX_YEAR_CHANGED', 'A new tax year has started. Reload the page before saving.');
    if (!await repo.saveEntityType(tx, ctx.organisationId, input.entityType)) throw apiError(400, 'BUSINESS_PROFILE_REQUIRED', 'Set up your business profile before saving tax details.');
    // Other income only changes a sole trader's marginal rate.
    await repo.saveEstimateInputs(tx, ctx, input.entityType === 'company' ? { ...input, otherIncome: '0.00' } : input);
    return taxSetAsideInTx(tx, ctx, now);
  });
}
