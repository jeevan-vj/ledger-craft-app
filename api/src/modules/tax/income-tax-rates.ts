import { decimal, roundMoney, type Decimal } from '../invoices/money';
import { positive } from './company-income-tax';

type IndividualBand = { rate: string; from: string; to: string | null };
type IncomeTaxRates = { individual: IndividualBand[]; company: string };

const from1April2025: IndividualBand[] = [
  { rate: '10.5', from: '0.00', to: '15600.00' },
  { rate: '17.5', from: '15600.00', to: '53500.00' },
  { rate: '30', from: '53500.00', to: '78100.00' },
  { rate: '33', from: '78100.00', to: '180000.00' },
  { rate: '39', from: '180000.00', to: null },
];

/**
 * Rates by tax year (the year ending 31 March). Add each new year only after checking IRD:
 * https://www.ird.govt.nz/income-tax/income-tax-for-individuals/tax-codes-and-tax-rates-for-individuals/tax-rates-for-individuals
 * A missing year withholds the estimate. Old rates are never carried forward.
 */
const RATES: Partial<Record<number, IncomeTaxRates>> = {
  2026: { individual: from1April2025, company: '28' },
  2027: { individual: from1April2025, company: '28' },
};

export function incomeTaxRates(taxYear: number): IncomeTaxRates | null {
  return RATES[taxYear] ?? null;
}

/**
 * Tax on business profit that sits on top of other income.
 * Other income fills the lower bands first, because PAYE has normally been taken from it already.
 */
export function soleTraderIncomeTax(profit: Decimal | string, otherIncome: Decimal | string, bands: IndividualBand[]) {
  const start = decimal(otherIncome); const end = positive(decimal(profit)).add(start);
  let tax = decimal(0);
  const used = bands.flatMap((band) => {
    const low = start.compare(band.from) > 0 ? start : decimal(band.from);
    const high = band.to !== null && end.compare(band.to) > 0 ? decimal(band.to) : end;
    const taxable = positive(high.sub(low));
    if (taxable.compare(0) === 0) return [];
    const bandTax = taxable.mul(band.rate).div('100');
    tax = tax.add(bandTax);
    return [{ ...band, taxable: roundMoney(taxable), tax: roundMoney(bandTax) }];
  });
  return { tax: roundMoney(tax), bands: used };
}
