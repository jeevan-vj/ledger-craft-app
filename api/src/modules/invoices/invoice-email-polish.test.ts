import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app';
import { withTestDb } from '../../test/harness';
import { createAuth } from '../auth/auth';
import { createResendInvoiceMailer } from './resend';

const headers = { Origin: 'http://localhost:8080', 'Content-Type': 'application/json' };

type ResendCall = { key: string | undefined; body: Record<string, unknown> };

function resendSpy() {
  const calls: ResendCall[] = [];
  const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
    calls.push({
      key: (init?.headers as Record<string, string> | undefined)?.['Idempotency-Key'],
      body: JSON.parse(String(init?.body)) as Record<string, unknown>,
    });
    return new Response(JSON.stringify({ id: `provider-${calls.length}` }), { status: 200 });
  });
  const mailer = createResendInvoiceMailer({ apiKey: 're_test', from: 'EasyBizInvoice <invoices@example.test>', fetchImpl: fetchImpl as typeof fetch });
  return { calls, mailer };
}

async function company(app: ReturnType<typeof createApp>, profileEmail = 'owner@kauri.example') {
  const signup = await app.request('/api/auth/sign-up/email', { method: 'POST', headers,
    body: JSON.stringify({ name: 'Polish Owner', email: `polish-${crypto.randomUUID()}@example.test`, password: 'Local-mail-test-123!' }) });
  expect(signup.status).toBe(200);
  const owner = { ...headers, Cookie: signup.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ') };
  const profile = await app.request('/api/business-profile', { method: 'PUT', headers: owner,
    body: JSON.stringify({ name: 'Kauri Polish Limited', country: 'NZ', email: profileEmail }) });
  expect(profile.status).toBe(200);
  const customerResponse = await app.request('/api/customers', { method: 'POST', headers: owner,
    body: JSON.stringify({ name: 'Harbour Cafe', email: 'buyer@example.test' }) });
  expect(customerResponse.status).toBe(201);
  const customer = await customerResponse.json() as { id: string };
  const created = await app.request('/api/invoices', { method: 'POST', headers: owner,
    body: JSON.stringify({ customerId: customer.id, date: '2026-11-06', dueDate: '2026-12-06',
      currency: 'NZD', taxInclusive: false, taxRate: '15', items: [{ description: 'Consulting', quantity: '1', rate: '1000' }] }) });
  expect(created.status).toBe(201);
  return { owner, invoice: await created.json() as { id: string } };
}

const remindBody = JSON.stringify({ subject: 'Payment reminder', html: '<p>Please pay</p>' });

describe('manual invoice email delivery', () => {
  it('gives every manual send and reminder its own Resend idempotency key', async () => {
    await withTestDb(async ({ db }) => {
      const { calls, mailer } = resendSpy();
      const app = createApp({ db, auth: createAuth(db), invoiceMailer: mailer });
      const { owner, invoice } = await company(app);

      for (let attempt = 0; attempt < 2; attempt += 1) {
        const sent = await app.request(`/api/invoices/${invoice.id}/send`, { method: 'POST', headers: owner, body: '{}' });
        expect(sent.status).toBe(200);
      }
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const reminded = await app.request(`/api/invoices/${invoice.id}/remind`, { method: 'POST', headers: owner, body: remindBody });
        expect(reminded.status).toBe(200);
      }

      expect(calls).toHaveLength(4);
      const [sendA, sendB, remindA, remindB] = calls.map((call) => call.key);
      expect(sendA).toMatch(new RegExp(`^manual-invoice/${invoice.id}/`));
      expect(sendB).toMatch(new RegExp(`^manual-invoice/${invoice.id}/`));
      expect(sendA).not.toBe(sendB);
      expect(remindA).toMatch(new RegExp(`^manual-reminder/${invoice.id}/`));
      expect(remindB).toMatch(new RegExp(`^manual-reminder/${invoice.id}/`));
      expect(remindA).not.toBe(remindB);
      expect(new Set(calls.map((call) => call.key)).size).toBe(4);
      for (const key of calls.map((call) => call.key)) expect(key!.length).toBeLessThanOrEqual(256);
    });
  });

  it('reuses a client-supplied Idempotency-Key so a retried request is not delivered twice', async () => {
    await withTestDb(async ({ db }) => {
      const { calls, mailer } = resendSpy();
      const app = createApp({ db, auth: createAuth(db), invoiceMailer: mailer });
      const { owner, invoice } = await company(app);
      const retried = { ...owner, 'Idempotency-Key': 'client-attempt-1' };
      expect((await app.request(`/api/invoices/${invoice.id}/send`, { method: 'POST', headers: retried, body: '{}' })).status).toBe(200);
      expect((await app.request(`/api/invoices/${invoice.id}/send`, { method: 'POST', headers: retried, body: '{}' })).status).toBe(200);
      expect((await app.request(`/api/invoices/${invoice.id}/remind`, { method: 'POST', headers: retried, body: remindBody })).status).toBe(200);
      expect(calls[0].key).toMatch(new RegExp(`^manual-invoice/${invoice.id}/`));
      expect(calls[1].key).toBe(calls[0].key);
      expect(calls[2].key).toMatch(new RegExp(`^manual-reminder/${invoice.id}/`));
    });
  });

  it('sets reply_to to the business email on invoice and reminder emails', async () => {
    await withTestDb(async ({ db }) => {
      const { calls, mailer } = resendSpy();
      const app = createApp({ db, auth: createAuth(db), invoiceMailer: mailer });
      const { owner, invoice } = await company(app, 'accounts@kauri.example');
      expect((await app.request(`/api/invoices/${invoice.id}/send`, { method: 'POST', headers: owner, body: '{}' })).status).toBe(200);
      expect((await app.request(`/api/invoices/${invoice.id}/remind`, { method: 'POST', headers: owner, body: remindBody })).status).toBe(200);
      expect(calls.map((call) => call.body.reply_to)).toEqual(['accounts@kauri.example', 'accounts@kauri.example']);
    });
  });

  it('shares the chosen template when sending and reminding, defaulting to classic', async () => {
    await withTestDb(async ({ db }) => {
      const { calls, mailer } = resendSpy();
      const app = createApp({ db, auth: createAuth(db), invoiceMailer: mailer });
      const { owner, invoice } = await company(app);

      const modern = await app.request(`/api/invoices/${invoice.id}/send`, { method: 'POST', headers: owner, body: JSON.stringify({ templateName: 'modern' }) });
      expect(modern.status).toBe(200);
      const plain = await app.request(`/api/invoices/${invoice.id}/send`, { method: 'POST', headers: owner, body: '{}' });
      expect(plain.status).toBe(200);
      const reminder = await app.request(`/api/invoices/${invoice.id}/remind`, { method: 'POST', headers: owner,
        body: JSON.stringify({ subject: 'Payment reminder', html: '<p>Please pay</p>', templateName: 'modern' }) });
      expect(reminder.status).toBe(200);

      const shares = await (await app.request(`/api/invoices/${invoice.id}/shares`, { headers: owner })).json() as { shares: Array<{ shareToken: string; templateName: string }> };
      const tokenFor = (templateName: string) => shares.shares.find((share) => share.templateName === templateName)?.shareToken;
      expect(tokenFor('modern')).toBeTruthy();
      expect(tokenFor('classic')).toBeTruthy();
      const linkOf = (call: ResendCall) => String(call.body.text).match(/\/shared\/invoice\/(\S+)/)?.[1];
      expect(linkOf(calls[0])).toBe(encodeURIComponent(tokenFor('modern')!));
      expect(linkOf(calls[1])).toBe(encodeURIComponent(tokenFor('classic')!));
      expect(linkOf(calls[2])).toBe(encodeURIComponent(tokenFor('modern')!));
    });
  });
});
