import { expect, it, vi } from 'vitest';
import { createApp } from '../../app';
import { createDb } from '../../db/local';
import { getDatabaseUrl } from '../../env';
import { withTestDb } from '../../test/harness';
import { createAuth } from '../auth/auth';

// 9:30 am on 1 October in New Zealand, still 30 September in UTC. A UTC "today" lands in the
// previous day, month and GST period.
it('takes today from the business time zone, not UTC', async () => withTestDb(async () => {
  const { db, sql } = createDb(getDatabaseUrl());
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-09-30T20:30:00Z') });
  try {
    const app = createApp({ db, auth: createAuth(db) });
    const base = { Origin: 'http://localhost:8080', 'Content-Type': 'application/json' };
    const signup = await app.request('/api/auth/sign-up/email', { method: 'POST', headers: base, body: JSON.stringify({ name: 'Morning owner', email: `${crypto.randomUUID()}@example.test`, password: 'Local-Test123!' }) });
    const headers = { ...base, Cookie: signup.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ') };
    const send = async (method: string, path: string, body?: unknown) => {
      const response = await app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      const text = await response.text();
      expect(response.status, `${method} ${path}: ${text}`).toBeLessThan(300);
      return (text ? JSON.parse(text) : undefined) as { id: string; layout: { filters: unknown }; effectiveFrom: string; displayStatus: string };
    };

    // Dashboard and tax defaults.
    expect.soft((await send('GET', '/api/dashboard')).layout.filters).toMatchObject({ from: '2026-01-01', to: '2026-10-01' });
    expect.soft((await send('GET', '/api/tax-configurations')).effectiveFrom).toBe('2026-10-01');

    // A copied invoice is dated the day it is copied.
    const customer = await send('POST', '/api/customers', { name: 'Buyer', email: 'buyer@example.test' });
    const invoice = await send('POST', '/api/invoices', { customerId: customer.id, date: '2026-08-01', dueDate: '2026-08-20', currency: 'NZD', status: 'draft', taxInclusive: false, taxRate: '0', items: [{ description: 'Consulting', quantity: '1', rate: '100' }] });
    expect.soft(await send('POST', `/api/invoices/${invoice.id}/duplicate`)).toMatchObject({ date: '2026-10-01', dueDate: '2026-10-01' });

    // A bill due yesterday is overdue from midnight, not from 1 pm.
    const account = await send('POST', '/api/accounts', { name: 'Materials', type: 'expense', accountClass: 'expense', currency: 'NZD' });
    const vendor = await send('POST', '/api/vendors', { name: 'Harbour Supplies' });
    const bill = await send('POST', '/api/bills', { vendorId: vendor.id, issueDate: '2026-09-10', dueDate: '2026-09-30', taxInclusive: true, lines: [{ description: 'Paper', quantity: '1', unitPrice: '11.50', taxRate: '15', accountId: account.id }] });
    expect.soft((await send('POST', `/api/bills/${bill.id}/receive`)).displayStatus).toBe('overdue');

    // Deleting a bank entry posts its reversal today.
    const bank = await send('POST', '/api/bank-accounts', { accountName: 'Operating', accountNumber: '12-3456-7890123-00', bankName: 'Ledger Bank', accountType: 'checking', currency: 'NZD', openingBalance: '100.00' });
    const entry = await send('POST', '/api/bank-transactions', { bankAccountId: bank.id, transactionDate: '2026-09-20', description: 'Cash sale', amount: '25.00', type: 'credit' });
    await send('DELETE', `/api/bank-transactions/${entry.id}`);
    const reversals = await sql`SELECT entry_date FROM journal_entries WHERE reference_type = 'bank_transaction_reversal'`;
    expect.soft(reversals.map((row) => row.entry_date)).toEqual(['2026-10-01']);
  } finally {
    vi.useRealTimers();
    await sql.end({ timeout: 5 });
  }
}));
