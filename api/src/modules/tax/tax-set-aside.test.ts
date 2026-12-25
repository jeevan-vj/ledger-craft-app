import { describe, expect, it } from 'vitest';
import type { FinancialReportResponse, GstPreparationResponse, CompanyIncomeTaxPreparationResponse, TaxSetAsideResponse, UpdateTaxSetAsideRequest } from '@ledgercraft/contracts';
import { withTestDb } from '../../test/harness';
import { gstCompany } from './gst-workflow.test-helper';
import { incomeTaxRates, soleTraderIncomeTax } from './income-tax-rates';
import { provisionalTax } from './provisional-tax';
import { taxSetAsideForUser, taxYearFor, updateTaxSetAsideForUser } from './tax-set-aside';

const bands = incomeTaxRates(2027)!.individual;
const march = { year: 2027, to: '2027-03-31' };

describe('sole trader income tax', () => {
  it.each([
    ['0.00', '0.00'], ['-500.00', '0.00'],
    ['15600.00', '1638.00'], ['15601.00', '1638.18'],
    ['53500.00', '8270.50'], ['53501.00', '8270.80'],
    ['60000.00', '10220.50'],
    ['78100.00', '15650.50'], ['78101.00', '15650.83'],
    ['180000.00', '49277.50'], ['180001.00', '49277.89'],
  ])('taxes a profit of %s at %s', (profit, tax) => expect(soleTraderIncomeTax(profit, '0', bands).tax).toBe(tax));

  it('lets other income use the lower bands first', () => {
    const result = soleTraderIncomeTax('10000.00', '50000.00', bands);
    expect(result.bands.map(({ rate, taxable, tax }) => [rate, taxable, tax])).toEqual([['17.5', '3500.00', '612.50'], ['30', '6500.00', '1950.00']]);
    expect(result.tax).toBe('2562.50');
  });
  it('has no rates for a year that has not been added', () => expect(incomeTaxRates(2028)).toBeNull());
});

describe('provisional tax', () => {
  it('asks for last year’s tax before estimating', () => expect(provisionalTax(null, march, false).status).toBe('last_year_tax_needed'));
  it.each(['0.00', '4999.99', '5000.00'])('is not expected at %s', (tax) => expect(provisionalTax(tax, march, false)).toMatchObject({ status: 'not_expected', total: null, instalments: [] }));
  it('adds 5% and splits it into three dated instalments that add up', () => {
    expect(provisionalTax('10000.01', march, false)).toMatchObject({ status: 'expected', total: '10500.01', instalments: [
      { number: 1, dueDate: '2026-08-28', amount: '3500.00' }, { number: 2, dueDate: '2027-01-15', amount: '3500.00' }, { number: 3, dueDate: '2027-05-07', amount: '3500.01' },
    ] });
  });
  it('uses two instalments when GST is filed six-monthly', () => {
    expect(provisionalTax('6000.00', march, true).instalments).toEqual([{ number: 1, dueDate: '2026-10-28', amount: '3150.00' }, { number: 2, dueDate: '2027-05-07', amount: '3150.00' }]);
  });
  it('withholds dates for another balance date', () => expect(provisionalTax('6000.00', { year: 2027, to: '2027-06-30' }, false).instalments.every((row) => row.dueDate === null)).toBe(true));
});

describe('tax year', () => {
  it.each([
    ['2026-12-25', 4, 1, { year: 2027, from: '2026-04-01', to: '2027-03-31' }],
    ['2027-03-31', 4, 1, { year: 2027, from: '2026-04-01', to: '2027-03-31' }],
    ['2027-04-01', 4, 1, { year: 2028, from: '2027-04-01', to: '2028-03-31' }],
    ['2026-12-25', 7, 1, { year: 2027, from: '2026-07-01', to: '2027-06-30' }],
    ['2026-12-25', 1, 1, { year: 2027, from: '2026-01-01', to: '2026-12-31' }],
  ] as const)('on %s with a year starting %i/%i', (asOf, month, day, expected) => expect(taxYearFor(asOf, month, day)).toEqual(expected));
});

// 5 December 2026 in Auckland. August-September is filed or overdue, October-November is due 15 January.
const NOW = new Date('2026-12-04T22:00:00Z');
type Company = Awaited<ReturnType<typeof gstCompany>>;
const answers: UpdateTaxSetAsideRequest = { taxYear: 2027, entityType: 'sole_trader', otherIncome: '0.00', lastYearResidualTax: null, provisionalTaxPaid: '0.00' };

async function withCompany(run: (company: Company) => Promise<void>) {
  await withTestDb(async () => {
    const company = await gstCompany({ registeredFrom: '2026-10-01' });
    try {
      await company.owner.request('/api/tax/gst-settings', 'PUT', { gstRegistrationStatus: 'registered', taxId: '49091850', gstRegisteredFrom: '2026-10-01', gstAccountingBasis: 'invoice', gstFilingFrequency: 'two_monthly', gstPeriodAnchor: 11 });
      await run(company);
    } finally { await company.sql.end(); }
  });
}
const view = (company: Company, now = NOW) => taxSetAsideForUser(company.db, company.owner.id, now);
const save = (company: Company, patch: Partial<UpdateTaxSetAsideRequest> = {}, now = NOW) => updateTaxSetAsideForUser(company.db, company.owner.id, { ...answers, ...patch }, now);
const sale = async (company: Company, date: string, rate: string) => {
  const customers = await company.owner.request<{ customers: { id: string }[] }>('/api/customers');
  const made = await company.owner.request<{ id: string }>('/api/invoices', 'POST', { customerId: customers.customers[0].id, date, dueDate: '2027-01-30', currency: 'NZD', taxInclusive: false, taxRate: '15', items: [{ description: 'Work', quantity: '1', rate }] }, 201);
  await company.owner.request(`/api/invoices/${made.id}`, 'PATCH', { status: 'sent' });
};

describe('tax to set aside', () => {
  it('shows no income tax and no total until sole trader or company is chosen', () => withCompany(async (company) => {
    await sale(company, '2026-12-02', '1000');
    const result = await view(company);
    expect(result).toMatchObject({ entityType: null, total: null, incomeTax: { status: 'entity_type_needed', profit: null, tax: null, amount: null }, gst: { status: 'included', amount: '150.00' } });
  }));

  it('adds current and finished unfiled GST to income tax on $60,000 of posted profit', () => withCompany(async (company) => {
    await sale(company, '2026-10-20', '40000');
    await sale(company, '2026-12-02', '20000');
    const result = await save(company);
    const prepared = (from: string, to: string) => company.owner.request<GstPreparationResponse>(`/api/tax/gst-preparation?from=${from}&to=${to}`);
    const [finished, current] = [await prepared('2026-10-01', '2026-11-30'), await prepared('2026-12-01', '2027-01-31')];
    expect(result.gst.periods).toEqual([
      { periodStart: '2026-10-01', periodEnd: '2026-11-30', dueDate: '2027-01-15', kind: 'finished', netGst: finished.netGstPosition, amount: '6000.00' },
      { periodStart: '2026-12-01', periodEnd: '2027-01-31', dueDate: '2027-03-01', kind: 'current', netGst: current.netGstPosition, amount: '3000.00' },
    ]);
    const report = await company.owner.request<FinancialReportResponse>('/api/reports/financial?from=2026-04-01&to=2026-12-05&basis=accrual');
    expect(result.incomeTax.profit).toBe(report.profitLoss.netIncome);
    expect(result).toMatchObject({ asOf: '2026-12-05', incomeTax: { status: 'estimated', profit: '60000.00', tax: '10220.50', amount: '10220.50' }, gst: { amount: '9000.00' }, total: '19220.50' });
  }));

  it('matches the existing company worksheet at 28%', () => withCompany(async (company) => {
    await sale(company, '2026-10-20', '12345.67');
    const result = await save(company, { entityType: 'company', otherIncome: '900.00' });
    const worksheet = await company.owner.request<CompanyIncomeTaxPreparationResponse>('/api/tax/company-income-tax-preparation', 'POST', { from: '2026-04-01', to: '2026-12-05', entityType: 'nz_company', taxRate: '28', rateConfirmed: true, adjustments: [], lossesBroughtForward: '0.00', taxCredits: '0.00' });
    expect(result.incomeTax).toMatchObject({ profit: worksheet.accountingProfit, tax: worksheet.incomeTax });
    expect(result.incomeTax.tax).toBe('3456.79');
    expect(result.inputs.otherIncome).toBe('0.00');
  }));

  it('takes off provisional tax already paid but never goes below zero', () => withCompany(async (company) => {
    await sale(company, '2026-10-20', '10000');
    expect((await save(company, { provisionalTaxPaid: '50.00' })).incomeTax).toMatchObject({ tax: '1050.00', amount: '1000.00' });
    expect(await save(company, { provisionalTaxPaid: '9999.00' })).toMatchObject({ incomeTax: { amount: '0.00' }, gst: { amount: '1500.00' }, total: '1500.00' });
  }));

  it('counts a GST refund as zero instead of reducing income tax', () => withCompany(async (company) => {
    await company.owner.request('/api/expenses', 'POST', { description: 'Tools', amount: '1150', taxAmount: '150', gstTreatment: 'standard', currency: 'NZD', status: 'approved', expenseDate: '2026-12-02' }, 201);
    // A pending expense must not change profit or GST.
    await company.owner.request('/api/expenses', 'POST', { description: 'Not approved', amount: '2300', taxAmount: '300', gstTreatment: 'standard', currency: 'NZD', status: 'pending', expenseDate: '2026-12-02' }, 201);
    const result = await save(company);
    const current = result.gst.periods.find((period) => period.kind === 'current')!;
    expect(current).toMatchObject({ netGst: '-150.00', amount: '0.00' });
    expect(result.incomeTax.profit).toBe('-1000.00');
    expect(result).toMatchObject({ gst: { amount: '0.00' }, incomeTax: { tax: '0.00' }, total: '0.00' });
  }));

  it('leaves out overdue GST but says so', () => withCompany(async (company) => {
    await sale(company, '2026-10-20', '1000');
    const result = await view(company, new Date('2027-01-20T00:00:00Z'));
    expect(result.gst.periods.map((period) => period.kind)).toEqual(['current']);
    expect(result.gst.notes).toContain('1 earlier GST period is past due and not recorded as filed. It is not in this figure.');
  }));

  it('withholds the figure for a tax year without rates and asks for new answers', () => withCompany(async (company) => {
    await save(company, { otherIncome: '100.00' });
    const next = await view(company, new Date('2027-04-02T00:00:00Z'));
    expect(next).toMatchObject({ taxYear: { year: 2028 }, inputs: { otherIncome: '0.00' }, total: null, incomeTax: { status: 'rates_unavailable', tax: null, notes: ['Rates not available for this tax year.'] } });
    await expect(save(company, {}, new Date('2027-04-02T00:00:00Z'))).rejects.toMatchObject({ status: 409 });
  }));

  it('works without GST registration and withholds the total while GST is unconfirmed', () => withCompany(async (company) => {
    const settings = { gstRegistrationStatus: 'not_registered', taxId: null, gstRegisteredFrom: null, gstAccountingBasis: null, gstFilingFrequency: null, gstPeriodAnchor: null };
    await company.owner.request('/api/tax/gst-settings', 'PUT', settings);
    expect(await save(company)).toMatchObject({ gst: { status: 'not_registered', amount: '0.00' }, total: '0.00' });
    await company.owner.request('/api/tax/gst-settings', 'PUT', { ...settings, gstRegistrationStatus: 'unknown' });
    expect(await view(company)).toMatchObject({ gst: { status: 'settings_needed', amount: null }, incomeTax: { amount: '0.00' }, total: null });
  }));

  it('lets read-only people look but not change, and keeps companies apart', () => withCompany(async (company) => {
    const current = await company.owner.request<TaxSetAsideResponse>('/api/tax/set-aside');
    const body = { ...answers, taxYear: current.taxYear.year, lastYearResidualTax: '8000.00' };
    const reader = await company.join('read_only');
    await reader.request('/api/tax/set-aside', 'PUT', body, 403);
    const accountant = await company.join('accountant');
    await accountant.request('/api/tax/set-aside', 'PUT', body);
    const seen = await reader.request<TaxSetAsideResponse>('/api/tax/set-aside');
    expect(seen).toMatchObject({ entityType: 'sole_trader', inputs: { lastYearResidualTax: '8000.00' }, provisional: { status: 'expected', total: '8400.00' } });
    const stranger = await company.person('Other Owner');
    expect(await stranger.request('/api/tax/set-aside')).toMatchObject({ entityType: null, inputs: { lastYearResidualTax: null } });
  }));
});
