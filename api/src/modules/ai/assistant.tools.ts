import { assistantProposalSchema, type AssistantPart, type AssistantProposal } from '@ledgercraft/contracts';
import { z } from 'zod';
import type { Database } from '../../db/client';
import { organisationLocalizationSettings } from '../../db/schema/currency';
import { eq } from 'drizzle-orm';
import { DEFAULT_ORGANISATION_TIMEZONE, localDateIn } from '../accounting/organisation-date';
import * as customersRepo from '../customers/customers.repository';
import * as itemsRepo from '../items/items.repository';
import * as invoicesRepo from '../invoices/invoices.repository';
import * as profileRepo from '../business-profile/business-profile.repository';
import { decimal, roundMoney } from '../invoices/money';
import { resolveDocumentCurrency } from '../currency/currency.service';
import type { AssistantToolCall, AssistantToolDefinition } from './assistant.config';
import { resolveRelativeDate } from './assistant.dates';
import { pricedTotals } from './assistant.proposal';
import { FINANCIAL_REPORT_TOOL_PARAMETERS, financialReportTool } from './assistant.reports';

const decimalText = z.preprocess((value) => (
  typeof value === 'number' && Number.isFinite(value) ? String(value) : value
), z.string().regex(/^\d+(\.\d+)?$/));
const taxFlag = z.preprocess((value) => {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return value;
}, z.boolean());
/** An empty query lists the first few records so the owner can pick by tapping. */
const querySchema = z.object({ query: z.string().trim().max(80).default('') });
const lineSchema = z.object({
  description: z.string().trim().min(1).max(200),
  quantity: decimalText,
  itemId: z.string().uuid().optional(),
  itemQuery: z.string().trim().min(1).max(80).optional(),
  rate: decimalText.optional(),
});
const prepareSchema = z.object({
  customerId: z.string().uuid().optional(),
  customerQuery: z.string().trim().min(1).max(80).optional(),
  dueDate: z.string().trim().min(1).max(40).optional(),
  taxInclusive: taxFlag.optional(),
  notes: z.string().max(1000).optional(),
  lines: z.array(lineSchema).min(1).max(20),
});
const invoiceLineParameters = {
  type: 'object',
  properties: {
    description: { type: 'string' },
    quantity: { type: 'string', description: 'Decimal text, for example 3 or 1.5.' },
    rate: { type: 'string', description: 'Unit price the user stated, as decimal text. It overrides the catalogue price. Omit it when the user gave no price, and the matched item\'s saved price is used.' },
    itemQuery: { type: 'string' },
    itemId: { type: 'string' },
  },
  required: ['description', 'quantity'],
  additionalProperties: false,
};

export const ASSISTANT_TOOL_DEFINITIONS: readonly AssistantToolDefinition[] = [
  {
    name: 'search_customers',
    description: 'Find customers in this business by name. Pass an empty query to show the owner a customer picker.',
    parameters: { type: 'object', properties: { query: { type: 'string', description: 'Part of the customer name, or "" to list customers.' } }, additionalProperties: false },
  },
  {
    name: 'search_catalogue',
    description: 'Find catalogue items and their saved prices. Pass an empty query to show the owner an item picker. Do not invent a price.',
    parameters: { type: 'object', properties: { query: { type: 'string', description: 'Part of the item name, or "" to list items.' } }, additionalProperties: false },
  },
  {
    name: 'prepare_invoice_proposal',
    description: 'Call this to prepare an invoice. Include every line the user stated. Quantity and rate are decimal strings. taxInclusive is false for plus GST and true when the price includes GST. This does not save or send.',
    parameters: {
      type: 'object',
      properties: {
        customerQuery: { type: 'string', description: 'Customer name when the id is not known.' },
        customerId: { type: 'string', description: 'Customer id from an earlier search or quick pick.' },
        dueDate: { type: 'string', description: 'Due date as YYYY-MM-DD or a phrase such as Friday.' },
        taxInclusive: { type: 'boolean', description: 'True when the price includes GST. False when the price is plus GST.' },
        notes: { type: 'string' },
        lines: { type: 'array', description: 'One entry for each line the user asked for.', items: invoiceLineParameters },
      },
      required: ['lines'],
      additionalProperties: false,
    },
  },
  { name: 'list_outstanding', description: 'Read outstanding invoice balances for this business, overdue first. This does not change records.', parameters: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'get_business_summary', description: 'Read a summary of money owed, overdue balances, drafts, and sent and paid invoices for this business. This does not change records.', parameters: { type: 'object', properties: {}, additionalProperties: false } },
  {
    name: 'get_financial_report',
    description: 'Read a server-computed financial report: profit_loss (income, expenses, net profit), gst_summary (GST return figures), balance_sheet, cash_flow, aged_receivables, aged_payables, trial_balance, or overview. Figures are final; never calculate or change them. This does not change records.',
    parameters: FINANCIAL_REPORT_TOOL_PARAMETERS,
  },
];

const ALLOWED = new Set(ASSISTANT_TOOL_DEFINITIONS.map((tool) => tool.name));

export function isAllowedTool(name: string): boolean {
  return ALLOWED.has(name);
}

export type ToolResult = {
  modelContent: unknown;
  parts: AssistantPart[];
  proposal?: AssistantProposal;
  /** Shown only when nothing else in the turn already covers it (a single search match). */
  summary?: AssistantPart;
};

function clip(value: string): string {
  const trimmed = value.trim().slice(0, 200);
  return trimmed || 'Item';
}

function matches(query: string, name: string): boolean {
  return name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
}

async function clock(tx: Database, organisationId: string, now: Date) {
  const [settings] = await tx.select({
    timezone: organisationLocalizationSettings.timezone,
    baseCurrency: organisationLocalizationSettings.baseCurrency,
  }).from(organisationLocalizationSettings)
    .where(eq(organisationLocalizationSettings.organisationId, organisationId))
    .limit(1);
  const timeZone = settings?.timezone ?? DEFAULT_ORGANISATION_TIMEZONE;
  return { timeZone, today: localDateIn(now, timeZone), currency: settings?.baseCurrency ?? 'NZD' };
}

function subtitle(value: string | null | undefined): { subtitle?: string } {
  const trimmed = (value ?? '').trim().slice(0, 120);
  return trimmed ? { subtitle: trimmed } : {};
}

/** "$95.00 / hr" for a priced item, nothing for an unpriced one. */
function itemPriceText(item: { salePrice: string | null; unit: string | null }): string | null {
  if (!item.salePrice) return null;
  return `$${roundMoney(item.salePrice)}${item.unit?.trim() ? ` / ${item.unit.trim().slice(0, 20)}` : ''}`;
}

type CustomerRow = { id: string; name: string; email?: string | null };
type ItemRow = { id: string; name: string; salePrice: string | null; unit: string | null };

export const NEW_CUSTOMER_ROW = { action: 'new_customer', label: '+ New customer' } as const;
export const CUSTOM_ITEM_ROW = { action: 'custom_item', label: '+ Custom item' } as const;

function customerPicks(rows: readonly CustomerRow[], prompt: string): AssistantPart {
  return {
    type: 'quick_picks',
    field: 'customerId',
    prompt,
    options: rows.slice(0, 8).map((row) => ({ id: row.id, label: clip(row.name), ...subtitle(row.email) })),
    allowCustom: { ...NEW_CUSTOMER_ROW },
  };
}

function itemPicks(rows: readonly ItemRow[], prompt: string): AssistantPart {
  return {
    type: 'quick_picks',
    field: 'itemId',
    prompt,
    options: rows.slice(0, 8).map((row) => ({ id: row.id, label: clip(row.name), ...subtitle(itemPriceText(row)) })),
    allowCustom: { ...CUSTOM_ITEM_ROW },
  };
}

function replies(...items: Array<[label: string, message: string, mode?: 'send' | 'prefill']>): AssistantPart {
  return { type: 'suggested_replies', replies: items.map(([label, message, mode = 'send']) => ({ label, message, mode })) };
}

/** The tappable answers for the first thing a needs-input proposal still lacks. */
export function proposalReplies(missing: readonly string[]): AssistantPart | null {
  if (missing.includes('taxInclusive')) return replies(['Plus GST', 'Plus GST'], ['Including GST', 'Including GST']);
  if (missing.includes('dueDate')) return replies(['Due in 7 days', 'Due in 7 days'], ['Due in 14 days', 'Due in 14 days'], ['Due Friday', 'Due Friday']);
  if (missing.some((field) => /^lines\.\d+\.rate$/.test(field))) return replies(['Set price…', 'At $', 'prefill']);
  return null;
}

function itemSummary(item: { name: string; salePrice: string | null; unit: string | null }): string {
  if (!item.salePrice) return `Found item **${item.name}** (no saved price).`;
  return `Found item **${item.name}** ($${roundMoney(item.salePrice)}${item.unit ? ` / ${clip(item.unit)}` : ''}).`;
}

const CLOSED_STATUSES = new Set<string>(['draft', 'cancelled', 'void', 'paid']);

type InvoiceRow = Awaited<ReturnType<typeof invoicesRepo.listInvoices>>[number];
type Receivable = { invoice: InvoiceRow; customerName: string; overdue: boolean };

function sumBalances(rows: readonly Receivable[]): string | null {
  const currencies = new Set(rows.map((row) => row.invoice.currency));
  if (currencies.size !== 1) return null;
  return roundMoney(rows.reduce((sum, row) => sum.add(row.invoice.balanceDue), decimal(0)));
}

/** Open receivables only: issued, not paid, cancelled, or void, with a balance left. Read-only. */
async function receivables(tx: Database, organisationId: string, now: Date) {
  const invoices = await invoicesRepo.listInvoices(tx, organisationId);
  const customers = await customersRepo.listCustomers(tx, organisationId);
  const { today } = await clock(tx, organisationId, now);
  const names = new Map(customers.map((customer) => [customer.id, customer.name]));
  const open: Receivable[] = invoices
    .filter((invoice) => !CLOSED_STATUSES.has(invoice.status) && decimal(invoice.balanceDue).compare(0) > 0)
    .map((invoice) => ({
      invoice,
      customerName: clip(names.get(invoice.customerId) ?? invoice.customerName ?? 'Customer'),
      overdue: invoice.dueDate < today,
    }))
    .sort((a, b) => (a.overdue === b.overdue
      ? a.invoice.dueDate.localeCompare(b.invoice.dueDate)
      : a.overdue ? -1 : 1));
  const overdue = open.filter((row) => row.overdue);
  return {
    invoices,
    open,
    overdue,
    currencies: [...new Set(open.map((row) => row.invoice.currency))],
    overdueCurrencies: [...new Set(overdue.map((row) => row.invoice.currency))],
    total: sumBalances(open),
    overdueTotal: overdue.length ? sumBalances(overdue) : null,
  };
}

function receivableLabel(row: Receivable): string {
  const base = `${row.invoice.invoiceNumber} · ${row.customerName} · ${roundMoney(row.invoice.balanceDue)} ${row.invoice.currency}`;
  const suffix = row.overdue ? ' (Overdue)' : '';
  return base.length + suffix.length <= 80 ? `${base}${suffix}` : `${base.slice(0, 79 - suffix.length)}…${suffix}`;
}

function countText(count: number): string {
  return `${count} ${count === 1 ? 'invoice' : 'invoices'}`;
}

function amountText(count: number, total: string | null, currencies: readonly string[], empty: string): string {
  if (count === 0) return empty;
  return total ? `${countText(count)} · ${total} ${currencies[0]}` : `${countText(count)} in more than one currency`;
}

async function businessSummary(tx: Database, organisationId: string, now: Date): Promise<ToolResult> {
  const book = await receivables(tx, organisationId, now);
  const drafts = book.invoices.filter((invoice) => invoice.status === 'draft').length;
  const paid = book.invoices.filter((invoice) => invoice.status === 'paid').length;
  const sent = book.invoices.filter((invoice) => invoice.status === 'sent' || invoice.status === 'overdue').length;
  const text = [
    '**Business summary**',
    `- Owed to you: ${amountText(book.open.length, book.total, book.currencies, 'nothing')}`,
    `- Overdue: ${amountText(book.overdue.length, book.overdueTotal, book.overdueCurrencies, 'none')}`,
    `- Drafts: ${drafts}`,
    `- Sent: ${sent} · Paid: ${paid}`,
  ].join('\n');
  return {
    modelContent: {
      openCount: book.open.length,
      openTotal: book.total,
      currency: book.currencies.length === 1 ? book.currencies[0] : null,
      overdueCount: book.overdue.length,
      overdueTotal: book.overdueTotal,
      draftCount: drafts,
      sentCount: sent,
      paidCount: paid,
    },
    parts: [
      { type: 'text', text },
      ...book.overdue.slice(0, 5).map((row) => ({ type: 'link' as const, href: `/invoices/${row.invoice.id}`, label: receivableLabel(row) })),
      { type: 'link', href: '/invoices', label: 'Invoices' },
      { type: 'link', href: '/reports', label: 'Reports' },
      replies(['Who owes me money?', 'Who owes me money?'], ['Draft an invoice', 'Draft an invoice']),
    ],
  };
}

export async function executeAssistantTool(
  tx: Database,
  organisationId: string,
  call: AssistantToolCall,
  now: Date,
): Promise<ToolResult> {
  if (call.name === 'search_customers') {
    const parsed = querySchema.safeParse(call.arguments ?? {});
    if (!parsed.success) return { modelContent: { error: 'invalid_arguments' }, parts: [] };
    const query = parsed.data.query;
    const all = await customersRepo.listCustomers(tx, organisationId);
    if (!query) {
      const listed = all.slice(0, 8);
      return {
        modelContent: { matches: listed.map((customer) => ({ id: customer.id, label: clip(customer.name) })), listedAll: true },
        parts: listed.length ? [customerPicks(listed, 'Who is this invoice for?')] : [{ type: 'new_customer', name: '' }],
      };
    }
    const matchesFound = all.filter((customer) => matches(query, customer.name)).slice(0, 8);
    const options = matchesFound.map((customer) => ({ id: customer.id, label: clip(customer.name) }));
    let parts: AssistantPart[] = [];
    if (options.length > 1) parts = [customerPicks(matchesFound, 'Which customer?')];
    else if (options.length === 0) {
      parts = [
        { type: 'new_customer', name: clip(query) },
        replies(['Pick existing customer', 'Pick an existing customer']),
      ];
    }
    return {
      modelContent: { matches: options },
      parts,
      ...(options.length === 1 ? { summary: { type: 'text' as const, text: `Found customer **${options[0].label}**.` } } : {}),
    };
  }

  if (call.name === 'search_catalogue') {
    const parsed = querySchema.safeParse(call.arguments ?? {});
    if (!parsed.success) return { modelContent: { error: 'invalid_arguments' }, parts: [] };
    const query = parsed.data.query;
    const active = (await itemsRepo.listItems(tx, organisationId)).filter((item) => item.isActive);
    if (!query) {
      const listed = active.slice(0, 8);
      return {
        modelContent: { matches: listed.map((item) => ({ id: item.id, name: clip(item.name), salePrice: item.salePrice, unit: item.unit })), listedAll: true },
        parts: listed.length
          ? [itemPicks(listed, 'What are you invoicing for?')]
          : [
            { type: 'text', text: 'What are you invoicing for? Type the work, for example **2 hours labour at $95**.' },
            replies(['Type the work…', 'For ', 'prefill']),
          ],
      };
    }
    const matchesFound = active.filter((item) => matches(query, item.name)).slice(0, 8);
    const options = matchesFound.map((item) => ({ id: item.id, name: clip(item.name), salePrice: item.salePrice, unit: item.unit }));
    return {
      modelContent: { matches: options },
      parts: options.length > 1 ? [itemPicks(matchesFound, 'Which item?')] : [],
      ...(options.length === 1 ? { summary: { type: 'text' as const, text: itemSummary(options[0]) } } : {}),
    };
  }

  if (call.name === 'list_outstanding') {
    const book = await receivables(tx, organisationId, now);
    const { open, currencies, total } = book;
    const text = open.length === 0
      ? 'No outstanding invoices.'
      : total ? `${open.length} outstanding ${open.length === 1 ? 'invoice' : 'invoices'}, ${total} ${currencies[0]}.` : `${open.length} outstanding invoices in more than one currency.`;
    return {
      modelContent: {
        count: open.length,
        total,
        currency: currencies.length === 1 ? currencies[0] : null,
        overdueCount: book.overdue.length,
        overdueTotal: book.overdueTotal,
      },
      parts: [
        { type: 'text', text },
        ...(open.length
          ? open.slice(0, 8).map((row) => ({ type: 'link' as const, href: `/invoices/${row.invoice.id}`, label: receivableLabel(row) }))
          : [{ type: 'link' as const, href: '/invoices', label: 'Invoices' }]),
        replies(['Business summary', 'Give me a business summary'], ['Draft an invoice', 'Draft an invoice']),
      ],
    };
  }

  if (call.name === 'get_business_summary') return businessSummary(tx, organisationId, now);

  if (call.name === 'get_financial_report') return financialReportTool(tx, organisationId, call.arguments, now);

  if (call.name === 'prepare_invoice_proposal') return prepareProposal(tx, organisationId, call.arguments, now);
  return { modelContent: { error: 'unknown_tool' }, parts: [] };
}

/** Shows a stated price with at least two decimals ("100" -> "100.00") without rounding it. */
function moneyText(value: string): string {
  const [whole, fraction = ''] = value.split('.');
  return `${whole}.${fraction.padEnd(2, '0')}`;
}

async function prepareProposal(tx: Database, organisationId: string, args: unknown, now: Date): Promise<ToolResult> {
  const parsed = prepareSchema.safeParse(args);
  if (!parsed.success) return { modelContent: { error: 'invalid_arguments' }, parts: [] };
  const input = parsed.data;
  const { timeZone, today, currency } = await clock(tx, organisationId, now);
  const profile = await profileRepo.getBusinessProfile(tx, organisationId);
  const taxRate = profile?.defaultTaxRate && /^\d+(\.\d+)?$/.test(profile.defaultTaxRate) ? profile.defaultTaxRate : '0';
  const taxSpecified = input.taxInclusive !== undefined;
  const customers = await customersRepo.listCustomers(tx, organisationId);
  const items = await itemsRepo.listItems(tx, organisationId);
  const parts: AssistantPart[] = [];

  let customerId: string | null = null;
  let customerName: string | null = null;
  if (input.customerId) {
    const customer = customers.find((row) => row.id === input.customerId);
    if (!customer) {
      return { modelContent: { error: 'not_found' }, parts: [{ type: 'text', text: 'That customer is not in this business.' }] };
    }
    customerId = customer.id;
    customerName = clip(customer.name);
  } else if (input.customerQuery) {
    const found = customers.filter((row) => matches(input.customerQuery!, row.name)).slice(0, 8);
    if (found.length === 1) {
      customerId = found[0].id;
      customerName = clip(found[0].name);
    } else if (found.length > 1) {
      parts.push(customerPicks(found, 'Which customer?'));
    } else {
      parts.push({ type: 'new_customer', name: clip(input.customerQuery) });
    }
  }

  const missing: string[] = [];
  if (!taxSpecified) missing.push('taxInclusive');
  if (!customerId) missing.push('customer');
  const dueDate = input.dueDate ? resolveRelativeDate(input.dueDate, now, timeZone) : null;
  if (!dueDate || dueDate < today) missing.push('dueDate');

  const lines = input.lines.map((line, index) => {
    let item = line.itemId ? items.find((row) => row.id === line.itemId && row.isActive) : undefined;
    let ambiguous = false;
    if (!line.itemId && line.itemQuery) {
      const found = items.filter((row) => row.isActive && matches(line.itemQuery!, row.name)).slice(0, 8);
      if (found.length === 1) item = found[0];
      else if (found.length > 1) {
        ambiguous = true;
        parts.push(itemPicks(found, 'Which item?'));
      }
    }
    const lineMissing: string[] = [];
    let rate: string | null = null;
    // A rate the user stated wins over the catalogue price; the matched item
    // only supplies the price when none was given. An ambiguous item match
    // still blocks the line until the user picks one.
    if (line.itemId && !item) lineMissing.push('item');
    else if (ambiguous) lineMissing.push('rate');
    else if (line.rate) rate = moneyText(line.rate);
    else if (item?.salePrice) rate = item.salePrice;
    else lineMissing.push('rate');
    if (lineMissing.length) missing.push(`lines.${index}.${lineMissing[0]}`);
    return {
      description: line.description,
      quantity: line.quantity,
      rate,
      unit: item?.unit ?? null,
      itemId: item?.id ?? null,
      missing: lineMissing,
      ...(decimal(taxRate).compare('15') === 0 ? { taxCode: 'standard_15' as const } : {}),
    };
  });

  const status = missing.length === 0 ? 'ready' as const : 'needs_input' as const;
  const precision = status === 'ready'
    ? (await resolveDocumentCurrency(tx, organisationId, currency, today)).currency.precision
    : 2;
  const totals = status === 'ready' && taxSpecified
    ? pricedTotals({
      taxInclusive: input.taxInclusive === true,
      taxRate,
      precision,
      lines: lines.flatMap((line) => line.rate ? [{ description: line.description, quantity: line.quantity, rate: line.rate }] : []),
    })
    : null;
  const proposal = assistantProposalSchema.parse({
    id: crypto.randomUUID(),
    kind: 'invoice',
    status,
    customerId,
    customerName,
    date: today,
    dueDate: dueDate && dueDate >= today ? dueDate : null,
    taxInclusive: taxSpecified ? input.taxInclusive === true : null,
    taxRate,
    currency,
    notes: input.notes?.trim() ? input.notes.trim() : null,
    lines,
    missing,
    totals,
    actions: { saveDraft: true, send: false },
  });
  parts.push({ type: 'text', text: status === 'ready' ? 'Review this invoice. Nothing is saved until you tap Save draft.' : 'Some invoice details are still missing.' });
  parts.push({ type: 'proposal', proposal });
  const next = status === 'needs_input' ? proposalReplies(missing) : null;
  if (next) parts.push(next);
  return {
    modelContent: {
      status,
      customerId,
      dueDate: proposal.dueDate,
      taxInclusive: proposal.taxInclusive,
      taxRate,
      currency,
      lines: lines.map((line) => ({ description: line.description, quantity: line.quantity, rate: line.rate, missing: line.missing })),
      totals,
    },
    parts,
    proposal,
  };
}
