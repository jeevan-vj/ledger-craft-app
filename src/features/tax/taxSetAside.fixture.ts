import { TAX_SET_ASIDE_LABEL, type TaxSetAsideResponse } from '@ledgercraft/contracts';

/** Test data: a sole trader with $60,000 of profit and two GST periods to pay. */
export function taxSetAsideFixture(patch: Partial<TaxSetAsideResponse> = {}): TaxSetAsideResponse {
  return {
    label: TAX_SET_ASIDE_LABEL, asOf: '2026-12-05', taxYear: { year: 2027, from: '2026-04-01', to: '2027-03-31' }, entityType: 'sole_trader',
    inputs: { otherIncome: '0.00', lastYearResidualTax: null, provisionalTaxPaid: '0.00' },
    gst: { status: 'included', amount: '9000.00', notes: [], periods: [
      { periodStart: '2026-10-01', periodEnd: '2026-11-30', dueDate: '2027-01-15', kind: 'finished', netGst: '6000.00', amount: '6000.00' },
      { periodStart: '2026-12-01', periodEnd: '2027-01-31', dueDate: '2027-03-01', kind: 'current', netGst: '3000.00', amount: '3000.00' },
    ] },
    incomeTax: { status: 'estimated', profit: '60000.00', tax: '10220.50', amount: '10220.50', notes: [], bands: [
      { rate: '10.5', from: '0.00', to: '15600.00', taxable: '15600.00', tax: '1638.00' },
      { rate: '17.5', from: '15600.00', to: '53500.00', taxable: '37900.00', tax: '6632.50' },
      { rate: '30', from: '53500.00', to: '78100.00', taxable: '6500.00', tax: '1950.00' },
    ] },
    provisional: { status: 'last_year_tax_needed', total: null, instalments: [], notes: [] },
    total: '19220.50', ...patch,
  };
}

export const entityTypeNeeded = (): TaxSetAsideResponse => taxSetAsideFixture({
  entityType: null, total: null,
  incomeTax: { status: 'entity_type_needed', profit: null, bands: [], tax: null, amount: null, notes: ['Choose sole trader or company to estimate income tax.'] },
});
