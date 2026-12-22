import {
  invoiceImportExtractionDraftSchema,
  receiptScanResultSchema,
  type InvoiceImportExtractionDraft,
  type ReceiptScanResultDto,
  type ScanReceiptRequest,
} from '@ledgercraft/contracts';
import { z } from 'zod';
import { apiError } from '../../http-error';
import { moneyCents, multiplyMoney, percentageCents } from '../invoice-imports/draft-validation';
import { applyExtractionHeuristics } from '../invoice-imports/extraction/extraction-heuristics';
import { normalizeProviderPayload } from '../invoice-imports/extraction/provider-output-normalization';
import type { ExtractionContext, ExtractionFile, InvoiceImportExtractionProvider } from '../invoice-imports/extraction/types';
import { assertPdfWithinPageCap } from '../invoice-imports/invoice-import-validation';
import { decimal, roundMoney, type Decimal } from '../invoices/money';
import {
  abortableSleep,
  basePath,
  deadline,
  discardBody,
  isAbortError,
  parseServiceEndpoint,
  raceAbort,
  readJson,
  requiredSecret,
  retryAfterMs,
  validApiVersion,
} from './azure-http';
import type { ReceiptScanner } from './scanner';

export const AZURE_DOC_INTEL_DEFAULT_API_VERSION = '2024-11-30';
export const AZURE_DOC_INTEL_PROVIDER = 'azure-document-intelligence' as const;

const LABEL = 'Azure Document Intelligence';
const MAX_DOCUMENT_BYTES = 4 * 1024 * 1024;

export type AzureDocIntelEnv = {
  AZURE_DOC_INTEL_ENDPOINT?: string;
  AZURE_DOC_INTEL_API_KEY?: string;
  AZURE_DOC_INTEL_API_VERSION?: string;
};

export type AzureDocIntelConfig = {
  endpoint: URL;
  apiKey: string;
  apiVersion: string;
};

export type AzureDocIntelOptions = {
  fetchImpl?: typeof fetch;
  /** Overall budget for submit plus polling. */
  timeoutMs?: number;
  maxPollAttempts?: number;
  minPollIntervalMs?: number;
  maxPollIntervalMs?: number;
  signal?: AbortSignal;
};

type AnalyzeModel = 'prebuilt-receipt' | 'prebuilt-invoice';

type ErrorCodes = { error: string; limit: string; timeout: string; unreadable: string; unreadableStatus: 422 | 502 };

const RECEIPT_CODES: ErrorCodes = { error: 'AI_ERROR', limit: 'AI_RATE_LIMITED', timeout: 'AI_TIMEOUT', unreadable: 'INVALID_RECEIPT', unreadableStatus: 422 };
const INVOICE_CODES: ErrorCodes = { error: 'EXTRACTION_PROVIDER_ERROR', limit: 'EXTRACTION_PROVIDER_LIMIT', timeout: 'EXTRACTION_PROVIDER_TIMEOUT', unreadable: 'EXTRACTION_PROVIDER_ERROR', unreadableStatus: 502 };

/** Validates the Document Intelligence environment. Throws AiProviderConfigError naming variables only. */
export function azureDocIntelConfigFromEnv(env: AzureDocIntelEnv): AzureDocIntelConfig {
  const apiKey = requiredSecret(env.AZURE_DOC_INTEL_API_KEY, 'AZURE_DOC_INTEL_API_KEY');
  const endpoint = parseServiceEndpoint(env.AZURE_DOC_INTEL_ENDPOINT, 'AZURE_DOC_INTEL_ENDPOINT');
  const apiVersion = validApiVersion(env.AZURE_DOC_INTEL_API_VERSION, AZURE_DOC_INTEL_DEFAULT_API_VERSION, 'AZURE_DOC_INTEL_API_VERSION');
  return { endpoint, apiKey, apiVersion };
}

function serviceRoot(endpoint: URL): string {
  return `${endpoint.origin}${basePath(endpoint).replace(/\/documentintelligence$/i, '')}`;
}

export function azureDocIntelAnalyzeUrl(config: AzureDocIntelConfig, modelId: AnalyzeModel): string {
  return `${serviceRoot(config.endpoint)}/documentintelligence/documentModels/${modelId}:analyze?api-version=${encodeURIComponent(config.apiVersion)}`;
}

/**
 * The poll URL comes from an upstream header. The subscription key is sent to it,
 * so it must stay on the configured origin and the expected analyzeResults path.
 */
export function trustedOperationLocation(header: string | null, config: AzureDocIntelConfig, modelId: AnalyzeModel): URL | null {
  if (!header) return null;
  let url: URL;
  try {
    url = new URL(header);
  } catch {
    return null;
  }
  if (url.origin !== config.endpoint.origin || url.username || url.password || url.hash) return null;
  const prefix = `${basePath(new URL(serviceRoot(config.endpoint)))}/documentintelligence/documentModels/${modelId}/analyzeResults/`;
  if (!url.pathname.startsWith(prefix) || !/^[A-Za-z0-9-]{1,128}$/.test(url.pathname.slice(prefix.length))) return null;
  return url;
}

// ---------------------------------------------------------------------------
// Analyze result validation

type DiField = {
  type?: string;
  content?: string;
  confidence?: number;
  valueString?: string;
  valueDate?: string;
  valueNumber?: number;
  valueInteger?: number;
  valueCurrency?: { amount?: number; currencyCode?: string; currencySymbol?: string };
  valueArray?: DiField[];
  valueObject?: Record<string, DiField>;
};

const diFieldSchema: z.ZodType<DiField> = z.lazy(() => z.object({
  type: z.string().max(40).optional(),
  content: z.string().max(10_000).optional(),
  confidence: z.number().min(0).max(1).optional(),
  valueString: z.string().max(10_000).optional(),
  valueDate: z.string().max(40).optional(),
  valueNumber: z.number().finite().optional(),
  valueInteger: z.number().int().optional(),
  valueCurrency: z.object({
    amount: z.number().finite().optional(),
    currencyCode: z.string().max(10).optional(),
    currencySymbol: z.string().max(10).optional(),
  }).optional(),
  valueArray: z.array(diFieldSchema).max(200).optional(),
  valueObject: z.record(z.string().max(80), diFieldSchema).optional(),
}));

const analyzeOperationSchema = z.object({
  status: z.enum(['notStarted', 'running', 'succeeded', 'failed', 'canceled', 'cancelled']),
  analyzeResult: z.object({
    documents: z.array(z.object({
      docType: z.string().max(100).optional(),
      confidence: z.number().min(0).max(1).optional(),
      fields: z.record(z.string().max(80), diFieldSchema).default({}),
    })).max(20).optional(),
  }).optional(),
});

export type AnalyzedDocument = { docType?: string; confidence?: number; fields: Record<string, DiField> };

function sanitizedStatusError(status: number, codes: ErrorCodes) {
  if (status === 429) return apiError(429, codes.limit, `${LABEL} is rate limiting requests. Try again shortly.`);
  if (status === 401 || status === 403) return apiError(502, codes.error, `${LABEL} rejected the configured credentials.`);
  if (status === 400 || status === 415) return apiError(codes.unreadableStatus, codes.unreadable, `${LABEL} could not read this document.`);
  if (status >= 500) return apiError(502, codes.error, `${LABEL} is temporarily unavailable. Try again shortly.`);
  return apiError(502, codes.error, `${LABEL} rejected the request.`);
}

/** Submits a document and polls the operation until it finishes, fails, or runs out of budget. */
export async function analyzeWithAzureDocumentIntelligence(
  config: AzureDocIntelConfig,
  modelId: AnalyzeModel,
  base64Source: string,
  options: AzureDocIntelOptions = {},
  codes: ErrorCodes = INVOICE_CODES,
): Promise<AnalyzedDocument> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const maxPollAttempts = Math.max(1, Math.min(options.maxPollAttempts ?? 30, 120));
  const minInterval = Math.max(0, options.minPollIntervalMs ?? 1_000);
  const maxInterval = Math.max(minInterval, options.maxPollIntervalMs ?? 5_000);
  const call = deadline(options.timeoutMs ?? 60_000, options.signal);
  const timeout = () => apiError(504, codes.timeout, `${LABEL} took too long to analyse this document. Try again.`);
  const headers = { 'Ocp-Apim-Subscription-Key': config.apiKey };

  async function send(url: string, init: RequestInit): Promise<Response> {
    try {
      return await raceAbort(fetchImpl(url, { ...init, signal: call.signal }), call.signal);
    } catch (error) {
      if (call.signal.aborted || isAbortError(error)) throw timeout();
      throw apiError(502, codes.error, `${LABEL} could not be reached. Try again shortly.`);
    }
  }

  try {
    const submitted = await send(azureDocIntelAnalyzeUrl(config, modelId), {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ base64Source }),
    });
    discardBody(submitted);
    if (!submitted.ok) throw sanitizedStatusError(submitted.status, codes);
    const operation = trustedOperationLocation(submitted.headers.get('operation-location'), config, modelId);
    if (!operation) throw apiError(502, codes.error, `${LABEL} returned an untrusted or missing operation location.`);

    let wait = retryAfterMs(submitted.headers, minInterval, minInterval, maxInterval);
    for (let attempt = 0; attempt < maxPollAttempts; attempt += 1) {
      await abortableSleep(wait, call.signal).catch(() => { throw timeout(); });
      const polled = await send(operation.toString(), { method: 'GET', headers });
      if (!polled.ok) {
        discardBody(polled);
        if (polled.status === 429 || polled.status >= 500) {
          wait = retryAfterMs(polled.headers, maxInterval, minInterval, maxInterval);
          continue;
        }
        throw sanitizedStatusError(polled.status, codes);
      }
      const json = await readJson(polled, call.signal).catch(() => {
        throw call.signal.aborted ? timeout() : apiError(502, codes.error, `${LABEL} returned invalid structured data.`);
      });
      const parsed = analyzeOperationSchema.safeParse(json);
      if (!parsed.success) throw apiError(502, codes.error, `${LABEL} returned invalid structured data.`);
      const { status, analyzeResult } = parsed.data;
      if (status === 'succeeded') {
        const document = analyzeResult?.documents?.[0];
        if (!document) throw apiError(codes.unreadableStatus, codes.unreadable, `${LABEL} found no ${modelId === 'prebuilt-receipt' ? 'receipt' : 'invoice'} in this document.`);
        return document;
      }
      if (status === 'failed' || status === 'canceled' || status === 'cancelled') {
        throw apiError(codes.unreadableStatus, codes.unreadable, `${LABEL} could not analyse this document.`);
      }
      wait = retryAfterMs(polled.headers, minInterval, minInterval, maxInterval);
    }
    throw timeout();
  } finally {
    call.dispose();
  }
}

// ---------------------------------------------------------------------------
// Field helpers

function textOf(field: DiField | undefined, max: number): string | null {
  const value = (field?.valueString ?? field?.content)?.replace(/\s+/g, ' ').trim();
  return value ? value.slice(0, max) : null;
}

function dateOf(field: DiField | undefined): string | null {
  const value = field?.valueDate?.slice(0, 10);
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

function numberAsDecimal(value: number | undefined): Decimal | null {
  if (value === undefined || !Number.isFinite(value)) return null;
  try {
    return decimal(String(value));
  } catch {
    return null;
  }
}

/** Non-negative money in exact 2dp text, or null when missing, negative, or unreadable. */
function moneyOf(field: DiField | undefined): string | null {
  const amount = numberAsDecimal(field?.valueCurrency?.amount ?? field?.valueNumber);
  if (!amount || amount.compare(0) < 0) return null;
  return roundMoney(amount);
}

function currencyOf(...fields: Array<DiField | undefined>): string | null {
  for (const field of fields) {
    const code = field?.valueCurrency?.currencyCode?.trim().toUpperCase();
    if (code && /^[A-Z]{3}$/.test(code)) return code;
  }
  return null;
}

function plainDecimal(value: Decimal, places = 6): string {
  const fixed = value.toFixed(places);
  return fixed.includes('.') ? fixed.replace(/0+$/, '').replace(/\.$/, '') : fixed;
}

function quantityOf(field: DiField | undefined): string | null {
  const quantity = numberAsDecimal(field?.valueNumber ?? field?.valueInteger);
  if (!quantity || quantity.compare(0) <= 0) return null;
  const text = plainDecimal(quantity, 4);
  return text === '0' ? null : text;
}

function percentOf(field: DiField | undefined): string | null {
  const number = numberAsDecimal(field?.valueNumber);
  if (number) return number.compare(0) >= 0 && number.compare(100) <= 0 ? plainDecimal(number, 4) : null;
  const match = /(\d+(?:\.\d+)?)\s*%/.exec(field?.valueString ?? field?.content ?? '');
  return match ? plainDecimal(decimal(match[1]!), 4) : null;
}

function centsText(cents: bigint): string {
  const negative = cents < 0n;
  const absolute = negative ? -cents : cents;
  return `${negative ? '-' : ''}${absolute / 100n}.${String(absolute % 100n).padStart(2, '0')}`;
}

function withinCents(a: bigint, b: bigint, tolerance = 1n): boolean {
  const delta = a > b ? a - b : b - a;
  return delta <= tolerance;
}

function rowsOf(field: DiField | undefined): Array<Record<string, DiField>> {
  return (field?.valueArray ?? []).flatMap((row) => row.valueObject ? [row.valueObject] : []);
}

function confidenceOf(field: DiField | undefined, present: boolean): number {
  if (!present) return 0;
  return Math.min(1, Math.max(0.05, field?.confidence ?? 0.5));
}

function decodeBase64(payload: string): Uint8Array | null {
  if (!payload || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload)) return null;
  try {
    return Uint8Array.from(atob(payload), (character) => character.charCodeAt(0));
  } catch {
    return null;
  }
}

function base64Of(bytes: Uint8Array): string {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

// ---------------------------------------------------------------------------
// prebuilt-receipt -> ReceiptScanResultDto

/**
 * Maps a receipt with server-side arithmetic. Printed totals are kept as evidence;
 * missing totals are derived with exact decimal maths; any disagreement is noted
 * and caps confidence so the reviewer checks the figures.
 */
export function receiptFromAnalyzedDocument(document: AnalyzedDocument): ReceiptScanResultDto {
  const fields = document.fields;
  const items = rowsOf(fields.Items).flatMap((row) => {
    const description = textOf(row.Description ?? row.Name, 500);
    if (!description) return [];
    const quantity = quantityOf(row.Quantity) ?? '1';
    const unit = moneyOf(row.Price);
    const lineTotal = moneyOf(row.TotalPrice);
    if (unit) return [{ description, quantity, price: unit, lineCents: multiplyMoney(quantity, unit) }];
    if (!lineTotal) return [];
    const perUnit = decimal(lineTotal).div(quantity);
    const exact = perUnit.mul(100).denominator === 1n;
    return exact
      ? [{ description, quantity, price: roundMoney(perUnit), lineCents: moneyCents(lineTotal) }]
      : [{ description, quantity: '1', price: lineTotal, lineCents: moneyCents(lineTotal) }];
  });

  const printedSubtotal = moneyOf(fields.Subtotal);
  const printedTax = moneyOf(fields.TotalTax);
  const printedTotal = moneyOf(fields.Total);
  const notes: string[] = [];
  let consistent = true;

  const itemsCents = items.length ? items.reduce((sum, item) => sum + item.lineCents, 0n) : null;
  let subtotal = printedSubtotal ? moneyCents(printedSubtotal) : null;
  let tax = printedTax ? moneyCents(printedTax) : null;
  let total = printedTotal ? moneyCents(printedTotal) : null;

  if (subtotal == null && total != null && tax != null && total >= tax) {
    subtotal = total - tax;
    notes.push('Subtotal calculated from total minus tax.');
  }
  if (subtotal == null && itemsCents != null) {
    subtotal = itemsCents;
    notes.push('Subtotal calculated from line items.');
  }
  if (tax == null && total != null && subtotal != null && total >= subtotal && printedSubtotal) {
    tax = total - subtotal;
    notes.push('Tax calculated from total minus subtotal.');
  }
  if (total == null && subtotal != null && tax != null) {
    total = subtotal + tax;
    notes.push('Total calculated from subtotal plus tax.');
  }
  if (subtotal != null && tax != null && total != null && !withinCents(subtotal + tax, total)) {
    consistent = false;
    notes.push(`Check amounts: subtotal plus tax is ${centsText(subtotal + tax)}, but the total reads ${centsText(total)}.`);
  }
  if (itemsCents != null && printedSubtotal && !withinCents(itemsCents, moneyCents(printedSubtotal), BigInt(items.length))) {
    consistent = false;
    notes.push(`Check items: line items add to ${centsText(itemsCents)}, but the subtotal reads ${printedSubtotal}.`);
  }

  const receiptNumber = textOf(fields.ReceiptNumber ?? fields.TransactionId ?? fields.InvoiceId, 100);
  if (receiptNumber) notes.push(`Receipt number: ${receiptNumber}.`);
  const currency = currencyOf(fields.Total, fields.Subtotal, fields.TotalTax);
  if (currency) notes.push(`Currency: ${currency}.`);

  const base = Math.round((document.confidence ?? fields.Total?.confidence ?? 0.5) * 100);
  return receiptScanResultSchema.parse({
    merchantName: textOf(fields.MerchantName, 200),
    date: dateOf(fields.TransactionDate),
    total: total == null ? null : centsText(total),
    tax: tax == null ? null : centsText(tax),
    subtotal: subtotal == null ? null : centsText(subtotal),
    items: items.map(({ description, quantity, price }) => ({ description, quantity, price })),
    paymentMethod: null,
    suggestedCategory: null,
    confidence: Math.max(0, Math.min(consistent ? base : Math.min(base, 50), 100)),
    notes: notes.length ? notes.join(' ').slice(0, 1_000) : null,
    provider: AZURE_DOC_INTEL_PROVIDER,
  });
}

function receiptBase64(input: ScanReceiptRequest): string {
  const payload = input.imageBase64.replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
  const bytes = decodeBase64(payload);
  if (!bytes || bytes.length === 0) throw apiError(422, 'INVALID_RECEIPT', 'Choose a valid receipt image or PDF.');
  const isPdf = input.contentType === 'application/pdf' || input.imageBase64.startsWith('data:application/pdf;');
  if (isPdf) {
    if (bytes.length > 1_048_576 || new TextDecoder().decode(bytes.slice(0, 5)) !== '%PDF-') {
      throw apiError(422, 'INVALID_RECEIPT', 'Choose a valid PDF receipt up to 1 MiB.');
    }
    assertPdfWithinPageCap(bytes);
  }
  return payload;
}

export function createAzureDocumentIntelligenceReceiptScanner(env: AzureDocIntelEnv, options: AzureDocIntelOptions = {}): ReceiptScanner {
  const config = azureDocIntelConfigFromEnv(env);
  return {
    async scan(input) {
      const document = await analyzeWithAzureDocumentIntelligence(config, 'prebuilt-receipt', receiptBase64(input), options, RECEIPT_CODES);
      return receiptFromAnalyzedDocument(document);
    },
  };
}

// ---------------------------------------------------------------------------
// prebuilt-invoice -> InvoiceImportExtractionDraft

const STANDARD_RATE = '15';

function snapRate(rate: string): string {
  const value = decimal(rate);
  if (value.sub(STANDARD_RATE).abs().compare('0.05') <= 0) return STANDARD_RATE;
  if (value.abs().compare('0.05') <= 0) return '0';
  return rate;
}

/** GST rate from the printed tax amount: 15 or 0 only when the cents agree exactly (±1c). */
function rateFromTax(netCents: bigint, taxCents: bigint, tolerance = 1n): string | null {
  if (withinCents(taxCents, 0n, 0n)) return '0';
  if (withinCents(percentageCents(netCents, STANDARD_RATE), taxCents, tolerance)) return STANDARD_RATE;
  return null;
}

function labelled(value: number) {
  const clamped = Math.min(1, Math.max(0, value));
  return { value: clamped, label: clamped === 0 ? 'Missing' as const : clamped >= 0.85 ? 'High' as const : 'Check' as const };
}

type DraftLine = { description: string; quantity: string; unitPrice: string; amount: string; gstRate: string | null; taxCents: bigint | null; confidence: number };

/**
 * Maps an invoice with server-authoritative arithmetic using the import validator's
 * half-up cent helpers:
 * - line amount = quantity x unit price (a disagreeing printed amount lowers confidence);
 * - GST rates come from the printed rate or tax amount, snapped to NZ 15% / 0%, never invented;
 * - missing net/GST/total are derived; printed totals that disagree with the recomputation
 *   are kept as evidence with low confidence, so review raises a blocking totals issue.
 */
export function invoiceDraftFromAnalyzedDocument(document: AnalyzedDocument, context: ExtractionContext): InvoiceImportExtractionDraft {
  const fields = document.fields;
  const lines: DraftLine[] = rowsOf(fields.Items).flatMap((row, index) => {
    const quantityRead = quantityOf(row.Quantity);
    const quantity = quantityRead ?? '1';
    const unitRead = moneyOf(row.UnitPrice);
    const amountRead = moneyOf(row.Amount);
    if (!unitRead && !amountRead) return [];
    const description = textOf(row.Description, 500) ?? textOf(row.ProductCode, 500) ?? `Line ${index + 1}`;
    const unitPrice = unitRead ?? plainDecimal(decimal(amountRead!).div(quantity));
    const net = multiplyMoney(quantity, unitPrice);
    const amountAgrees = !amountRead || withinCents(moneyCents(amountRead), net);
    const printedRate = percentOf(row.TaxRate);
    const taxRead = moneyOf(row.Tax);
    const taxCents = taxRead ? moneyCents(taxRead) : null;
    const gstRate = printedRate ? snapRate(printedRate) : taxCents != null ? rateFromTax(net, taxCents) : null;
    const read = Math.min(confidenceOf(row.Amount ?? row.UnitPrice, true), document.confidence ?? 1);
    const confidence = amountAgrees && quantityRead && description ? read : Math.min(read, 0.5);
    return [{ description, quantity, unitPrice, amount: centsText(net), gstRate, taxCents, confidence }];
  });

  const netComputed = lines.reduce((sum, line) => sum + moneyCents(line.amount), 0n);
  const printedNet = moneyOf(fields.SubTotal);
  const printedGst = moneyOf(fields.TotalTax);
  const printedTotal = moneyOf(fields.InvoiceTotal);

  // Document-level GST fallback for lines without a printed rate or tax amount.
  const documentRate = (() => {
    const tolerance = BigInt(Math.max(1, lines.length));
    if (printedGst) return rateFromTax(netComputed, moneyCents(printedGst), tolerance);
    if (printedTotal) {
      const total = moneyCents(printedTotal);
      if (withinCents(total, netComputed, tolerance)) return '0';
      if (withinCents(total, netComputed + percentageCents(netComputed, STANDARD_RATE), tolerance)) return STANDARD_RATE;
    }
    return null;
  })();
  const resolvedLines = lines.map((line) => ({
    ...line,
    gstRate: line.gstRate ?? documentRate ?? '0',
    confidence: line.gstRate ?? documentRate ? line.confidence : Math.min(line.confidence, 0.4),
  }));
  const gstComputed = resolvedLines.reduce((sum, line) => sum + percentageCents(moneyCents(line.amount), line.gstRate), 0n);
  const totalComputed = netComputed + gstComputed;

  const settle = (printed: string | null, computed: bigint, field: DiField | undefined, tolerance: bigint) => {
    if (!printed) return { value: centsText(computed), confidence: lines.length ? 0.7 : 0 };
    const agrees = withinCents(moneyCents(printed), computed, tolerance);
    return { value: printed, confidence: agrees ? confidenceOf(field, true) : Math.min(confidenceOf(field, true), 0.5) };
  };
  const tolerance = BigInt(Math.max(1, lines.length));
  const net = settle(printedNet, netComputed, fields.SubTotal, 1n);
  const gst = settle(printedGst, gstComputed, fields.TotalTax, tolerance);
  const total = settle(printedTotal, totalComputed, fields.InvoiceTotal, tolerance);

  const issuerName = textOf(fields.VendorName, 200);
  const issuerGstNumber = textOf(fields.VendorTaxId, 40);
  const recipientName = textOf(fields.CustomerName, 200);
  const recipientGstNumber = textOf(fields.CustomerTaxId, 40);
  const documentNumber = textOf(fields.InvoiceId, 100);
  const issueDate = dateOf(fields.InvoiceDate);
  const dueDate = dateOf(fields.DueDate);
  const currency = currencyOf(fields.InvoiceTotal, fields.SubTotal, fields.TotalTax, fields.AmountDue);

  const raw = {
    issuerName, issuerGstNumber, recipientName, recipientGstNumber, documentNumber, issueDate, dueDate,
    currency: currency ?? 'NZD',
    lineItems: resolvedLines.map(({ description, quantity, unitPrice, amount, gstRate }) => ({ description, quantity, unitPrice, amount, gstRate })),
    net: net.value,
    gst: gst.value,
    total: total.value,
    suggestedDirection: null,
    suggestedDirectionReason: 'Azure Document Intelligence does not suggest a direction. Confirm the document type.',
    thirdPartyIssued: false,
    confidence: {
      issuerName: labelled(confidenceOf(fields.VendorName, Boolean(issuerName))),
      issuerGstNumber: labelled(confidenceOf(fields.VendorTaxId, Boolean(issuerGstNumber))),
      recipientName: labelled(confidenceOf(fields.CustomerName, Boolean(recipientName))),
      recipientGstNumber: labelled(confidenceOf(fields.CustomerTaxId, Boolean(recipientGstNumber))),
      documentNumber: labelled(confidenceOf(fields.InvoiceId, Boolean(documentNumber))),
      issueDate: labelled(confidenceOf(fields.InvoiceDate, Boolean(issueDate))),
      dueDate: labelled(confidenceOf(fields.DueDate, Boolean(dueDate))),
      currency: labelled(currency ? confidenceOf(fields.InvoiceTotal, true) : 0.6),
      lineItems: resolvedLines.map((line) => labelled(line.confidence)),
      net: labelled(net.confidence),
      gst: labelled(gst.confidence),
      total: labelled(total.confidence),
      suggestedDirection: labelled(0),
      thirdPartyIssued: labelled(0.5),
    },
  };

  const normalized = normalizeProviderPayload(raw);
  if (!normalized.success) throw apiError(502, INVOICE_CODES.error, `${LABEL} returned invalid structured data.`);
  const adjusted = applyExtractionHeuristics(normalized.data, context, { lineGstRatesRewritten: normalized.lineGstRatesRewritten });
  return invoiceImportExtractionDraftSchema.parse({ ...adjusted, provider: AZURE_DOC_INTEL_PROVIDER, mock: false });
}

const SUPPORTED_INVOICE_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/tiff', 'image/bmp', 'image/heif']);

export function createAzureDocumentIntelligenceExtractionProvider(env: AzureDocIntelEnv, options: AzureDocIntelOptions = {}): InvoiceImportExtractionProvider {
  const config = azureDocIntelConfigFromEnv(env);
  return {
    async extractDocument(file: ExtractionFile, context: ExtractionContext) {
      if (!SUPPORTED_INVOICE_TYPES.has(file.mimeType)) {
        throw apiError(415, 'UNSUPPORTED_MEDIA_TYPE', `${LABEL} supports PDF, JPEG, PNG, TIFF, BMP, and HEIF invoices.`);
      }
      if (file.bytes.length === 0 || file.bytes.length > MAX_DOCUMENT_BYTES) {
        throw apiError(413, 'FILE_TOO_LARGE', `${LABEL} accepts documents up to 4 MiB.`);
      }
      if (file.mimeType === 'application/pdf') assertPdfWithinPageCap(file.bytes);
      const document = await analyzeWithAzureDocumentIntelligence(config, 'prebuilt-invoice', base64Of(file.bytes), options, INVOICE_CODES);
      return invoiceDraftFromAnalyzedDocument(document, context);
    },
  };
}
