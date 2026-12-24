import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app';
import { withTestDb } from '../../test/harness';
import { createAuth } from '../auth/auth';
import { createResendInvoiceMailer } from '../invoices/resend';

const headers = { Origin: 'http://localhost:8080', 'Content-Type': 'application/json' };

type ResendCall = { key: string | undefined; body: string };

/** Mimics Resend: a key reused within 24h with a different payload is rejected (409 invalid_idempotent_request). */
function resendSpy() {
  const calls: ResendCall[] = [];
  const seen = new Map<string, string>();
  const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
    const key = (init?.headers as Record<string, string> | undefined)?.['Idempotency-Key'];
    const body = String(init?.body);
    calls.push({ key, body });
    if (key && seen.has(key)) {
      if (seen.get(key) !== body) return new Response(JSON.stringify({ name: 'invalid_idempotent_request' }), { status: 409 });
      return new Response(JSON.stringify({ id: 'provider-replay' }), { status: 200 });
    }
    if (key) seen.set(key, body);
    return new Response(JSON.stringify({ id: `provider-${calls.length}` }), { status: 200 });
  });
  const mailer = createResendInvoiceMailer({ apiKey: 're_test', from: 'EasyBizInvoice <invoices@example.test>', fetchImpl: fetchImpl as typeof fetch });
  return { calls, mailer };
}

async function setup(app: ReturnType<typeof createApp>) {
  const signup = await app.request('/api/auth/sign-up/email', { method: 'POST', headers,
    body: JSON.stringify({ name: 'Quote Owner', email: `quote-resend-${crypto.randomUUID()}@example.test`, password: 'Local-mail-test-123!' }) });
  expect(signup.status).toBe(200);
  const owner = { ...headers, Cookie: signup.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ') };
  expect((await app.request('/api/business-profile', { method: 'PUT', headers: owner,
    body: JSON.stringify({ name: 'Quote Resend Limited', country: 'NZ', email: 'owner@example.test' }) })).status).toBe(200);
  const customerResponse = await app.request('/api/customers', { method: 'POST', headers: owner,
    body: JSON.stringify({ name: 'Harbour Cafe', email: 'buyer@example.test' }) });
  expect(customerResponse.status).toBe(201);
  const customer = await customerResponse.json() as { id: string };
  const created = await app.request('/api/quotes', { method: 'POST', headers: owner,
    body: JSON.stringify({ customerId: customer.id, date: '2026-12-23', expiryDate: '2099-01-31', items: [{ description: 'Consulting', quantity: '1', rate: '66.66' }] }) });
  expect(created.status).toBe(201);
  return { owner, quote: await created.json() as { id: string; status: string } };
}

describe('quote re-send', () => {
  it('re-sends an already-sent quote with a fresh Resend idempotency key', async () => {
    await withTestDb(async ({ db }) => {
      const { calls, mailer } = resendSpy();
      const app = createApp({ db, auth: createAuth(db), invoiceMailer: mailer });
      const { owner, quote } = await setup(app);
      const first = await app.request(`/api/quotes/${quote.id}/send`, { method: 'POST', headers: owner, body: '{}' });
      expect(first.status).toBe(200);
      const second = await app.request(`/api/quotes/${quote.id}/send`, { method: 'POST', headers: owner, body: '{}' });
      expect(second.status, await second.clone().text()).toBe(200);
      expect((await second.json() as { status: string }).status).toBe('sent');
      expect(calls).toHaveLength(2);
      expect(calls[0].key).toBeTruthy();
      expect(calls[1].key).not.toBe(calls[0].key);
    });
  });

  it('reuses a client-supplied Idempotency-Key so a retried quote send is not delivered twice', async () => {
    await withTestDb(async ({ db }) => {
      const { calls, mailer } = resendSpy();
      const app = createApp({ db, auth: createAuth(db), invoiceMailer: mailer });
      const { owner, quote } = await setup(app);
      const retried = { ...owner, 'Idempotency-Key': 'client-quote-attempt-1' };
      expect((await app.request(`/api/quotes/${quote.id}/send`, { method: 'POST', headers: retried, body: '{}' })).status).toBe(200);
      expect((await app.request(`/api/quotes/${quote.id}/send`, { method: 'POST', headers: retried, body: '{}' })).status).toBe(200);
      expect(calls).toHaveLength(2);
      expect(calls[0].key).toMatch(new RegExp(`^manual-quote/${quote.id}/`));
      expect(calls[1].key).toBe(calls[0].key);
      // A different client key is a new deliberate send.
      expect((await app.request(`/api/quotes/${quote.id}/send`, { method: 'POST', headers: { ...owner, 'Idempotency-Key': 'client-quote-attempt-2' }, body: '{}' })).status).toBe(200);
      expect(calls[2].key).not.toBe(calls[0].key);
    });
  });

  it('emails quote wording, a personal message, the quote currency and a business reply address', async () => {
    await withTestDb(async ({ db }) => {
      const { calls, mailer } = resendSpy();
      const app = createApp({ db, auth: createAuth(db), invoiceMailer: mailer });
      const { owner, quote } = await setup(app);
      expect((await app.request(`/api/quotes/${quote.id}`, { method: 'PATCH', headers: owner,
        body: JSON.stringify({ kind: 'estimate', currency: 'AUD' }) })).status).toBe(200);
      const sent = await app.request(`/api/quotes/${quote.id}/send`, { method: 'POST', headers: owner,
        body: JSON.stringify({ to: ['site@example.test'], message: 'Kia ora,\nThanks for <b>meeting</b> us.' }) });
      expect(sent.status, await sent.clone().text()).toBe(200);
      const mail = JSON.parse(calls[0].body) as { to: string[]; subject: string; text: string; html: string; reply_to?: string };
      expect(mail.to).toEqual(['site@example.test']);
      expect(mail.reply_to).toBe('owner@example.test');
      expect(mail.subject).toMatch(/^Estimate \S+ from Quote Resend Limited$/);
      expect(mail.text).toContain('Total: AUD ');
      expect(mail.text).not.toContain('Amount due');
      expect(mail.text).toContain('Kia ora,\nThanks for <b>meeting</b> us.');
      expect(mail.html).toContain('Kia ora,<br>Thanks for &lt;b&gt;meeting&lt;/b&gt; us.');
      expect(mail.html).toMatch(/<a href="https:\/\/[^"]+\/shared\/quote\/[^"]+"/);
    });
  });

  it('keeps a draft when the provider rejects the email, and revokes that link once the draft is edited', async () => {
    await withTestDb(async ({ db }) => {
      const bodies: string[] = [];
      let accept = false;
      const mailer = createResendInvoiceMailer({ apiKey: 're_test', from: 'EasyBizInvoice <invoices@example.test>',
        fetchImpl: (async (_url: string, init: RequestInit) => {
          bodies.push(String(init.body));
          return accept ? new Response('{"id":"mail-1"}', { status: 200 }) : new Response('{}', { status: 500 });
        }) as unknown as typeof fetch });
      const app = createApp({ db, auth: createAuth(db), invoiceMailer: mailer });
      const { owner, quote } = await setup(app);
      const send = () => app.request(`/api/quotes/${quote.id}/send`, { method: 'POST', headers: { ...owner, 'Idempotency-Key': 'one-attempt' }, body: '{}' });
      const read = async () => await (await app.request(`/api/quotes/${quote.id}`, { headers: owner })).json() as { status: string; sentAt: string | null };
      expect((await send()).status).toBe(502);
      expect(await read()).toMatchObject({ status: 'draft', sentAt: null });
      const failedToken = /shared\/quote\/([\w%-]+)/.exec(bodies[0])![1];

      expect((await app.request(`/api/quotes/${quote.id}`, { method: 'PATCH', headers: owner, body: JSON.stringify({ notes: 'New scope' }) })).status).toBe(200);
      expect((await app.request(`/api/public/quotes/${failedToken}`)).status).toBe(410);

      accept = true;
      expect((await send()).status).toBe(200);
      expect((await read()).status).toBe('sent');
      expect(bodies[1]).not.toContain(failedToken);
    });
  });

  it('returns the customer contact details used on the quote document', async () => {
    await withTestDb(async ({ db }) => {
      const app = createApp({ db, auth: createAuth(db), invoiceMailer: resendSpy().mailer });
      const { owner, quote } = await setup(app);
      const body = await (await app.request(`/api/quotes/${quote.id}`, { headers: owner })).json() as { customerDetails: unknown };
      expect(body.customerDetails).toMatchObject({ name: 'Harbour Cafe', email: 'buyer@example.test' });
    });
  });
});
