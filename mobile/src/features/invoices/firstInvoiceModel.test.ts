import {
  customerStepError,
  defaultInvoiceDates,
  matchedCustomerId,
  businessRequiresZeroRatedChoice,
  newInvoiceDefaults,
  parseMoneyInput,
} from './firstInvoiceModel';

describe('first invoice defaults', () => {
  it('asks for a zero-rated or exempt choice only when the business is GST-registered', () => {
    expect(businessRequiresZeroRatedChoice('registered')).toBe(true);
    expect(businessRequiresZeroRatedChoice('not_registered')).toBe(false);
    expect(businessRequiresZeroRatedChoice('unknown')).toBe(false);
    expect(businessRequiresZeroRatedChoice(undefined)).toBe(false);
    expect(businessRequiresZeroRatedChoice(null)).toBe(false);
  });

  it('turns GST on only when the business said it is registered', () => {
    expect(newInvoiceDefaults({
      country: 'New Zealand',
      gstRegistrationStatus: 'registered',
      defaultTaxRate: 15,
    })).toEqual({ currency: 'NZD', taxEnabled: true, taxRate: 15 });

    expect(newInvoiceDefaults({
      country: 'Australia',
      gstRegistrationStatus: 'registered',
      defaultTaxRate: 10,
    })).toEqual({ currency: 'AUD', taxEnabled: true, taxRate: 10 });

    expect(newInvoiceDefaults({
      country: 'New Zealand',
      gstRegistrationStatus: 'not_registered',
      defaultTaxRate: 15,
    })).toEqual({ currency: 'NZD', taxEnabled: false, taxRate: 0 });

    expect(newInvoiceDefaults({
      country: 'United Kingdom',
      gstRegistrationStatus: 'registered',
      defaultTaxRate: 0,
    })).toEqual({ currency: 'GBP', taxEnabled: true, taxRate: 20 });
  });

  it('uses the country currency and falls back to NZD', () => {
    expect(newInvoiceDefaults({ country: 'Singapore', gstRegistrationStatus: 'not_registered' }).currency).toBe('SGD');
    expect(newInvoiceDefaults(null)).toEqual({ currency: 'NZD', taxEnabled: false, taxRate: 0 });
    expect(newInvoiceDefaults({ country: 'Other', gstRegistrationStatus: 'unknown' }).currency).toBe('NZD');
  });

  it('selects only the customer the user asked for', () => {
    const customers = [{ id: 'first' }, { id: 'asked' }];
    expect(matchedCustomerId(customers, 'asked')).toBe('asked');
    expect(matchedCustomerId(customers, 'missing')).toBeNull();
    expect(matchedCustomerId(customers)).toBeNull();
  });

  it('checks the customer before the items step', () => {
    expect(customerStepError({ name: 'A', email: '' })).toBeTruthy();
    expect(customerStepError({ name: 'Harbour Cafe', email: 'not-an-email' })).toBeTruthy();
    expect(customerStepError({ name: 'Harbour Cafe', email: '' })).toBeNull();
    expect(customerStepError({ selectedId: 'c1', name: '', email: 'bad' })).toBeNull();
    expect(parseMoneyInput('1,200.50')).toBe(1200.5);
  });

  it('dates the draft locally', () => {
    const dates = defaultInvoiceDates(new Date(2026, 0, 15, 22, 30));
    expect(dates).toEqual({ date: '2026-01-15', dueDate: '2026-02-14' });
  });
});
