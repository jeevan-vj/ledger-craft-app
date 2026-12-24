import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app';
import { withTestDb } from '../../test/harness';
import { createAuth } from '../auth/auth';
import { createBrowserRunPdfRenderer } from '../documents/pdf-renderer';
import { createResendInvoiceMailer } from '../invoices/resend';
import { createMemoryFileStorage } from '../storage/file-storage';

const headers = { Origin: 'http://localhost:8080', 'Content-Type': 'application/json' };
type Mail = { text: string; attachments?: Array<{ filename: string; content: string }> };

/** Every render differs, as real PDFs do. */
function renderer() {
  let count = 0;
  return vi.fn(async (_html: string) => new TextEncoder().encode(`%PDF-1.7 render ${++count}`));
}

async function withQuote(
  render: ReturnType<typeof renderer>,
  run: (tools: {
    send: (key?: string) => Promise<Response>;
    request: (path: string, method: string, body?: unknown) => Promise<Response>;
    quote: { id: string; quoteNumber: string };
    bodies: string[];
    provider: { status: number };
    storage: ReturnType<typeof createMemoryFileStorage>;
    puts: string[];
  }) => Promise<void>,
) {
  await withTestDb(async ({ db }) => {
    const bodies: string[] = [];
    const provider = { status: 200 };
    const puts: string[] = [];
    const storage = createMemoryFileStorage();
    const put = storage.put.bind(storage);
    storage.put = async (file) => { puts.push(file.key); await put(file); };
    const mailer = createResendInvoiceMailer({ apiKey: 're_test', from: 'EasyBizInvoice <invoices@example.test>',
      fetchImpl: (async (_url: string, init: RequestInit) => {
        bodies.push(String(init.body));
        return new Response('{"id":"mail-1"}', { status: provider.status });
      }) as unknown as typeof fetch });
    const app = createApp({ db, auth: createAuth(db), invoiceMailer: mailer, pdfRenderer: render, fileStorage: storage });
    const signup = await app.request('/api/auth/sign-up/email', { method: 'POST', headers,
      body: JSON.stringify({ name: 'PDF Owner', email: `quote-pdf-${crypto.randomUUID()}@example.test`, password: 'Local-mail-test-123!' }) });
    const owner = { ...headers, Cookie: signup.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ') };
    const request = async (path: string, method: string, body?: unknown) =>
      app.request(path, { method, headers: owner, ...(body ? { body: JSON.stringify(body) } : {}) });
    expect((await request('/api/business-profile', 'PUT', { name: 'Kauri <Plumbing>', country: 'NZ', email: 'owner@example.test', phone: '03 555 0199' })).status).toBe(200);
    const customer = await (await request('/api/customers', 'POST', { name: 'Harbour Cafe', email: 'buyer@example.test', address: '5 Buyer Road' })).json() as { id: string };
    const created = await request('/api/quotes', 'POST', { customerId: customer.id, date: '2026-12-23', expiryDate: '2099-01-31', items: [{ description: 'Consulting', quantity: '1', rate: '1450.00' }] });
    expect(created.status).toBe(201);
    const quote = await created.json() as { id: string; quoteNumber: string };
    const send = async (key?: string) => app.request(`/api/quotes/${quote.id}/send`, { method: 'POST', headers: { ...owner, ...(key ? { 'Idempotency-Key': key } : {}) }, body: '{}' });
    await run({ send, request, quote, bodies, provider, storage, puts });
  });
}

describe('quote email PDF', () => {
  it('attaches a PDF of the quote with business and customer details', async () => {
    const render = renderer();
    await withQuote(render, async ({ send, quote, bodies }) => {
      expect((await send()).status).toBe(200);
      const html = render.mock.calls[0][0];
      for (const text of ['Kauri &lt;Plumbing&gt;', '03 555 0199', 'Harbour Cafe', '5 Buyer Road', quote.quoteNumber, '$1,450.00']) expect(html).toContain(text);
      expect(html).not.toContain('>draft<');
      const mail = JSON.parse(bodies[0]) as Mail;
      expect(mail.attachments).toHaveLength(1);
      expect(mail.attachments![0].filename).toBe(`Quote-${quote.quoteNumber}.pdf`);
      expect(Buffer.from(mail.attachments![0].content, 'base64').toString()).toBe('%PDF-1.7 render 1');
      expect(mail.text).toContain('A PDF copy is attached.');
    });
  });

  it('sends identical bytes when the same attempt is retried, and renders again for a new one', async () => {
    const render = renderer();
    await withQuote(render, async ({ send, bodies, provider, storage, puts }) => {
      provider.status = 500;
      expect((await send('attempt-1')).status).toBe(502);
      provider.status = 200;
      expect((await send('attempt-1')).status).toBe(200);
      expect(bodies[1]).toBe(bodies[0]);
      expect(render).toHaveBeenCalledTimes(1);
      expect((await send('attempt-2')).status).toBe(200);
      expect(render).toHaveBeenCalledTimes(2);
      expect(await storage.head(puts[0])).toBeUndefined();
      expect(await storage.head(puts[1])).toBeDefined();
    });
  });

  it('still emails the link when the PDF fails, and keeps a retry of that attempt identical', async () => {
    const render = renderer();
    render.mockRejectedValueOnce(new Error('PDF rendering failed with status 429'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await withQuote(render, async ({ send, bodies }) => {
      const sent = await send('attempt-1');
      expect(sent.status).toBe(200);
      expect((await sent.json() as { status: string }).status).toBe('sent');
      const mail = JSON.parse(bodies[0]) as Mail;
      expect(mail.attachments).toBeUndefined();
      expect(mail.text).toContain('/shared/quote/');
      expect(mail.text).not.toContain('attached');
      expect((await send('attempt-1')).status).toBe(200);
      expect(bodies[1]).toBe(bodies[0]);
      expect(warn.mock.calls.flat().join()).toContain('quote_pdf_unavailable');
    });
    warn.mockRestore();
  });

  it('never reuses the PDF of an earlier draft, and removes it with the draft', async () => {
    const render = renderer();
    await withQuote(render, async ({ send, request, quote, bodies, provider, storage, puts }) => {
      provider.status = 500;
      expect((await send('attempt-1')).status).toBe(502);
      expect((await request(`/api/quotes/${quote.id}`, 'PATCH', { items: [{ description: 'Consulting', quantity: '1', rate: '2000.00' }] })).status).toBe(200);
      expect((await send('attempt-1')).status).toBe(502);
      expect(render).toHaveBeenCalledTimes(2);
      expect(render.mock.calls[1][0]).toContain('$2,000.00');
      expect((JSON.parse(bodies[1]) as Mail).attachments![0].content).not.toBe((JSON.parse(bodies[0]) as Mail).attachments![0].content);
      expect((await request(`/api/quotes/${quote.id}`, 'DELETE')).status).toBeLessThan(300);
      expect(await storage.head(puts[1])).toBeUndefined();
    });
  });
});

describe('Browser Run renderer', () => {
  it('prints A4 with scripts off and returns the PDF', async () => {
    const quickAction = vi.fn(async () => new Response('%PDF-1.7 ok'));
    const bytes = await createBrowserRunPdfRenderer({ quickAction })('<p>Hi</p>');
    expect(new TextDecoder().decode(bytes)).toBe('%PDF-1.7 ok');
    expect(quickAction).toHaveBeenCalledWith('pdf', expect.objectContaining({ html: '<p>Hi</p>', setJavaScriptEnabled: false, pdfOptions: expect.objectContaining({ format: 'a4', printBackground: true }) }));
  });

  it('rejects an error status, a non-PDF body and a render that never finishes', async () => {
    await expect(createBrowserRunPdfRenderer({ quickAction: async () => new Response('', { status: 429 }) })('')).rejects.toThrow('429');
    await expect(createBrowserRunPdfRenderer({ quickAction: async () => new Response('<html>') })('')).rejects.toThrow('something else');
    await expect(createBrowserRunPdfRenderer({ quickAction: () => new Promise<Response>(() => undefined) }, 10)('')).rejects.toThrow('timed out');
  });
});
