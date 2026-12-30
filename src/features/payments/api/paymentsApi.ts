import type {
  AccountDto,
  CreateAccountRequest,
  CreatePaymentRequest,
  InitializeAccountsRequest,
  PaymentDto,
  ReversePaymentRequest,
  UpdateAccountRequest,
} from '@ledgercraft/contracts';
import { createPaymentRequestSchema, paymentSchema } from '@ledgercraft/contracts';
import type { Account, AccountType } from '@/types';
import { readApiFailure } from '@/lib/api/readApiError';
import type { CreatePaymentRequest as ClientPaymentRequest, Payment } from '@/types/payment';

export function paymentsApiEnabled(): boolean {
  return import.meta.env.VITE_PAYMENTS_API !== 'false';
}

export function accountsApiEnabled(): boolean {
  return import.meta.env.VITE_ACCOUNTS_API !== 'false';
}

export class PaymentsApiError extends Error {
  readonly requestId?: string;
  readonly code?: string;

  constructor(
    message: string,
    readonly status: number,
    code?: string,
    requestId?: string,
  ) {
    super(message);
    this.name = 'PaymentsApiError';
    this.code = code;
    this.requestId = requestId;
  }
}

function toPayment(dto: PaymentDto): Payment {
  return {
    id: dto.id,
    invoiceId: dto.invoiceId,
    invoiceNumber: dto.invoiceNumber ?? undefined,
    userId: '',
    paymentMethod: dto.paymentMethod,
    amount: Number(dto.amount),
    paymentDate: dto.paymentDate,
    referenceNumber: dto.referenceNumber ?? undefined,
    notes: dto.notes ?? undefined,
    status: dto.status,
    reversalReason: dto.reversalReason,
    reversalDate: dto.reversalDate,
    reversedAt: dto.reversedAt,
    createdAt: dto.createdAt,
    updatedAt: dto.updatedAt,
  };
}

const ACCOUNT_TYPES: AccountType[] = ['bank', 'cash', 'credit_card', 'loan', 'custom'];

function toAccount(dto: AccountDto): Account {
  return {
    id: dto.id,
    name: dto.name,
    type: ACCOUNT_TYPES.includes(dto.type as AccountType) ? (dto.type as AccountType) : 'custom',
    currency: dto.currency,
    openingBalance: Number(dto.openingBalance),
    currentBalance: Number(dto.currentBalance),
    accountNumber: dto.accountNumber,
    accountClass: dto.accountClass,
    isActive: dto.isActive,
    createdAt: undefined,
    updatedAt: undefined,
  };
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    credentials: 'include',
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  if (response.status === 204) {
    return undefined as T;
  }
  if (!response.ok) {
    const failure = await readApiFailure(response);
    throw new PaymentsApiError(failure.message, failure.status, failure.code, failure.requestId);
  }
  return (await response.json()) as T;
}

export function toCreatePaymentRequest(payment: ClientPaymentRequest): CreatePaymentRequest {
  return {
    invoiceId: payment.invoiceId,
    paymentMethod: payment.paymentMethod,
    amount: String(payment.amount),
    paymentDate: payment.paymentDate,
    referenceNumber: payment.referenceNumber ?? null,
    notes: payment.notes ?? null,
    ...(payment.bankAccountId ? { bankAccountId: payment.bankAccountId } : {}),
    ...(payment.exchangeRateId ? { exchangeRateId: payment.exchangeRateId } : {}),
  };
}

export const paymentsApi = {
  async list(invoiceId?: string): Promise<Payment[]> {
    const query = invoiceId ? `?invoiceId=${encodeURIComponent(invoiceId)}` : '';
    const body = await request<{ payments: PaymentDto[] }>(`/api/payments${query}`);
    return body.payments.map(toPayment);
  },

  async get(id: string): Promise<Payment | null> {
    try {
      return toPayment(await request<PaymentDto>(`/api/payments/${id}`));
    } catch (error) {
      if (error instanceof PaymentsApiError && error.status === 404) return null;
      throw error;
    }
  },

  async create(input: CreatePaymentRequest, idempotencyKey?: string): Promise<Payment> {
    const body = createPaymentRequestSchema.parse(input);
    const response = await request<unknown>('/api/payments', { method: 'POST', body: JSON.stringify(body), ...(idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : {}) });
    return toPayment(paymentSchema.parse(response));
  },

  async reverse(id: string, input: ReversePaymentRequest): Promise<Payment> {
    return toPayment(
      await request<PaymentDto>(`/api/payments/${id}/reverse`, {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    );
  },
};

export const accountsApi = {
  async list(): Promise<Account[]> {
    const body = await request<{ accounts: AccountDto[] }>('/api/accounts');
    return body.accounts.map(toAccount);
  },

  async create(input: CreateAccountRequest, idempotencyKey?: string, expectedOrganisationId?: string): Promise<Account> {
    return toAccount(
      await request<AccountDto>('/api/accounts', {
        method: 'POST',
        headers: { ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}), ...(expectedOrganisationId ? { 'X-Expected-Organisation-ID': expectedOrganisationId } : {}) },
        body: JSON.stringify(input),
      }),
    );
  },

  async update(id: string, input: UpdateAccountRequest): Promise<Account> {
    return toAccount(
      await request<AccountDto>(`/api/accounts/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      }),
    );
  },

  async initialize(input: InitializeAccountsRequest = {}): Promise<Account[]> {
    const body = await request<{ accounts: AccountDto[] }>('/api/accounts/initialize', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return body.accounts.map(toAccount);
  },
};
