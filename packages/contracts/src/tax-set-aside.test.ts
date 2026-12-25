import { describe, expect, it } from 'vitest';
import { TAX_SET_ASIDE_LABEL, formatSetAsideDate, normaliseSetAsideAmount, updateTaxSetAsideRequestSchema } from './tax-set-aside';

const input = { taxYear: 2027, entityType: 'sole_trader', otherIncome: '0.00', lastYearResidualTax: null, provisionalTaxPaid: '0.00' };

describe('tax set-aside contract', () => {
  it('uses the agreed label', () => expect(TAX_SET_ASIDE_LABEL).toBe('Estimate only — not tax advice and not a filed return'));
  it.each([['8,000', '8000.00'], ['$8000.5', '8000.50'], [' 0 ', '0.00'], ['', null], ['-5', null], ['1.005', null], ['abc', null]])('reads the typed amount %s', (typed, expected) => expect(normaliseSetAsideAmount(typed)).toBe(expected));
  it('formats a calendar date', () => expect(formatSetAsideDate('2027-01-05')).toBe('5 Jan 2027'));
  it('accepts exact amounts and an unanswered last-year tax', () => {
    expect(updateTaxSetAsideRequestSchema.parse(input)).toEqual(input);
    expect(updateTaxSetAsideRequestSchema.safeParse({ ...input, lastYearResidualTax: '5000.01' }).success).toBe(true);
  });
  it.each([{ otherIncome: '-1.00' }, { otherIncome: '10' }, { provisionalTaxPaid: '1.005' }, { lastYearResidualTax: '' }, { entityType: 'partnership' }, { organisationId: 'someone-else' }])('rejects %o', (patch) => {
    expect(updateTaxSetAsideRequestSchema.safeParse({ ...input, ...patch }).success).toBe(false);
  });
});
