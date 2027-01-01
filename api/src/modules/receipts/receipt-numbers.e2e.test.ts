import { afterEach, expect, it, vi } from 'vitest';
import { createApp } from '../../app';
import { createDb } from '../../db/local';
import { getDatabaseUrl } from '../../env';
import { withTestDb } from '../../test/harness';
import { createAuth } from '../auth/auth';

afterEach(() => vi.useRealTimers());

it('numbers documents by the business month and never repeats a receipt number', async () => withTestDb(async () => {
  const { db, sql } = createDb(getDatabaseUrl());
  // 9:30 am on 1 January 2027 in New Zealand, still 31 December 2026 in UTC.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-31T20:30:00Z') });
  try {
    const app = createApp({ db, auth: createAuth(db) });
    const base = { Origin: 'http://localhost:8080', 'Content-Type': 'application/json' };
    const signUp = async () => {
      const response = await app.request('/api/auth/sign-up/email', { method: 'POST', headers: base, body: JSON.stringify({ name: 'Owner', email: `${crypto.randomUUID()}@example.test`, password: 'Local-Test123!' }) });
      const headers = { ...base, Cookie: response.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ') };
      const send = async (method: string, path: string, body?: unknown) => {
        const result = await app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
        const text = await result.text();
        expect(result.status, `${method} ${path}: ${text}`).toBeLessThan(300);
        return JSON.parse(text) as { id: string; invoiceNumber: string; quoteNumber: string; receiptNumber: string };
      };
      await send('PUT', '/api/business-profile', { name: 'Kauri Studio', email: 'hello@example.test', country: 'NZ', defaultTaxRate: '0', invoiceNumberFormat: 'INV-{YYYY}{MM}-{SEQ}', quoteNumberFormat: 'QUO-{YYYY}{MM}-{SEQ}' });
      const customer = await send('POST', '/api/customers', { name: 'Buyer', email: 'buyer@example.test' });
      const invoice = () => send('POST', '/api/invoices', { customerId: customer.id, date: '2027-01-01', dueDate: '2027-01-20', taxInclusive: false, taxRate: '0', items: [{ description: 'Work', quantity: '1', rate: '100' }] });
      const receipt = async () => {
        const payment = await send('POST', '/api/payments', { invoiceId: (await invoice()).id, paymentMethod: 'cash', amount: '100.00', paymentDate: '2027-01-01' });
        return (await send('POST', '/api/receipts', { paymentId: payment.id })).receiptNumber;
      };
      return { send, customer, invoice, receipt };
    };

    const owner = await signUp();
    // The previews match what is then saved.
    const nextInvoice = (await owner.send('GET', '/api/invoices/next-number')).invoiceNumber;
    expect.soft(nextInvoice).toMatch(/^INV-202701-/);
    expect.soft((await owner.invoice()).invoiceNumber).toBe(nextInvoice);
    const nextQuote = (await owner.send('GET', '/api/quotes/next-number')).quoteNumber;
    expect.soft(nextQuote).toMatch(/^QUO-202701-/);
    expect.soft((await owner.send('POST', '/api/quotes', { customerId: owner.customer.id, date: '2027-01-01', expiryDate: '2027-01-20', taxInclusive: false, items: [{ description: 'Work', quantity: '1', rate: '100' }] })).quoteNumber).toBe(nextQuote);

    expect.soft(await owner.receipt()).toBe('REC-202701-0001');
    expect.soft(await owner.receipt()).toBe('REC-202701-0002');

    // A number already issued for the month counts, whenever its row was created, and a gap is not refilled.
    await sql`UPDATE receipts SET receipt_number = 'REC-202701-0007', created_at = 0 WHERE receipt_number = 'REC-202701-0001'`;
    expect.soft(await owner.receipt()).toBe('REC-202701-0008');
    await sql`UPDATE receipts SET receipt_number = 'REC-202701-9999' WHERE receipt_number = 'REC-202701-0008'`;
    expect.soft(await owner.receipt()).toBe('REC-202701-10000');
    expect.soft(await owner.receipt()).toBe('REC-202701-10001');

    // Another business has its own sequence. The new month starts at local midnight.
    vi.setSystemTime(new Date('2027-01-31T10:59:00Z'));
    const other = await signUp();
    expect.soft(await other.receipt()).toBe('REC-202701-0001');
    vi.setSystemTime(new Date('2027-01-31T11:00:00Z'));
    expect.soft(await other.receipt()).toBe('REC-202702-0001');
  } finally {
    await sql.end({ timeout: 5 });
  }
}), 20_000);
