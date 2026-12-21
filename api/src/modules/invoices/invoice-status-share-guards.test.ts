import {
  errorEnvelopeSchema,
  invoiceSchema,
  invoiceShareListResponseSchema,
  publicSharedInvoiceSchema,
  shareInvoiceResponseSchema,
  type InvoiceDto,
} from '@ledgercraft/contracts';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { createDb } from '../../db/local';
import { getDatabaseUrl } from '../../env';
import { withTestDb } from '../../test/harness';
import { createAuth } from '../auth/auth';

type App = ReturnType<typeof createApp>;
type Sql = ReturnType<typeof createDb>['sql'];
const origin = { Origin: 'http://localhost:8080', 'Content-Type': 'application/json' };

async function call(app: App, headers: Record<string, string>, path: string, method: string, body?: unknown) {
  const response = await app.request(path, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await response.text();
  return { status: response.status, headers: response.headers, body: text ? JSON.parse(text) as Record<string, unknown> : {} };
}

async function ok(app: App, headers: Record<string, string>, path: string, method: string, body: unknown, status: number) {
  const result = await call(app, headers, path, method, body);
  expect(result.status, JSON.stringify(result.body)).toBe(status);
  return result.body;
}

async function scenario(run: (ctx: {
  app: App; sql: Sql; headers: Record<string, string>;
  newSentInvoice: () => Promise<InvoiceDto>;
  getInvoice: (id: string) => Promise<InvoiceDto>;
  pay: (invoiceId: string, amount: string) => Promise<void>;
  journalCount: (invoiceId: string) => Promise<number>;
}) => Promise<void>) {
  await withTestDb(async () => {
    const { db, sql } = createDb(getDatabaseUrl());
    try {
      const app = createApp({ auth: createAuth(db), db, checkDatabase: async () => true });
      const signup = await app.request('/api/auth/sign-up/email', {
        method: 'POST', headers: origin,
        body: JSON.stringify({ name: 'Status Guard Owner', email: `status-guard-${crypto.randomUUID()}@example.test`, password: 'Local-status-guard-2026!' }),
      });
      expect(signup.status).toBe(200);
      const headers = { ...origin, Cookie: signup.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ') };
      await ok(app, headers, '/api/business-profile', 'PUT', {
        name: 'Status Guard Limited', email: 'owner@status.example.test', country: 'NZ',
        gstRegistrationStatus: 'registered', taxId: '49091850', gstRegisteredFrom: '2020-01-01',
        gstAccountingBasis: 'payments', gstFilingFrequency: 'two_monthly', gstPeriodAnchor: 3, defaultTaxRate: '15',
      }, 200);
      const customer = await ok(app, headers, '/api/customers', 'POST', { name: 'Harbour Cafe', email: 'accounts@harbour.example.test' }, 201);
      await ok(app, headers, '/api/bank-accounts', 'POST', { accountName: 'Operating', accountNumber: '123', bankName: 'Test Bank', accountType: 'checking' }, 201);

      const getInvoice = async (id: string) => invoiceSchema.parse(await ok(app, headers, `/api/invoices/${id}`, 'GET', undefined, 200));
      const newSentInvoice = async () => {
        const draft = invoiceSchema.parse(await ok(app, headers, '/api/invoices', 'POST', {
          customerId: customer.id, date: '2026-04-01', dueDate: '2026-04-30', taxInclusive: false, taxRate: '15', currency: 'NZD',
          items: [{ description: 'Consulting', quantity: '1', rate: '1000' }],
        }, 201));
        return invoiceSchema.parse(await ok(app, headers, `/api/invoices/${draft.id}`, 'PATCH', { status: 'sent' }, 200));
      };
      const pay = async (invoiceId: string, amount: string) => {
        await ok(app, headers, '/api/payments', 'POST', { invoiceId, amount, paymentDate: '2026-04-05', paymentMethod: 'bank_transfer' }, 201);
      };
      const journalCount = async (invoiceId: string) => Number((await sql.unsafe(
        'SELECT count(*) AS count FROM journal_entries WHERE reference_id = ?', [invoiceId],
      ))[0]?.count ?? 0);
      await run({ app, sql, headers, newSentInvoice, getInvoice, pay, journalCount });
    } finally {
      await sql.end();
    }
  });
}

const money = (invoice: InvoiceDto) => ({
  status: invoice.status, paymentStatus: invoice.paymentStatus, total: invoice.total,
  totalPaid: invoice.totalPaid, balanceDue: invoice.balanceDue, totalCredited: invoice.totalCredited,
});

describe('invoice status transition guards', () => {
  it('rejects reverting sent, overdue, partially paid and paid invoices to draft and leaves money and journals intact', async () => {
    await scenario(async ({ app, headers, newSentInvoice, getInvoice, pay, journalCount }) => {
      const sent = await newSentInvoice();
      const overdue = await newSentInvoice();
      await ok(app, headers, `/api/invoices/${overdue.id}`, 'PATCH', { status: 'overdue' }, 200);
      const partial = await newSentInvoice();
      await pay(partial.id, '400.00');
      const paid = await newSentInvoice();
      await pay(paid.id, '1150.00');

      for (const id of [sent.id, overdue.id, partial.id, paid.id]) {
        const before = await getInvoice(id);
        const journalsBefore = await journalCount(id);
        const rejected = await call(app, headers, `/api/invoices/${id}`, 'PATCH', { status: 'draft' });
        expect(rejected.status, `${before.status} -> draft`).toBe(409);
        const envelope = errorEnvelopeSchema.parse(rejected.body);
        expect(envelope.error.code).toBe('INVOICE_STATUS_TRANSITION');
        expect(envelope.error.message).toMatch(/draft/i);
        expect(money(await getInvoice(id))).toEqual(money(before));
        expect(await journalCount(id)).toBe(journalsBefore);
      }
    });
  });

  it('rejects direct paid or partial status changes and never fabricates payment totals', async () => {
    await scenario(async ({ app, headers, newSentInvoice, getInvoice, pay, journalCount }) => {
      const partial = await newSentInvoice();
      await pay(partial.id, '400.00');
      const unpaid = await newSentInvoice();
      const draft = invoiceSchema.parse(await ok(app, headers, '/api/invoices', 'POST', {
        customerId: unpaid.customerId, date: '2026-04-01', dueDate: '2026-04-30', taxInclusive: false, taxRate: '15', currency: 'NZD',
        items: [{ description: 'Draft consulting', quantity: '1', rate: '100' }],
      }, 201));

      for (const id of [partial.id, unpaid.id, draft.id]) {
        const before = await getInvoice(id);
        const journalsBefore = await journalCount(id);
        const paidAttempt = await call(app, headers, `/api/invoices/${id}`, 'PATCH', { status: 'paid' });
        expect(paidAttempt.status, `${before.status} -> paid`).toBe(409);
        const envelope = errorEnvelopeSchema.parse(paidAttempt.body);
        expect(envelope.error.code).toBe('INVOICE_STATUS_TRANSITION');
        expect(envelope.error.message).toMatch(/payment/i);
        const partialAttempt = await call(app, headers, `/api/invoices/${id}`, 'PATCH', { status: 'partial' });
        expect([400, 409]).toContain(partialAttempt.status);
        expect(money(await getInvoice(id))).toEqual(money(before));
        expect(await journalCount(id)).toBe(journalsBefore);
      }
      expect(money(await getInvoice(partial.id))).toMatchObject({ totalPaid: '400.00', balanceDue: '750.00', paymentStatus: 'partially_paid' });
    });
  });

  it('keeps totalPaid and balanceDue when a partially paid invoice moves between sent and overdue', async () => {
    await scenario(async ({ app, headers, newSentInvoice, getInvoice, pay }) => {
      const invoice = await newSentInvoice();
      await pay(invoice.id, '400.00');
      const overdue = invoiceSchema.parse(await ok(app, headers, `/api/invoices/${invoice.id}`, 'PATCH', { status: 'overdue' }, 200));
      expect(money(overdue)).toMatchObject({ status: 'overdue', totalPaid: '400.00', balanceDue: '750.00', paymentStatus: 'partially_paid' });
      const back = invoiceSchema.parse(await ok(app, headers, `/api/invoices/${invoice.id}`, 'PATCH', { status: 'sent' }, 200));
      expect(money(back)).toMatchObject({ status: 'sent', totalPaid: '400.00', balanceDue: '750.00', paymentStatus: 'partially_paid' });
      expect(money(await getInvoice(invoice.id))).toMatchObject({ totalPaid: '400.00', balanceDue: '750.00' });
    });
  });

  it('keeps draft -> sent posting exactly one invoice journal', async () => {
    await scenario(async ({ newSentInvoice, journalCount }) => {
      const invoice = await newSentInvoice();
      expect(invoice).toMatchObject({ status: 'sent', totalPaid: '0.00', balanceDue: '1150.00' });
      expect(await journalCount(invoice.id)).toBe(1);
    });
  });
});

describe('public share links show live invoice state', () => {
  it('reflects partial and full payments recorded after the link was created', async () => {
    await scenario(async ({ app, headers, newSentInvoice, pay }) => {
      const invoice = await newSentInvoice();
      const share = shareInvoiceResponseSchema.parse(await ok(app, headers, `/api/invoices/${invoice.id}/share`, 'POST', { templateName: 'modern' }, 201));
      const initial = await app.request(`/api/public/invoices/${share.shareToken}`);
      expect(initial.status).toBe(200);
      const initialBody = publicSharedInvoiceSchema.parse(await initial.json());
      expect(initialBody.templateName).toBe('modern');
      expect(initialBody.invoice).toMatchObject({ status: 'sent', totalPaid: '0.00', balanceDue: '1150.00' });

      await pay(invoice.id, '400.00');
      const partial = publicSharedInvoiceSchema.parse(await (await app.request(`/api/public/invoices/${share.shareToken}`)).json());
      expect(partial.invoice).toMatchObject({ status: 'sent', paymentStatus: 'partially_paid', totalPaid: '400.00', balanceDue: '750.00' });

      await pay(invoice.id, '750.00');
      const paid = publicSharedInvoiceSchema.parse(await (await app.request(`/api/public/invoices/${share.shareToken}`)).json());
      expect(paid.invoice).toMatchObject({ status: 'paid', paymentStatus: 'paid', totalPaid: '1150.00', balanceDue: '0.00' });
      expect(paid.templateName).toBe('modern');
    });
  });

  it('serves the public invoice with no-store and no-referrer headers', async () => {
    await scenario(async ({ app, headers, newSentInvoice }) => {
      const invoice = await newSentInvoice();
      const share = shareInvoiceResponseSchema.parse(await ok(app, headers, `/api/invoices/${invoice.id}/share`, 'POST', {}, 201));
      const response = await app.request(`/api/public/invoices/${share.shareToken}`);
      expect(response.status).toBe(200);
      expect(response.headers.get('Cache-Control')).toContain('no-store');
      expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
    });
  });

  it('reflects credit notes applied after the link was created', async () => {
    await scenario(async ({ app, headers, newSentInvoice }) => {
      const invoice = await newSentInvoice();
      const share = shareInvoiceResponseSchema.parse(await ok(app, headers, `/api/invoices/${invoice.id}/share`, 'POST', { templateName: 'classic' }, 201));
      await ok(app, { ...headers, 'Idempotency-Key': crypto.randomUUID() }, '/api/credit-notes', 'POST', {
        invoiceId: invoice.id, issueDate: '2026-04-10', reason: 'Agreed consulting service reduction', taxInclusive: false, taxRate: '15',
        items: [{ description: 'Consulting credit', quantity: '1', rate: '200' }],
      }, 201);
      const credited = publicSharedInvoiceSchema.parse(await (await app.request(`/api/public/invoices/${share.shareToken}`)).json());
      expect(credited.invoice).toMatchObject({ total: '1150.00', totalCredited: '230.00', balanceDue: '920.00' });
    });
  });

  it('deactivates share links when the invoice is cancelled and returns 410 SHARE_INACTIVE immediately', async () => {
    await scenario(async ({ app, headers, newSentInvoice, sql }) => {
      const invoice = await newSentInvoice();
      const classic = shareInvoiceResponseSchema.parse(await ok(app, headers, `/api/invoices/${invoice.id}/share`, 'POST', { templateName: 'classic' }, 201));
      const modern = shareInvoiceResponseSchema.parse(await ok(app, headers, `/api/invoices/${invoice.id}/share`, 'POST', { templateName: 'modern' }, 201));
      expect((await app.request(`/api/public/invoices/${classic.shareToken}`)).status).toBe(200);

      await ok(app, headers, `/api/invoices/${invoice.id}/cancel`, 'POST', { reason: 'Customer withdrew' }, 200);
      for (const token of [classic.shareToken, modern.shareToken]) {
        const response = await app.request(`/api/public/invoices/${token}`);
        expect(response.status).toBe(410);
        expect(response.headers.get('Cache-Control')).toContain('no-store');
        const envelope = errorEnvelopeSchema.parse(await response.json());
        expect(envelope.error.code).toBe('SHARE_INACTIVE');
        expect(JSON.stringify(envelope)).not.toContain(invoice.id);
      }
      const rows = await sql.unsafe('SELECT is_active FROM shared_invoices WHERE original_invoice_id = ?', [invoice.id]);
      expect(rows.map((row) => Number(row.is_active))).toEqual([0, 0]);
      expect(invoiceShareListResponseSchema.parse(await ok(app, headers, `/api/invoices/${invoice.id}/shares`, 'GET', undefined, 200)).shares).toEqual([]);
    });
  });

  it('returns 410 SHARE_INACTIVE when an active share row points at a cancelled invoice', async () => {
    await scenario(async ({ app, headers, newSentInvoice, sql }) => {
      const invoice = await newSentInvoice();
      const share = shareInvoiceResponseSchema.parse(await ok(app, headers, `/api/invoices/${invoice.id}/share`, 'POST', { templateName: 'classic' }, 201));
      await ok(app, headers, `/api/invoices/${invoice.id}/cancel`, 'POST', { reason: 'Customer withdrew' }, 200);
      // A row reactivated by an older code path must still not expose a cancelled invoice.
      await sql.unsafe('UPDATE shared_invoices SET is_active = 1 WHERE share_token = ?', [share.shareToken]);
      const response = await app.request(`/api/public/invoices/${share.shareToken}`);
      expect(response.status).toBe(410);
      expect(errorEnvelopeSchema.parse(await response.json()).error.code).toBe('SHARE_INACTIVE');
    });
  });
});
