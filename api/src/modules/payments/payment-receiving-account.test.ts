import { invoiceSchema, paymentSchema } from '@ledgercraft/contracts';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { accounts, journalEntries, journalEntryLines } from '../../db/schema/accounts';
import { withTestDb } from '../../test/harness';
import { bankLedgerCode } from '../accounting/bank-ledger-class';
import { createAuth } from '../auth/auth';

const origin = { Origin: 'http://localhost:8080', 'Content-Type': 'application/json' };

async function company(app: ReturnType<typeof createApp>, name: string) {
  const signUp = await app.request('/api/auth/sign-up/email', {
    method: 'POST', headers: origin,
    body: JSON.stringify({ name, email: `${crypto.randomUUID()}@example.test`, password: 'password123' }),
  });
  const cookie = signUp.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ');
  const send = (method: string, path: string, body: unknown) => app.request(path, { method, headers: { ...origin, Cookie: cookie }, body: JSON.stringify(body) });
  const must = async (method: string, path: string, body: unknown) => {
    const response = await send(method, path, body);
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return response.json() as Promise<{ id: string }>;
  };
  await must('PUT', '/api/business-profile', { name, email: 'hello@example.test', country: 'NZ', defaultTaxRate: '15', invoiceNumberFormat: 'INV-{YYYY}-{SEQ}', invoiceNumberSequence: 0 });
  const customer = await must('POST', '/api/customers', { name: 'Harbour Cafe', email: 'cafe@example.test', country: 'NZ' });
  return {
    send,
    must,
    bank: (accountName: string, extra: Record<string, unknown> = {}) => must('POST', '/api/bank-accounts', { accountName, accountNumber: crypto.randomUUID(), bankName: 'Test', accountType: 'checking', currency: 'NZD', ...extra }),
    invoice: async () => invoiceSchema.parse(await must('POST', '/api/invoices', { customerId: customer.id, date: '2026-09-08', dueDate: '2026-10-08', taxInclusive: false, taxRate: '15', items: [{ description: 'Counter sale', quantity: '1', rate: '1000' }] })),
    pay: (invoiceId: string, extra: Record<string, unknown> = {}) => send('POST', '/api/payments', { invoiceId, paymentMethod: 'cash', amount: '1150.00', paymentDate: '2026-09-09', ...extra }),
  };
}

async function setup(run: (tools: { shop: Awaited<ReturnType<typeof company>>; other: () => ReturnType<typeof company>; posted: (referenceId: string, type?: string) => Promise<Array<{ account: string | null; debit: string; credit: string }>>; journalId: (paymentId: string) => Promise<string> }) => Promise<void>) {
  await withTestDb(async ({ db }) => {
    const app = createApp({ auth: createAuth(db), db, checkDatabase: async () => true });
    const posted = async (referenceId: string, type = 'invoice_payment') => db
      .select({ account: accounts.accountNumber, debit: journalEntryLines.debitAmount, credit: journalEntryLines.creditAmount })
      .from(journalEntryLines)
      .innerJoin(journalEntries, eq(journalEntries.id, journalEntryLines.journalEntryId))
      .innerJoin(accounts, eq(accounts.id, journalEntryLines.accountId))
      .where(and(eq(journalEntries.referenceType, type), eq(journalEntries.referenceId, referenceId)));
    const journalId = async (paymentId: string) => (await db.select({ id: journalEntries.id }).from(journalEntries).where(and(eq(journalEntries.referenceType, 'invoice_payment'), eq(journalEntries.referenceId, paymentId))))[0]!.id;
    await run({ shop: await company(app, 'Kauri Trade'), other: () => company(app, 'Other Shop'), posted, journalId });
  });
}
const moneyIn = (id: string) => ({ account: bankLedgerCode(id), debit: '1150.00', credit: '0.00' });
const moneyOut = (id: string) => ({ account: bankLedgerCode(id), debit: '0.00', credit: '1150.00' });

describe('the account an invoice payment is received into', () => {
  it('posts to the chosen account and reverses from the same one', () => setup(async ({ shop, posted, journalId }) => {
    const cheque = await shop.bank('Business Cheque');
    const counter = await shop.bank('Front counter');
    await shop.must('PUT', '/api/bank-default-account', { bankAccountId: cheque.id });
    const response = await shop.pay((await shop.invoice()).id, { bankAccountId: counter.id });
    expect(response.status).toBe(201);
    const payment = paymentSchema.parse(await response.json());
    expect(await posted(payment.id)).toContainEqual(moneyIn(counter.id));

    // The default is still the cheque account; the reversal must follow the payment.
    await shop.must('POST', `/api/payments/${payment.id}/reverse`, { reason: 'Entered twice', reversalDate: '2026-09-10' });
    expect(await posted(await journalId(payment.id), 'invoice_payment_reversal')).toContainEqual(moneyOut(counter.id));
  }));

  it('defaults cash to the till and other methods to the default account', () => setup(async ({ shop, posted }) => {
    const cheque = await shop.bank('Business Cheque');
    const till = await shop.bank('Shop Till');
    await shop.must('PUT', '/api/bank-default-account', { bankAccountId: cheque.id });
    const cash = paymentSchema.parse(await (await shop.pay((await shop.invoice()).id)).json());
    const transfer = paymentSchema.parse(await (await shop.pay((await shop.invoice()).id, { paymentMethod: 'bank_transfer' })).json());
    expect(await posted(cash.id)).toContainEqual(moneyIn(till.id));
    expect(await posted(transfer.id)).toContainEqual(moneyIn(cheque.id));
  }));

  it('refuses an account that is inactive, foreign or owned by another company, and records nothing', () => setup(async ({ shop, other }) => {
    await shop.bank('Business Cheque');
    const invoice = await shop.invoice();
    const inactive = await shop.bank('Old Till', { isActive: false });
    const usd = await shop.bank('US Dollars', { currency: 'USD' });
    const theirs = await (await other()).bank('Their Till');
    expect((await shop.pay(invoice.id, { bankAccountId: inactive.id })).status).toBe(422);
    expect((await shop.pay(invoice.id, { bankAccountId: usd.id })).status).toBe(422);
    expect((await shop.pay(invoice.id, { bankAccountId: theirs.id })).status).toBe(404);
    const after = invoiceSchema.parse(await (await shop.send('GET', `/api/invoices/${invoice.id}`, undefined)).json());
    expect(after.balanceDue).toBe('1150.00');
  }));
});
