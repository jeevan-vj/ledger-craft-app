import { z } from 'zod';
import { positiveAmountAtMostTwoDecimals } from './positive-amount';

const money = z.string().regex(/^\d+(\.\d+)?$/);
const paymentMethod = z.enum(['bank_transfer', 'cash', 'cheque', 'credit_card', 'online']);
const paymentStatus = z.enum(['pending', 'completed', 'failed', 'cancelled', 'refunded']);

export const paymentSchema = z.object({
  id: z.string().uuid(),
  invoiceId: z.string().uuid(),
  invoiceNumber: z.string().nullable(),
  paymentMethod,
  amount: money,
  currency: z.string().optional(),
  baseCurrency: z.string().optional(),
  exchangeRate: money.nullable().optional(),
  exchangeRateId: z.string().uuid().nullable().optional(),
  baseAmount: money.nullable().optional(),
  bookBaseAmount: money.nullable().optional(),
  exchangeDifference: z.string().regex(/^-?\d+(\.\d+)?$/).nullable().optional(),
  paymentDate: z.string().min(1),
  referenceNumber: z.string().nullable(),
  notes: z.string().nullable(),
  status: paymentStatus,
  reversalReason: z.string().nullable().default(null),
  reversalDate: z.string().nullable().default(null),
  reversedAt: z.string().nullable().default(null),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export const createPaymentRequestSchema = z
  .object({
    invoiceId: z.string().uuid(),
    paymentMethod,
    amount: positiveAmountAtMostTwoDecimals,
    paymentDate: z.string().min(1),
    exchangeRateId: z.string().uuid().optional(),
    /** The bank, cash or till account the money went into. Left out, the server uses `defaultReceivingAccount`. */
    bankAccountId: z.string().uuid().optional(),
    referenceNumber: z.string().nullable().optional(),
    notes: z.string().nullable().optional(),
  })
  .strict();

const TILL_NAME = /\btill\b|\bpetty cash\b|\bcash (?:on hand|drawer|box|tin|float|register)\b|^cash$/i;

type ReceivingAccount = { id: string; accountName: string; accountType: string; isActive: boolean };

/**
 * Where a payment goes when nobody chose: cash goes to the till, if exactly one
 * active account is named like one; anything else goes to the company's default
 * account, then the first active account. The form and the server share this, so
 * the account shown is the account posted.
 */
export function defaultReceivingAccount<T extends ReceivingAccount>(accounts: T[], defaultAccountId: string | null, method: string): T | undefined {
  const active = accounts.filter((account) => account.isActive);
  const tills = method === 'cash' ? active.filter((account) => account.accountType !== 'credit_card' && TILL_NAME.test(account.accountName.trim())) : [];
  if (tills.length === 1) return tills[0];
  return active.find((account) => account.id === defaultAccountId) ?? active[0];
}

export const paymentListResponseSchema = z.object({
  payments: z.array(paymentSchema),
});

export const reversePaymentRequestSchema = z
  .object({
    reason: z.string().trim().min(3).max(500),
    reversalDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  })
  .strict();

export const accountSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1),
  type: z.string().min(1),
  currency: z.string().min(1),
  openingBalance: money,
  currentBalance: money,
  accountNumber: z.string().nullable(),
  accountClass: z.string().nullable(),
  isActive: z.boolean(),
});

export const accountListResponseSchema = z.object({
  accounts: z.array(accountSchema),
});

export const createAccountRequestSchema = z
  .object({
    name: z.string().min(1),
    type: z.string().min(1),
    currency: z.string().min(1).optional(),
    openingBalance: money.optional(),
    accountNumber: z.string().nullable().optional(),
    accountClass: z.string().nullable().optional(),
    description: z.string().nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .strict();

export const updateAccountRequestSchema = z
  .object({
    name: z.string().min(1).optional(),
    type: z.string().min(1).optional(),
    currency: z.string().min(1).optional(),
    openingBalance: money.optional(),
    currentBalance: money.optional(),
    accountNumber: z.string().nullable().optional(),
    accountClass: z.string().nullable().optional(),
    description: z.string().nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .strict();

export const initializeAccountsRequestSchema = z
  .object({
    countryCode: z.string().min(2).max(2).optional(),
  })
  .strict();

export type PaymentDto = z.infer<typeof paymentSchema>;
export type CreatePaymentRequest = z.infer<typeof createPaymentRequestSchema>;
export type PaymentListResponse = z.infer<typeof paymentListResponseSchema>;
export type ReversePaymentRequest = z.infer<typeof reversePaymentRequestSchema>;
export type AccountDto = z.infer<typeof accountSchema>;
export type AccountListResponse = z.infer<typeof accountListResponseSchema>;
export type CreateAccountRequest = z.infer<typeof createAccountRequestSchema>;
export type UpdateAccountRequest = z.infer<typeof updateAccountRequestSchema>;
export type InitializeAccountsRequest = z.infer<typeof initializeAccountsRequestSchema>;
