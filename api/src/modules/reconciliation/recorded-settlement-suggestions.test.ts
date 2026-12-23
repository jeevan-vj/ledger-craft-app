import { describe, expect, it } from 'vitest';
import type { BankTransactionDto, BankTransactionSuggestionResponse } from '@ledgercraft/contracts';
import { createApp } from '../../app';
import { withTestDb } from '../../test/harness';
import { createAuth } from '../auth/auth';
import { createLoggingInvoiceMailer } from '../invoices/mailer';

const headers = { Origin: 'http://localhost:8080', 'Content-Type': 'application/json' };

describe('recorded settlement suggestions', () => {
  it('ranks a recorded payment first, never re-offers an accepted one, and stays inside the organisation', async () => withTestDb(async ({ db }) => {
    const app = createApp({ auth: createAuth(db), db, invoiceMailer: { ...createLoggingInvoiceMailer(), availability: 'available' } });
    const signUp = async () => {
      const response = await app.request('/api/auth/sign-up/email', { method: 'POST', headers, body: JSON.stringify({ name: 'Owner', email: `${crypto.randomUUID()}@example.test`, password: 'Local-password123' }) });
      expect(response.status).toBe(200);
      const cookie = response.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ');
      return async <T = { id: string }>(path: string, method: string, body?: unknown, expected = 200) => {
        const result = await app.request(path, { method, headers: { ...headers, Cookie: cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
        const value = await result.json();
        expect(result.status, `${method} ${path}: ${JSON.stringify(value)}`).toBe(expected);
        return value as T;
      };
    };
    const setup = async () => {
      const request = await signUp();
      await request('/api/business-profile', 'PUT', { name: 'Suggestion Co', country: 'NZ', email: 'owner@example.test' });
      const bank = await request('/api/bank-accounts', 'POST', { accountName: 'Operating', accountNumber: crypto.randomUUID(), bankName: 'Test Bank', accountType: 'business', currency: 'NZD' }, 201);
      const importLine = async (description: string, amount = '50.00') => (await request<{ transactions: BankTransactionDto[] }>('/api/bank-transactions/import', 'POST', { bankAccountId: bank.id, transactions: [{ transactionDate: '2026-12-23', amount, type: 'credit', description }] }, 201)).transactions[0]!;
      const suggest = async (id: string) => (await request<BankTransactionSuggestionResponse>(`/api/bank-transactions/${id}/suggestions`, 'GET')).suggestions;
      return { request, importLine, suggest };
    };
    const owner = await setup();
    const customer = await owner.request('/api/customers', 'POST', { name: 'Harbour Cafe', email: 'buyer@example.test' }, 201);
    const invoice = await owner.request('/api/invoices', 'POST', { customerId: customer.id, date: '2026-12-23', dueDate: '2026-12-23', currency: 'NZD', taxInclusive: false, taxRate: '0', items: [{ description: 'Work', quantity: '1', rate: '100.00' }] }, 201);
    await owner.request(`/api/invoices/${invoice.id}/send`, 'POST', {});
    const recorded = await owner.request('/api/payments', 'POST', { invoiceId: invoice.id, paymentMethod: 'bank_transfer', amount: '50.00', paymentDate: '2026-12-23' }, 201);

    // The invoice still owes 50.00, so both score 100; the recorded payment must win.
    const first = await owner.importLine('First receipt');
    const ranked = await owner.suggest(first.id);
    expect(ranked.map(({ id, type, score }) => ({ id, type, score }))).toEqual([
      { id: recorded.id, type: 'payment', score: 100 },
      { id: invoice.id, type: 'invoice', score: 100 },
    ]);

    // A near amount cannot be matched to a recorded settlement.
    const near = await owner.importLine('Near receipt', '50.20');
    expect((await owner.suggest(near.id)).map((item) => item.type)).not.toContain('payment');

    // Accepting the invoice creates a payment that already belongs to that row.
    const accepted = await owner.request<{ paymentIds: string[] }>(`/api/bank-transactions/${first.id}/accept`, 'POST', { allocations: [{ documentType: 'invoice', documentId: invoice.id, amount: '50.00' }], splits: [] }, 201);
    expect(accepted.paymentIds).toHaveLength(1);
    const second = await owner.importLine('Second receipt');
    expect((await owner.suggest(second.id)).map((item) => item.id)).toEqual([recorded.id]);

    const outsider = await setup();
    const foreign = await outsider.importLine('First receipt');
    expect(await outsider.suggest(foreign.id)).toEqual([]);
  }));
});
