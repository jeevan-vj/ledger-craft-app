import { invoiceImportExtractionDraftSchema, receiptScanResultSchema } from '@ledgercraft/contracts';
import { HTTPException } from 'hono/http-exception';
import { describe, expect, it } from 'vitest';
import { recomputeAndValidateDraft } from '../invoice-imports/draft-validation';
import type { ExtractionFile } from '../invoice-imports/extraction/types';
import {
  azureDocIntelAnalyzeUrl,
  azureDocIntelConfigFromEnv,
  createAzureDocumentIntelligenceExtractionProvider,
  createAzureDocumentIntelligenceReceiptScanner,
  invoiceDraftFromAnalyzedDocument,
  trustedOperationLocation,
  type AnalyzedDocument,
  type AzureDocIntelOptions,
} from './azure-document-intelligence';

const SECRET = 'doc-intel-secret-key-do-not-leak';
const ORIGIN = 'https://kauri-docs.cognitiveservices.azure.com';
const ENV = { AZURE_DOC_INTEL_ENDPOINT: `${ORIGIN}/`, AZURE_DOC_INTEL_API_KEY: SECRET };
const FAST: AzureDocIntelOptions = { minPollIntervalMs: 0, maxPollIntervalMs: 5, maxPollAttempts: 5, timeoutMs: 2_000 };
const CONTEXT = { organisationName: 'Kauri Plumbing', gstNumber: '111-222-333' };

const operationUrl = (model: string) => `${ORIGIN}/documentintelligence/documentModels/${model}/analyzeResults/3f1c9a7e-0b2d-4c55-9e61-7a1d2b3c4d5e?api-version=2024-11-30`;

// Document Intelligence field builders.
const text = (value: string, confidence = 0.95) => ({ type: 'string', valueString: value, content: value, confidence });
const money = (amount: number, confidence = 0.97) => ({ type: 'currency', valueCurrency: { amount, currencyCode: 'NZD', currencySymbol: '$' }, content: `$${amount}`, confidence });
const date = (value: string) => ({ type: 'date', valueDate: value, content: value, confidence: 0.96 });
const number = (value: number) => ({ type: 'number', valueNumber: value, content: String(value), confidence: 0.9 });
const row = (fields: Record<string, unknown>) => ({ type: 'object', valueObject: fields });
const list = (...rows: unknown[]) => ({ type: 'array', valueArray: rows });
const analyzed = (fields: Record<string, unknown>, confidence?: number) => ({ confidence, fields }) as AnalyzedDocument;

function succeeded(fields: Record<string, unknown>, docType = 'invoice', confidence = 0.93) {
  return { status: 'succeeded', createdDateTime: '2026-11-02T00:00:00Z', analyzeResult: { apiVersion: '2024-11-30', modelId: 'x', content: 'ignored', documents: [{ docType, confidence, fields }] } };
}

type Recorded = { url: string; method: string; headers: Headers; body?: Record<string, unknown> };

function diFetch(model: string, polls: Array<unknown | Response>, submit?: Response) {
  const calls: Recorded[] = [];
  let poll = 0;
  const impl: typeof fetch = async (input, init) => {
    const method = init?.method ?? 'GET';
    calls.push({ url: String(input), method, headers: new Headers(init?.headers), body: init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : undefined });
    if (method === 'POST') return submit ?? new Response(null, { status: 202, headers: { 'operation-location': operationUrl(model), 'retry-after': '0' } });
    const next = polls[Math.min(poll++, polls.length - 1)];
    return next instanceof Response ? next : Response.json(next, { headers: { 'retry-after': '0' } });
  };
  return { impl, calls };
}

async function failure(work: Promise<unknown>) {
  const error = await work.then(() => undefined, (caught: unknown) => caught);
  expect(error).toBeInstanceOf(HTTPException);
  const http = error as HTTPException;
  const dump = `${http.message} ${JSON.stringify(http.cause)} ${http.stack ?? ''}`;
  expect(dump).not.toContain(SECRET);
  return { status: http.status, code: (http.cause as { code: string }).code, message: http.message, dump };
}

const RECEIPT_IMAGE = { imageBase64: 'data:image/png;base64,iVBORw0KGgo=', contentType: 'image/png' };

function pdfFile(): ExtractionFile {
  const bytes = new TextEncoder().encode('%PDF-1.4\n1 0 obj << /Type /Page >> endobj\n%%EOF');
  return { bytes, mimeType: 'application/pdf', filename: 'invoice.pdf', sha256: 'a'.repeat(64) };
}

const receiptFields = {
  MerchantName: text('Kiwi Hardware'),
  TransactionDate: date('2026-11-02'),
  Items: list(
    row({ Description: text('Hammer'), Quantity: number(2), Price: money(12.5), TotalPrice: money(25) }),
    row({ Description: text('Nails'), TotalPrice: money(5) }),
  ),
  Subtotal: money(30),
  TotalTax: money(4.5),
  Total: money(34.5),
};

const invoiceFields = {
  VendorName: text('Kiwi Supplies Ltd'),
  VendorTaxId: text('GST No. 123456789'),
  CustomerName: text('Kauri Plumbing'),
  InvoiceId: text('KSL-2026-1001'),
  InvoiceDate: date('2026-10-27'),
  DueDate: date('2026-11-10'),
  Items: list(
    row({ Description: text('Cleaning supplies'), Quantity: number(2), UnitPrice: money(50), Amount: money(100), TaxRate: text('15%') }),
    row({ Description: text('Delivery'), Quantity: number(1), UnitPrice: money(20), Amount: money(20), Tax: money(3) }),
  ),
  SubTotal: money(120),
  TotalTax: money(18),
  InvoiceTotal: money(138),
};

describe('Azure Document Intelligence configuration', () => {
  it('builds the analyze URL and accepts endpoints with a documentintelligence suffix', () => {
    expect(azureDocIntelAnalyzeUrl(azureDocIntelConfigFromEnv(ENV), 'prebuilt-receipt'))
      .toBe(`${ORIGIN}/documentintelligence/documentModels/prebuilt-receipt:analyze?api-version=2024-11-30`);
    expect(azureDocIntelAnalyzeUrl(azureDocIntelConfigFromEnv({ ...ENV, AZURE_DOC_INTEL_ENDPOINT: `${ORIGIN}/documentintelligence/`, AZURE_DOC_INTEL_API_VERSION: '2025-01-01-preview' }), 'prebuilt-invoice'))
      .toBe(`${ORIGIN}/documentintelligence/documentModels/prebuilt-invoice:analyze?api-version=2025-01-01-preview`);
    expect(azureDocIntelAnalyzeUrl(azureDocIntelConfigFromEnv({ ...ENV, AZURE_DOC_INTEL_ENDPOINT: 'http://127.0.0.1:5050' }), 'prebuilt-invoice'))
      .toBe('http://127.0.0.1:5050/documentintelligence/documentModels/prebuilt-invoice:analyze?api-version=2024-11-30');
  });

  it('names missing or unsafe variables without echoing secrets', () => {
    expect(() => azureDocIntelConfigFromEnv({ AZURE_DOC_INTEL_ENDPOINT: ORIGIN })).toThrow('AZURE_DOC_INTEL_API_KEY is required');
    expect(() => azureDocIntelConfigFromEnv({ AZURE_DOC_INTEL_API_KEY: SECRET })).toThrow('AZURE_DOC_INTEL_ENDPOINT is required');
    expect(() => azureDocIntelConfigFromEnv({ ...ENV, AZURE_DOC_INTEL_ENDPOINT: 'http://kauri-docs.cognitiveservices.azure.com' })).toThrow('must use https://');
    let message = '';
    try { azureDocIntelConfigFromEnv({ ...ENV, AZURE_DOC_INTEL_ENDPOINT: 'nope' }); } catch (error) { message = (error as Error).message; }
    expect(message).toBe('AZURE_DOC_INTEL_ENDPOINT must be a valid URL');
    expect(message).not.toContain(SECRET);
  });

  it('trusts only same-origin analyzeResults operation locations', () => {
    const config = azureDocIntelConfigFromEnv(ENV);
    expect(trustedOperationLocation(operationUrl('prebuilt-invoice'), config, 'prebuilt-invoice')?.toString()).toBe(operationUrl('prebuilt-invoice'));
    for (const location of [
      'https://evil.example.com/documentintelligence/documentModels/prebuilt-invoice/analyzeResults/abc',
      `https://kauri-docs.cognitiveservices.azure.com@evil.example.com/documentintelligence/documentModels/prebuilt-invoice/analyzeResults/abc`,
      `http://kauri-docs.cognitiveservices.azure.com/documentintelligence/documentModels/prebuilt-invoice/analyzeResults/abc`,
      `${ORIGIN}:8443/documentintelligence/documentModels/prebuilt-invoice/analyzeResults/abc`,
      `${ORIGIN}/admin/keys`,
      `${ORIGIN}/documentintelligence/documentModels/prebuilt-receipt/analyzeResults/abc`,
      `${ORIGIN}/documentintelligence/documentModels/prebuilt-invoice/analyzeResults/../../keys`,
      'not a url',
      null,
    ]) {
      expect(trustedOperationLocation(location, config, 'prebuilt-invoice')).toBeNull();
    }
  });
});

describe('Azure Document Intelligence prebuilt-receipt scanner', () => {
  it('submits, polls, and maps a receipt', async () => {
    const { impl, calls } = diFetch('prebuilt-receipt', [{ status: 'notStarted' }, { status: 'running' }, succeeded(receiptFields, 'receipt.retailMeal')]);
    const result = await createAzureDocumentIntelligenceReceiptScanner(ENV, { ...FAST, fetchImpl: impl }).scan(RECEIPT_IMAGE);
    expect(receiptScanResultSchema.parse(result)).toEqual({
      merchantName: 'Kiwi Hardware',
      date: '2026-11-02',
      total: '34.50',
      tax: '4.50',
      subtotal: '30.00',
      items: [{ description: 'Hammer', quantity: '2', price: '12.50' }, { description: 'Nails', quantity: '1', price: '5.00' }],
      paymentMethod: null,
      suggestedCategory: null,
      confidence: 93,
      notes: 'Currency: NZD.',
      provider: 'azure-document-intelligence',
    });
    expect(calls.map((call) => call.method)).toEqual(['POST', 'GET', 'GET', 'GET']);
    expect(calls[0]!.url).toBe(`${ORIGIN}/documentintelligence/documentModels/prebuilt-receipt:analyze?api-version=2024-11-30`);
    expect(calls[0]!.headers.get('ocp-apim-subscription-key')).toBe(SECRET);
    expect(calls[0]!.body).toEqual({ base64Source: 'iVBORw0KGgo=' });
    expect(calls.slice(1).every((call) => call.url === operationUrl('prebuilt-receipt') && call.headers.get('ocp-apim-subscription-key') === SECRET)).toBe(true);
  });

  it('derives a missing total with exact decimal arithmetic', async () => {
    const { Total: _total, ...fields } = receiptFields;
    const { impl } = diFetch('prebuilt-receipt', [succeeded(fields)]);
    const result = await createAzureDocumentIntelligenceReceiptScanner(ENV, { ...FAST, fetchImpl: impl }).scan(RECEIPT_IMAGE);
    expect(result).toMatchObject({ subtotal: '30.00', tax: '4.50', total: '34.50' });
    expect(result.notes).toContain('Total calculated from subtotal plus tax.');
  });

  it('derives tax from printed total and subtotal', async () => {
    const { TotalTax: _tax, ...fields } = receiptFields;
    const { impl } = diFetch('prebuilt-receipt', [succeeded(fields)]);
    const result = await createAzureDocumentIntelligenceReceiptScanner(ENV, { ...FAST, fetchImpl: impl }).scan(RECEIPT_IMAGE);
    expect(result).toMatchObject({ subtotal: '30.00', tax: '4.50', total: '34.50' });
  });

  it('flags model arithmetic that does not add up and caps confidence', async () => {
    const { impl } = diFetch('prebuilt-receipt', [succeeded({ ...receiptFields, Total: money(40.1), Subtotal: money(31) })]);
    const result = await createAzureDocumentIntelligenceReceiptScanner(ENV, { ...FAST, fetchImpl: impl }).scan(RECEIPT_IMAGE);
    expect(result.total).toBe('40.10');
    expect(result.confidence).toBeLessThanOrEqual(50);
    expect(result.notes).toContain('Check amounts: subtotal plus tax is 35.50, but the total reads 40.10.');
    expect(result.notes).toContain('Check items: line items add to 30.00, but the subtotal reads 31.00.');
  });

  it('rejects an invalid receipt payload before calling Azure', async () => {
    const { impl, calls } = diFetch('prebuilt-receipt', [succeeded(receiptFields)]);
    const scanner = createAzureDocumentIntelligenceReceiptScanner(ENV, { ...FAST, fetchImpl: impl });
    expect(await failure(scanner.scan({ imageBase64: 'not base64!!', contentType: 'image/png' }))).toMatchObject({ status: 422, code: 'INVALID_RECEIPT' });
    expect(await failure(scanner.scan({ imageBase64: btoa('hello'), contentType: 'application/pdf' }))).toMatchObject({ status: 422, code: 'INVALID_RECEIPT' });
    expect(calls).toHaveLength(0);
  });

  it('times out after the bounded number of polls', async () => {
    const { impl, calls } = diFetch('prebuilt-receipt', [{ status: 'running' }]);
    const error = await failure(createAzureDocumentIntelligenceReceiptScanner(ENV, { ...FAST, maxPollAttempts: 3, fetchImpl: impl }).scan(RECEIPT_IMAGE));
    expect(error).toMatchObject({ status: 504, code: 'AI_TIMEOUT' });
    expect(calls.filter((call) => call.method === 'GET')).toHaveLength(3);
  });

  it('reports a failed analysis as an unreadable receipt without upstream details', async () => {
    const { impl } = diFetch('prebuilt-receipt', [{ status: 'failed', error: { code: 'InvalidContent', message: `Corrupt file, key ${SECRET}` } }]);
    const error = await failure(createAzureDocumentIntelligenceReceiptScanner(ENV, { ...FAST, fetchImpl: impl }).scan(RECEIPT_IMAGE));
    expect(error).toMatchObject({ status: 422, code: 'INVALID_RECEIPT', message: 'Azure Document Intelligence could not analyse this document.' });
    expect(error.dump).not.toContain('Corrupt file');
  });
});

describe('Azure Document Intelligence prebuilt-invoice extraction', () => {
  it('submits, polls, and maps an invoice into a validated import draft', async () => {
    const { impl, calls } = diFetch('prebuilt-invoice', [{ status: 'running' }, succeeded(invoiceFields)]);
    const file = pdfFile();
    const draft = await createAzureDocumentIntelligenceExtractionProvider(ENV, { ...FAST, fetchImpl: impl }).extractDocument(file, CONTEXT);
    expect(invoiceImportExtractionDraftSchema.parse(draft)).toMatchObject({
      issuerName: 'Kiwi Supplies Ltd',
      issuerGstNumber: '123-456-789',
      recipientName: 'Kauri Plumbing',
      documentNumber: 'KSL-2026-1001',
      issueDate: '2026-10-27',
      dueDate: '2026-11-10',
      currency: 'NZD',
      lineItems: [
        { description: 'Cleaning supplies', quantity: '2', unitPrice: '50.00', amount: '100.00', gstRate: '15' },
        { description: 'Delivery', quantity: '1', unitPrice: '20.00', amount: '20.00', gstRate: '15' },
      ],
      net: '120.00',
      gst: '18.00',
      total: '138.00',
      suggestedDirection: 'PURCHASE',
      thirdPartyIssued: false,
      provider: 'azure-document-intelligence',
      mock: false,
    });
    expect(draft.confidence.total.label).toBe('High');
    expect(recomputeAndValidateDraft(draft).issues).toEqual([]);
    expect(calls[0]!.url).toBe(`${ORIGIN}/documentintelligence/documentModels/prebuilt-invoice:analyze?api-version=2024-11-30`);
    expect(calls[0]!.body).toEqual({ base64Source: Buffer.from(file.bytes).toString('base64') });
  });

  it('recomputes line amounts server-side and surfaces wrong document arithmetic for review', () => {
    const draft = invoiceDraftFromAnalyzedDocument(analyzed({
      ...invoiceFields,
      Items: list(row({ Description: text('Cleaning supplies'), Quantity: number(2), UnitPrice: money(50), Amount: money(110), TaxRate: text('15 %') })),
      SubTotal: money(110),
      TotalTax: money(16.5),
      InvoiceTotal: money(126.5),
    }, 0.95), CONTEXT);
    expect(draft.lineItems).toEqual([{ description: 'Cleaning supplies', quantity: '2', unitPrice: '50.00', amount: '100.00', gstRate: '15' }]);
    expect(draft.confidence.lineItems[0]!.label).toBe('Check');
    expect([draft.net, draft.gst, draft.total]).toEqual(['110.00', '16.50', '126.50']);
    expect([draft.confidence.net.label, draft.confidence.gst.label, draft.confidence.total.label]).toEqual(['Check', 'Check', 'Check']);
    const { computed, issues } = recomputeAndValidateDraft(draft);
    expect(computed).toEqual({ net: '100.00', gst: '15.00', total: '115.00' });
    expect(issues.filter((issue) => issue.code === 'totals_mismatch').map((issue) => issue.path)).toEqual(['net', 'gst', 'total']);
  });

  it('derives missing GST from the printed total without inventing a rate', () => {
    const { TotalTax: _tax, ...withoutTax } = invoiceFields;
    const draft = invoiceDraftFromAnalyzedDocument(analyzed({
      ...withoutTax,
      Items: list(row({ Description: text('Consulting'), Quantity: number(1), UnitPrice: money(200) })),
      SubTotal: money(200),
      InvoiceTotal: money(230),
    }, 0.9), CONTEXT);
    expect(draft.lineItems[0]).toMatchObject({ amount: '200.00', gstRate: '15' });
    expect([draft.net, draft.gst, draft.total]).toEqual(['200.00', '30.00', '230.00']);
    expect(draft.confidence.gst.label).toBe('Check');
    expect(recomputeAndValidateDraft(draft).issues).toEqual([]);
  });

  it('treats a line with a printed tax amount of zero as zero-rated and fills missing totals', () => {
    const draft = invoiceDraftFromAnalyzedDocument(analyzed({
      VendorName: text('Exporter Ltd'),
      InvoiceId: text('EX-1'),
      InvoiceDate: date('2026-10-01'),
      Items: list(row({ Description: text('Export freight'), Amount: money(80), Tax: money(0) })),
    }), CONTEXT);
    expect(draft.lineItems).toEqual([{ description: 'Export freight', quantity: '1', unitPrice: '80', amount: '80.00', gstRate: '0' }]);
    expect([draft.net, draft.gst, draft.total]).toEqual(['80.00', '0.00', '80.00']);
    expect(recomputeAndValidateDraft(draft).issues).toEqual([]);
  });

  it('marks unknown GST for review instead of guessing', () => {
    const draft = invoiceDraftFromAnalyzedDocument(analyzed({
      VendorName: text('Mystery Ltd'),
      Items: list(row({ Description: text('Widget'), UnitPrice: money(10) })),
    }), CONTEXT);
    expect(draft.lineItems[0]!.gstRate).toBe('0');
    expect(draft.confidence.lineItems[0]!.value).toBeLessThanOrEqual(0.4);
    expect(draft.confidence.documentNumber.label).toBe('Missing');
  });

  it('rejects an Operation-Location on another origin without sending the key there', async () => {
    const submit = new Response(null, { status: 202, headers: { 'operation-location': 'https://attacker.example.com/documentintelligence/documentModels/prebuilt-invoice/analyzeResults/abc' } });
    const { impl, calls } = diFetch('prebuilt-invoice', [succeeded(invoiceFields)], submit);
    const error = await failure(createAzureDocumentIntelligenceExtractionProvider(ENV, { ...FAST, fetchImpl: impl }).extractDocument(pdfFile(), CONTEXT));
    expect(error).toMatchObject({ status: 502, code: 'EXTRACTION_PROVIDER_ERROR', message: 'Azure Document Intelligence returned an untrusted or missing operation location.' });
    expect(calls).toHaveLength(1);
    expect(calls.some((call) => call.url.includes('attacker'))).toBe(false);
  });

  it('rejects a missing Operation-Location', async () => {
    const { impl, calls } = diFetch('prebuilt-invoice', [succeeded(invoiceFields)], new Response(null, { status: 202 }));
    expect(await failure(createAzureDocumentIntelligenceExtractionProvider(ENV, { ...FAST, fetchImpl: impl }).extractDocument(pdfFile(), CONTEXT)))
      .toMatchObject({ status: 502, code: 'EXTRACTION_PROVIDER_ERROR' });
    expect(calls).toHaveLength(1);
  });

  it.each([
    ['a field with the wrong type', succeeded({ InvoiceTotal: { type: 'currency', valueCurrency: { amount: 'lots' } } })],
    ['an unknown status', { status: 'exploded' }],
    ['a non-object body', ['succeeded']],
  ])('rejects a malformed analyze payload: %s', async (_, payload) => {
    const { impl } = diFetch('prebuilt-invoice', [payload]);
    expect(await failure(createAzureDocumentIntelligenceExtractionProvider(ENV, { ...FAST, fetchImpl: impl }).extractDocument(pdfFile(), CONTEXT)))
      .toMatchObject({ status: 502, code: 'EXTRACTION_PROVIDER_ERROR', message: 'Azure Document Intelligence returned invalid structured data.' });
  });

  it('rejects a non-JSON poll body', async () => {
    const { impl } = diFetch('prebuilt-invoice', [new Response(`<html>${SECRET}</html>`, { status: 200 })]);
    const error = await failure(createAzureDocumentIntelligenceExtractionProvider(ENV, { ...FAST, fetchImpl: impl }).extractDocument(pdfFile(), CONTEXT));
    expect(error).toMatchObject({ status: 502, code: 'EXTRACTION_PROVIDER_ERROR' });
  });

  it('rejects a succeeded result with no invoice', async () => {
    const { impl } = diFetch('prebuilt-invoice', [{ status: 'succeeded', analyzeResult: { documents: [] } }]);
    expect(await failure(createAzureDocumentIntelligenceExtractionProvider(ENV, { ...FAST, fetchImpl: impl }).extractDocument(pdfFile(), CONTEXT)))
      .toMatchObject({ status: 502, code: 'EXTRACTION_PROVIDER_ERROR', message: 'Azure Document Intelligence found no invoice in this document.' });
  });

  it('reports a failed analysis without upstream details', async () => {
    const { impl } = diFetch('prebuilt-invoice', [{ status: 'failed', error: { message: `internal ${SECRET}` } }]);
    const error = await failure(createAzureDocumentIntelligenceExtractionProvider(ENV, { ...FAST, fetchImpl: impl }).extractDocument(pdfFile(), CONTEXT));
    expect(error).toMatchObject({ status: 502, code: 'EXTRACTION_PROVIDER_ERROR', message: 'Azure Document Intelligence could not analyse this document.' });
  });

  it('times out on the overall budget even when a poll hangs', async () => {
    const impl: typeof fetch = async (_input, init) => (init?.method === 'POST'
      ? new Response(null, { status: 202, headers: { 'operation-location': operationUrl('prebuilt-invoice') } })
      : new Promise<Response>(() => undefined));
    const started = Date.now();
    const error = await failure(createAzureDocumentIntelligenceExtractionProvider(ENV, { ...FAST, timeoutMs: 40, fetchImpl: impl }).extractDocument(pdfFile(), CONTEXT));
    expect(error).toMatchObject({ status: 504, code: 'EXTRACTION_PROVIDER_TIMEOUT' });
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it('clamps Retry-After and keeps polling through a transient 503', async () => {
    const submit = new Response(null, { status: 202, headers: { 'operation-location': operationUrl('prebuilt-invoice'), 'retry-after': '120' } });
    const { impl, calls } = diFetch('prebuilt-invoice', [new Response('busy', { status: 503, headers: { 'retry-after': '60' } }), succeeded(invoiceFields)], submit);
    const started = Date.now();
    const draft = await createAzureDocumentIntelligenceExtractionProvider(ENV, { ...FAST, fetchImpl: impl }).extractDocument(pdfFile(), CONTEXT);
    expect(draft.total).toBe('138.00');
    expect(calls.filter((call) => call.method === 'GET')).toHaveLength(2);
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it('sanitizes credential and rate-limit failures', async () => {
    const denied = diFetch('prebuilt-invoice', [], new Response(JSON.stringify({ error: { message: `Access denied for key ${SECRET}` } }), { status: 401 }));
    expect(await failure(createAzureDocumentIntelligenceExtractionProvider(ENV, { ...FAST, fetchImpl: denied.impl }).extractDocument(pdfFile(), CONTEXT)))
      .toMatchObject({ status: 502, code: 'EXTRACTION_PROVIDER_ERROR', message: 'Azure Document Intelligence rejected the configured credentials.' });
    const limited = diFetch('prebuilt-invoice', [], new Response(SECRET, { status: 429 }));
    expect(await failure(createAzureDocumentIntelligenceExtractionProvider(ENV, { ...FAST, fetchImpl: limited.impl }).extractDocument(pdfFile(), CONTEXT)))
      .toMatchObject({ status: 429, code: 'EXTRACTION_PROVIDER_LIMIT' });
    const offline = (async () => { throw new TypeError(`getaddrinfo ENOTFOUND ${SECRET}`); }) as typeof fetch;
    expect(await failure(createAzureDocumentIntelligenceExtractionProvider(ENV, { ...FAST, fetchImpl: offline }).extractDocument(pdfFile(), CONTEXT)))
      .toMatchObject({ status: 502, code: 'EXTRACTION_PROVIDER_ERROR', message: 'Azure Document Intelligence could not be reached. Try again shortly.' });
  });

  it('rejects unsupported media types before calling Azure', async () => {
    const { impl, calls } = diFetch('prebuilt-invoice', [succeeded(invoiceFields)]);
    const file = { ...pdfFile(), mimeType: 'image/webp' };
    expect(await failure(createAzureDocumentIntelligenceExtractionProvider(ENV, { ...FAST, fetchImpl: impl }).extractDocument(file, CONTEXT)))
      .toMatchObject({ status: 415, code: 'UNSUPPORTED_MEDIA_TYPE' });
    expect(calls).toHaveLength(0);
  });
});
