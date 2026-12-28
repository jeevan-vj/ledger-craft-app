import { assistantProposalSchema, type AssistantPart, type AssistantProposal } from '@ledgercraft/contracts';
import { z } from 'zod';
import type { Database } from '../../db/client';
import * as customersRepo from '../customers/customers.repository';
import * as itemsRepo from '../items/items.repository';
import * as profileRepo from '../business-profile/business-profile.repository';
import { decimal } from '../invoices/money';
import { resolveDocumentCurrency } from '../currency/currency.service';
import type { AssistantToolCall, AssistantToolDefinition } from './assistant.config';
import { ACTION_TOOL_DEFINITIONS, executeActionTool, lastInvoiceFor } from './assistant.actions';
import { ownersCustomer, type OwnerWords } from './assistant.customer';
import { addCalendarDays, resolveRelativeDate } from './assistant.dates';
import { clip, clock, customerPicks, findByName, itemPicks, itemSummary, amountText, proposalReplies, receivableLabel, receivables, replies, type ToolResult } from './assistant.parts';
import { pricedTotals } from './assistant.proposal';
import { FINANCIAL_REPORT_TOOL_PARAMETERS, financialReportTool } from './assistant.reports';

const decimalText = z.preprocess((value) => (
  typeof value === 'number' && Number.isFinite(value) ? String(value)
    // "$1,250.00" is the same price as "1250.00".
    : typeof value === 'string' ? value.trim().replace(/^\$\s*/, '').replace(/(\d),(?=\d{3}(?:\D|$))/g, '$1') : value
), z.string().regex(/^\d+(\.\d+)?$/));
const taxFlag = z.preprocess((value) => {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return value;
}, z.boolean());
/** An empty query lists the first few records so the owner can pick by tapping. */
const purposeSchema = z.enum(['invoice', 'quote']).catch('invoice').default('invoice');
const querySchema = z.object({ query: z.string().trim().max(80).default(''), purpose: purposeSchema });
/** `customerId` comes only from a tapped picker row, so two customers with one name stay apart. */
const customerSearchSchema = querySchema.extend({ query: z.string().trim().max(200).default(''), customerId: z.string().uuid().optional() });
const lineSchema = z.object({
  description: z.string().trim().min(1).max(200),
  quantity: decimalText.default('1'),
  itemId: z.string().uuid().optional(),
  itemQuery: z.string().trim().min(1).max(80).optional(),
  rate: decimalText.optional(),
});
const prepareSchema = z.object({
  customerId: z.string().uuid().optional(),
  customerQuery: z.string().trim().min(1).max(80).optional(),
  dueDate: z.string().trim().min(1).max(40).optional(),
  validUntil: z.string().trim().min(1).max(40).optional(),
  taxInclusive: taxFlag.optional(),
  notes: z.string().max(1000).optional(),
  lines: z.array(lineSchema).min(1).max(20),
});
type PrepareInput = z.infer<typeof prepareSchema>;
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
    parameters: { type: 'object', properties: { query: { type: 'string', description: 'Part of the customer name, or "" to list customers.' }, purpose: { type: 'string', enum: ['invoice', 'quote'], description: 'What the owner is making. Default invoice.' } }, additionalProperties: false },
  },
  {
    name: 'search_catalogue',
    description: 'Find catalogue items and their saved prices. Pass an empty query to show the owner an item picker. Do not invent a price.',
    parameters: { type: 'object', properties: { query: { type: 'string', description: 'Part of the item name, or "" to list items.' }, purpose: { type: 'string', enum: ['invoice', 'quote'], description: 'What the owner is making. Default invoice.' } }, additionalProperties: false },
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
  {
    name: 'prepare_quote_proposal',
    description: 'Call this to prepare a quote or estimate. Same lines and GST rules as an invoice. validUntil is optional: the business default is used when the owner gives none. This does not save or send.',
    parameters: {
      type: 'object',
      properties: {
        customerQuery: { type: 'string', description: 'Customer name when the id is not known.' },
        customerId: { type: 'string', description: 'Customer id from an earlier search or quick pick.' },
        validUntil: { type: 'string', description: 'Last day the quote is valid, as YYYY-MM-DD or a phrase such as in 2 weeks.' },
        taxInclusive: { type: 'boolean', description: 'True when the price includes GST. False when the price is plus GST.' },
        notes: { type: 'string' },
        lines: { type: 'array', description: 'One entry for each line the user asked for.', items: invoiceLineParameters },
      },
      required: ['lines'],
      additionalProperties: false,
    },
  },
  {
    name: 'repeat_last_invoice',
    description: 'Prepare a new invoice with the same lines and prices as the last one for a customer ("same as last time", "invoice Sarah again"). This does not save or send.',
    parameters: { type: 'object', properties: { customerQuery: { type: 'string', description: 'Customer name. Omit it when the owner named nobody.' } }, additionalProperties: false },
  },
  ...ACTION_TOOL_DEFINITIONS,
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
      book.overdue.length
        ? replies(['Remind overdue customers', 'Send a payment reminder for overdue invoices'], ['Who owes me money?', 'Who owes me money?'], ['Draft an invoice', 'Draft an invoice'])
        : replies(['Who owes me money?', 'Who owes me money?'], ['Draft an invoice', 'Draft an invoice']),
    ],
  };
}

/** Models often send null or "" for a field they mean to leave out. */
function withoutBlanks(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutBlanks);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([, entry]) => entry !== null && entry !== '')
    .map(([key, entry]) => [key, withoutBlanks(entry)]));
}

export async function executeAssistantTool(
  tx: Database,
  organisationId: string,
  request: AssistantToolCall,
  now: Date,
  owner?: OwnerWords,
): Promise<ToolResult> {
  const call = { ...request, arguments: withoutBlanks(request.arguments) };
  if (call.name === 'search_customers') {
    const parsed = customerSearchSchema.safeParse(call.arguments ?? {});
    if (!parsed.success) return { modelContent: { error: 'invalid_arguments' }, parts: [] };
    const { query, purpose, customerId } = parsed.data;
    const all = await customersRepo.listCustomers(tx, organisationId);
    if (!query) {
      const listed = all.slice(0, 8);
      return {
        modelContent: { matches: listed.map((customer) => ({ id: customer.id, label: clip(customer.name) })), listedAll: true },
        parts: listed.length ? [customerPicks(listed, `Who is this ${purpose} for?`)] : [{ type: 'new_customer', name: '' }],
      };
    }
    const matchesFound = all.some((row) => row.id === customerId) ? all.filter((row) => row.id === customerId) : findByName(all, query);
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
    const { query, purpose } = parsed.data;
    const active = (await itemsRepo.listItems(tx, organisationId)).filter((item) => item.isActive);
    if (!query) {
      const listed = active.slice(0, 8);
      return {
        modelContent: { matches: listed.map((item) => ({ id: item.id, name: clip(item.name), salePrice: item.salePrice, unit: item.unit })), listedAll: true },
        parts: listed.length
          ? [itemPicks(listed, itemPrompt(purpose))]
          : [
            { type: 'text', text: `${itemPrompt(purpose)} Type the work, for example **2 hours labour at $95**.` },
            replies(['Type the work…', 'For ', 'prefill']),
          ],
      };
    }
    const matchesFound = findByName(active, query);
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
        replies(
          ...(book.overdue.length ? [['Remind overdue customers', 'Send a payment reminder for overdue invoices'] as [string, string]] : []),
          ...(open.length ? [['Record a payment', 'Record a payment'] as [string, string]] : []),
          ['Business summary', 'Give me a business summary'],
          ['Draft an invoice', 'Draft an invoice'],
        ),
      ],
    };
  }

  if (call.name === 'get_business_summary') return businessSummary(tx, organisationId, now);

  if (call.name === 'get_financial_report') return financialReportTool(tx, organisationId, call.arguments, now);

  if (call.name === 'prepare_invoice_proposal') return prepareProposal(tx, organisationId, call.arguments, now, 'invoice', [], owner);
  if (call.name === 'prepare_quote_proposal') return prepareProposal(tx, organisationId, call.arguments, now, 'quote', [], owner);
  if (call.name === 'repeat_last_invoice') return repeatLastInvoice(tx, organisationId, call.arguments, now);
  const action = await executeActionTool(tx, organisationId, call, now);
  if (action) return action;
  return { modelContent: { error: 'unknown_tool' }, parts: [] };
}

/** Shows a stated price with at least two decimals ("100" -> "100.00") without rounding it. */
function moneyText(value: string): string {
  const [whole, fraction = ''] = value.split('.');
  return `${whole}.${fraction.padEnd(2, '0')}`;
}

export function itemPrompt(kind: 'invoice' | 'quote'): string {
  return kind === 'quote' ? 'What are you quoting for?' : 'What are you invoicing for?';
}

/** Asks for the first missing detail in plain words. Everything else stays on the card. */
function missingQuestion(kind: 'invoice' | 'quote', missing: readonly string[], lines: AssistantProposal['lines']): string {
  if (missing.includes('customer')) return `Who is this ${kind} for?`;
  if (missing.includes('taxInclusive')) return 'Is the price plus GST, or does it include GST?';
  if (missing.includes('dueDate')) return 'When is it due?';
  const line = lines.find((row) => row.missing.length > 0);
  return line ? `What do you charge for **${line.description.slice(0, 120)}**?` : `Some ${kind} details are still missing.`;
}

type LineExtras = ReadonlyArray<{ unit?: string | null; taxCode?: AssistantProposal['lines'][number]['taxCode'] }>;

async function repeatLastInvoice(tx: Database, organisationId: string, args: unknown, now: Date): Promise<ToolResult> {
  const parsed = z.object({ customerQuery: z.string().trim().min(1).max(200).optional() }).safeParse(args ?? {});
  if (!parsed.success) return { modelContent: { error: 'invalid_arguments' }, parts: [] };
  const found = await lastInvoiceFor(tx, organisationId, parsed.data.customerQuery);
  if (!('invoice' in found)) return found;
  const { invoice } = found;
  const profile = await profileRepo.getBusinessProfile(tx, organisationId);
  const taxRate = profile?.defaultTaxRate ?? '0';
  const { today, currency } = await clock(tx, organisationId, now);
  const label = `${invoice.invoiceNumber} · ${clip(invoice.customerName ?? 'Customer')}`.slice(0, 80);
  // A proposal has one GST rate and the business currency. Anything richer is copied from the invoice itself.
  const copyable = invoice.currency === currency
    && invoice.items.length > 0 && invoice.items.length <= 20
    && invoice.items.every((line) => (line.taxes?.length ?? 0) <= 1
      && decimal(line.taxes?.[0]?.rate ?? taxRate).compare(taxRate) === 0
      && decimal(line.discountValue ?? '0').compare(0) === 0);
  if (!copyable) {
    return {
      modelContent: { error: 'not_copyable', invoiceNumber: invoice.invoiceNumber },
      parts: [
        { type: 'text', text: `**${invoice.invoiceNumber}** has its own currency, line discounts or GST rates, so copy it from the invoice itself.` },
        { type: 'link', href: `/invoices/${invoice.id}`, label },
      ],
    };
  }
  const termDays = Math.max(0, Math.round((Date.parse(invoice.dueDate) - Date.parse(invoice.date)) / 86_400_000));
  const result = await prepareProposal(tx, organisationId, {
    customerId: invoice.customerId,
    dueDate: addCalendarDays(today, Number.isFinite(termDays) ? termDays : 0),
    taxInclusive: invoice.taxInclusive,
    lines: invoice.items.map((line) => ({ description: clip(line.description), quantity: line.quantity, rate: line.rate })),
  }, now, 'invoice', invoice.items.map((line) => ({ unit: line.unit, taxCode: line.taxCode ?? undefined })));
  const extras = decimal(invoice.discount ?? '0').compare(0) !== 0
    || decimal(invoice.discountPercent ?? '0').compare(0) !== 0
    || decimal(invoice.additionalChargesTotal ?? invoice.additionalCharges ?? '0').compare(0) !== 0;
  return {
    ...result,
    parts: [
      { type: 'text', text: `Copied from **${invoice.invoiceNumber}**.${extras ? ' Its discount and extra charges were not copied.' : ''}` },
      ...result.parts,
    ],
  };
}

async function prepareProposal(
  tx: Database,
  organisationId: string,
  args: unknown,
  now: Date,
  kind: 'invoice' | 'quote',
  extras: LineExtras = [],
  owner?: OwnerWords,
): Promise<ToolResult> {
  const parsed = prepareSchema.safeParse(args);
  if (!parsed.success) return { modelContent: { error: 'invalid_arguments' }, parts: [] };
  const input: PrepareInput = parsed.data;
  const { timeZone, today, currency } = await clock(tx, organisationId, now);
  const profile = await profileRepo.getBusinessProfile(tx, organisationId);
  const taxRate = profile?.defaultTaxRate && /^\d+(\.\d+)?$/.test(profile.defaultTaxRate) ? profile.defaultTaxRate : '0';
  const taxSpecified = input.taxInclusive !== undefined;
  const customers = await customersRepo.listCustomers(tx, organisationId);
  const items = await itemsRepo.listItems(tx, organisationId);
  const parts: AssistantPart[] = [];

  let customerId: string | null = null;
  let customerName: string | null = null;
  const byId = input.customerId ? customers.find((row) => row.id === input.customerId) : undefined;
  if (input.customerId && !byId) {
    return { modelContent: { error: 'not_found' }, parts: [{ type: 'text', text: 'That customer is not in this business.' }] };
  }
  const found = byId ? [byId] : input.customerQuery ? findByName(customers, input.customerQuery) : [];
  // Several matches are narrowed only by a tap or the draft, never by the model.
  const checked = owner && (found.length === 1 || !input.customerQuery || found.some((row) => row.id === owner.pickedId))
    ? ownersCustomer(found.length === 1 ? found[0] : undefined, customers, owner)
    : found.length === 1 ? { customer: found[0] } : {};
  if (checked.customer) {
    customerId = checked.customer.id;
    customerName = clip(checked.customer.name);
  } else if (checked.ask ?? found.length > 1) {
    parts.push(customerPicks(checked.ask ?? found, 'Which customer?'));
  } else if (input.customerQuery) {
    parts.push({ type: 'new_customer', name: clip(input.customerQuery) });
  } else {
    parts.push(customers.length ? customerPicks(customers, `Who is this ${kind} for?`) : { type: 'new_customer', name: '' });
  }

  const missing: string[] = [];
  if (!taxSpecified) missing.push('taxInclusive');
  if (!customerId) missing.push('customer');
  const statedDate = kind === 'quote' ? input.validUntil ?? input.dueDate : input.dueDate;
  const resolvedDate = statedDate ? resolveRelativeDate(statedDate, now, timeZone) : null;
  // A quote always has a last valid day, so the business default stands in for one nobody gave.
  const dueDate = kind === 'quote' && (!resolvedDate || resolvedDate < today)
    ? addCalendarDays(today, profile?.quoteValidityDays ?? 30)
    : resolvedDate;
  if (!dueDate || dueDate < today) missing.push('dueDate');

  const lines = input.lines.map((line, index) => {
    let item = line.itemId ? items.find((row) => row.id === line.itemId && row.isActive) : undefined;
    let ambiguous = false;
    // With no price given, the work itself is looked up in the price list.
    const query = line.itemQuery ?? (line.rate ? undefined : line.description.slice(0, 80));
    if (!line.itemId && query) {
      const found = findByName(items.filter((row) => row.isActive), query);
      if (found.length === 1) item = found[0];
      else if (found.length > 1 && !line.rate) {
        ambiguous = true;
        parts.push(itemPicks(found, 'Which item?'));
      }
    }
    const lineMissing: string[] = [];
    let rate: string | null = null;
    // A rate the user stated wins over the catalogue price; the matched item
    // only supplies the price when none was given, so an ambiguous match only
    // blocks a line with no price.
    if (line.itemId && !item) lineMissing.push('item');
    else if (line.rate) rate = moneyText(line.rate);
    else if (ambiguous) lineMissing.push('rate');
    else if (item?.salePrice) rate = item.salePrice;
    else lineMissing.push('rate');
    if (lineMissing.length) missing.push(`lines.${index}.${lineMissing[0]}`);
    return {
      description: line.description,
      quantity: line.quantity,
      rate,
      unit: (item?.unit ?? extras[index]?.unit)?.trim().slice(0, 20) || null,
      itemId: item?.id ?? null,
      missing: lineMissing,
      ...(extras[index]?.taxCode
        ? { taxCode: extras[index].taxCode }
        : decimal(taxRate).compare('15') === 0 ? { taxCode: 'standard_15' as const } : {}),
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
    kind,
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
  const asking = parts.some((part) => part.type === 'quick_picks' || part.type === 'new_customer');
  // A picker already asks its own question, so nothing else is asked until it is answered.
  if (status === 'ready') parts.push({ type: 'text', text: `Review this ${kind}. Nothing is saved until you tap Save draft.` });
  else if (!asking) parts.push({ type: 'text', text: missingQuestion(kind, missing, lines) });
  parts.push({ type: 'proposal', proposal });
  const next = status === 'needs_input' && !asking ? proposalReplies(missing) : null;
  if (next) parts.push(next);
  return {
    modelContent: {
      kind,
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
