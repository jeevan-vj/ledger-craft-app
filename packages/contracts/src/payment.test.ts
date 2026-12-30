import { describe, expect, it } from 'vitest';
import {
  createAccountRequestSchema,
  createPaymentRequestSchema,
  defaultReceivingAccount,
  paymentSchema,
  reversePaymentRequestSchema,
} from './payment';

describe('payment contracts', () => {
  const payment = {
    id: '88888888-8888-8888-8888-888888888888',
    invoiceId: '33333333-3333-3333-3333-333333333333',
    invoiceNumber: 'INV-2026-0001',
    paymentMethod: 'bank_transfer' as const,
    amount: '5175.00',
    paymentDate: '2026-09-08',
    referenceNumber: 'REF-1',
    notes: null,
    status: 'completed' as const,
    reversalReason: null,
    reversalDate: null,
    reversedAt: null,
    createdAt: '2026-09-08T00:00:00.000Z',
    updatedAt: '2026-09-08T00:00:00.000Z',
  };

  it('accepts a camelCase payment DTO without ownership ids', () => {
    expect(paymentSchema.parse(payment).amount).toBe('5175.00');
  });

  it('rejects payment amounts with more than 2 decimal places and accepts 0 to 2', () => {
    const request = {
      invoiceId: payment.invoiceId,
      paymentMethod: 'cash' as const,
      paymentDate: '2026-10-27',
    };
    for (const amount of ['1.005', '0.001']) {
      const parsed = createPaymentRequestSchema.safeParse({ ...request, amount });
      expect(parsed.success).toBe(false);
      if (!parsed.success) {
        expect(parsed.error.issues.map((issue) => issue.message).join(' ')).toMatch(/at most 2 decimal places/);
      }
    }
    for (const amount of ['1.00', '1.5', '10']) {
      expect(createPaymentRequestSchema.safeParse({ ...request, amount }).success).toBe(true);
    }
    const trailingZero = createPaymentRequestSchema.safeParse({ ...request, amount: '1.500' });
    expect(trailingZero.success).toBe(false);
    if (!trailingZero.success) {
      expect(trailingZero.error.issues.map((issue) => issue.message).join(' ')).toMatch(/at most 2 decimal places/);
    }
    for (const amount of ['-1.00', '1e-3', ' 1.00 ']) {
      const parsed = createPaymentRequestSchema.safeParse({ ...request, amount });
      expect(parsed.success).toBe(false);
      if (!parsed.success) {
        expect(parsed.error.issues.map((issue) => issue.message).join(' ')).toBe(
          'Amount must be a positive decimal with at most 2 decimal places',
        );
      }
    }
  });

  it('rejects ownership ids and client status on create', () => {
    expect(
      createPaymentRequestSchema.safeParse({
        invoiceId: payment.invoiceId,
        paymentMethod: 'bank_transfer',
        amount: '10.00',
        paymentDate: '2026-09-08',
        organisationId: '11111111-1111-1111-1111-111111111111',
      }).success,
    ).toBe(false);
    expect(
      createPaymentRequestSchema.safeParse({
        invoiceId: payment.invoiceId,
        paymentMethod: 'bank_transfer',
        amount: '10.00',
        paymentDate: '2026-09-08',
        status: 'completed',
      }).success,
    ).toBe(false);
  });

  it('accepts an auditable reversal reason and effective date', () => {
    expect(
      reversePaymentRequestSchema.parse({
        reason: 'Payment entered against the wrong invoice',
        reversalDate: '2026-09-10',
      }),
    ).toEqual({
      reason: 'Payment entered against the wrong invoice',
      reversalDate: '2026-09-10',
    });
  });

  it('rejects blank reversal reasons, invalid dates and ownership fields', () => {
    expect(reversePaymentRequestSchema.safeParse({ reason: '  ', reversalDate: '2026-09-10' }).success).toBe(false);
    expect(reversePaymentRequestSchema.safeParse({ reason: 'Wrong invoice', reversalDate: '10/09/2026' }).success).toBe(false);
    expect(
      reversePaymentRequestSchema.safeParse({
        reason: 'Wrong invoice',
        reversalDate: '2026-09-10',
        organisationId: '11111111-1111-1111-1111-111111111111',
      }).success,
    ).toBe(false);
  });
});

describe('account contracts', () => {
  it('rejects ownership ids on account create', () => {
    expect(
      createAccountRequestSchema.safeParse({
        name: 'Sales',
        type: 'revenue',
        organisationId: '11111111-1111-1111-1111-111111111111',
      }).success,
    ).toBe(false);
  });
});

describe('defaultReceivingAccount', () => {
  const account = (id: string, accountName: string, extra = {}) => ({ id, accountName, accountType: 'checking', isActive: true, ...extra });
  const cheque = account('cheque', 'Business Cheque');

  it.each(['Till', 'Shop till 1', 'Petty Cash', 'Cash on hand', 'cash'])('sends cash to %s', (name) => {
    expect(defaultReceivingAccount([cheque, account('till', name)], 'cheque', 'cash')?.id).toBe('till');
    expect(defaultReceivingAccount([cheque, account('till', name)], 'cheque', 'bank_transfer')?.id).toBe('cheque');
  });

  it.each(['Cash Management Account', 'Cashflow reserve', 'Tillman Trust'])('does not mistake %s for a till', (name) => {
    expect(defaultReceivingAccount([cheque, account('other', name)], 'cheque', 'cash')?.id).toBe('cheque');
  });

  it('uses the default account when the till is unclear or inactive, then the first active one', () => {
    expect(defaultReceivingAccount([cheque, account('a', 'Till 1'), account('b', 'Till 2')], 'cheque', 'cash')?.id).toBe('cheque');
    expect(defaultReceivingAccount([cheque, account('a', 'Till', { isActive: false })], 'cheque', 'cash')?.id).toBe('cheque');
    expect(defaultReceivingAccount([account('x', 'Old', { isActive: false }), cheque], null, 'online')?.id).toBe('cheque');
    expect(defaultReceivingAccount([], null, 'cash')).toBeUndefined();
  });
});
