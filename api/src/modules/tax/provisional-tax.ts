import { nextNzNationalBusinessDay, type TaxSetAsideResponse } from '@ledgercraft/contracts';
import { decimal, roundMoney } from '../invoices/money';

type Provisional = TaxSetAsideResponse['provisional'];
const THRESHOLD = '5000';

/**
 * Standard option only: last year's residual income tax plus 5%.
 * Dates are for a 31 March balance date (IRD guide IR289): 28 August, 15 January and 7 May, or
 * 28 October and 7 May when GST is filed six-monthly. A weekend or holiday moves to the next working day.
 */
export function provisionalTax(lastYearResidualTax: string | null, year: { year: number; to: string }, sixMonthlyGst: boolean): Provisional {
  if (lastYearResidualTax === null) return { status: 'last_year_tax_needed', total: null, instalments: [], notes: [] };
  if (decimal(lastYearResidualTax).compare(THRESHOLD) <= 0) {
    return { status: 'not_expected', total: null, instalments: [], notes: ['Provisional tax is not expected this year, because last year’s residual income tax was $5,000 or less.'] };
  }
  const total = roundMoney(decimal(lastYearResidualTax).mul('1.05'));
  const marchYear = year.to.endsWith('-03-31');
  const dates = sixMonthlyGst
    ? [`${year.year - 1}-10-28`, `${year.year}-05-07`]
    : [`${year.year - 1}-08-28`, `${year.year}-01-15`, `${year.year}-05-07`];
  const each = roundMoney(decimal(total).div(dates.length));
  const instalments = dates.map((date, index) => ({
    number: index + 1,
    dueDate: marchYear ? nextNzNationalBusinessDay(date) : null,
    // The last instalment takes the odd cent, so the instalments always add up to the total.
    amount: index === dates.length - 1 ? roundMoney(decimal(total).sub(decimal(each).mul(index))) : each,
  }));
  return {
    status: 'expected', total, instalments,
    notes: [
      'Estimated with IRD’s standard option: last year’s residual income tax plus 5%.',
      ...(marchYear ? [] : ['Your financial year does not end on 31 March, so instalment dates are not shown. Check them in myIR.']),
      'If last year’s return has an extension and is not filed yet, IRD can work out early instalments differently. Check the amounts in myIR.',
    ],
  };
}
