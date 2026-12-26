import type { AssistantCard, AssistantPart, InvoiceDto } from '@ledgercraft/contracts';
import { z } from 'zod';
import type { Database } from '../../db/client';
import * as profileRepo from '../business-profile/business-profile.repository';
import * as customersRepo from '../customers/customers.repository';
import * as expensesRepo from '../expenses/expenses.repository';
import * as invoicesRepo from '../invoices/invoices.repository';
import { decimal, roundMoney } from '../invoices/money';
import type { AssistantToolCall, AssistantToolDefinition } from './assistant.config';
import { resolveRelativeDate } from './assistant.dates';
import { clip, clock, findByName, matches, receivableLabel, receivables, replies, type Receivable, type ToolResult } from './assistant.parts';
import { displayDate } from './assistant.reports';

/**
 * Tools that end in a card the owner finishes with a tap: an expense, a payment, a reminder, or an
 * invoice to send. Every tool here only reads. The card carries the prepared values, and the client
 * calls the normal endpoint after the tap.
 */

const MAX_CARDS = 5;
const CARD_AMOUNT = /^\d{1,12}(?:\.\d{1,2})?$/;

/** "$1,250.5" and 1250.5 both become "1250.50". Anything that is not a positive amount is left out. */
const amountText = z.preprocess((value) => {
  const text = typeof value === 'number' && Number.isFinite(value) ? String(value) : value;
  if (typeof text !== 'string') return undefined;
  const plain = text.replace(/[$,\s]|nzd/gi, '');
  return CARD_AMOUNT.test(plain) && decimal(plain).compare(0) > 0 ? roundMoney(plain) : undefined;
}, z.string().optional());
const shortText = z.string().trim().max(200).optional().catch(undefined);
const dateText = z.string().trim().max(40).optional().catch(undefined);

const expenseSchema = z.object({ description: shortText, amount: amountText, date: dateText, vendor: shortText, category: shortText });
const invoiceFilterSchema = z.object({ invoiceNumber: shortText, customerQuery: shortText });
const paymentSchema = invoiceFilterSchema.extend({ amount: amountText, date: dateText });
const INVOICE_FILTERS = ['draft', 'open', 'overdue', 'paid'] as const;
export type InvoiceFilter = typeof INVOICE_FILTERS[number];
const findSchema = z.object({ query: shortText, status: z.enum(INVOICE_FILTERS).optional().catch(undefined) });

const SCREENS = {
  invoices: ['/invoices', 'Invoices'],
  quotes: ['/quotes', 'Quotes'],
  customers: ['/customers', 'Customers'],
  items: ['/items', 'Items and prices'],
  expenses: ['/expenses', 'Expenses'],
  bills: ['/bills', 'Bills'],
  reports: ['/reports', 'Reports'],
  recurring: ['/recurring', 'Recurring schedules'],
  payment_reminders: ['/payment-reminders', 'Payment reminders'],
  customer_statements: ['/customer-statements', 'Customer statements'],
  bank_accounts: ['/bank-accounts', 'Bank accounts'],
  reconciliation: ['/reconciliation', 'Reconcile'],
  settings: ['/settings', 'Settings'],
} as const;
const SCREEN_NAMES = Object.keys(SCREENS) as [keyof typeof SCREENS, ...Array<keyof typeof SCREENS>];

const invoiceNumber = { type: 'string', description: 'Invoice number the owner gave, for example INV-0012 or 12.' };
const customerQuery = { type: 'string', description: 'Customer name the owner gave.' };

export const ACTION_TOOL_DEFINITIONS: readonly AssistantToolDefinition[] = [
  {
    name: 'prepare_expense',
    description: 'Prepare an expense card for money the business spent ("$45 fuel at BP yesterday"). Pass only what the owner said. The owner confirms it on the card.',
    parameters: {
      type: 'object',
      properties: {
        description: { type: 'string', description: 'What was bought, for example Fuel.' },
        amount: { type: 'string', description: 'Total paid as decimal text.' },
        date: { type: 'string', description: 'When it was paid, as YYYY-MM-DD or a phrase such as yesterday.' },
        vendor: { type: 'string', description: 'Who was paid, for example BP.' },
        category: { type: 'string', description: 'Expense category the owner named.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'prepare_payment',
    description: 'Prepare a card to record money received for an invoice ("Sarah paid", "Sarah paid $200 on Friday"). The owner confirms it on the card.',
    parameters: {
      type: 'object',
      properties: { invoiceNumber, customerQuery, amount: { type: 'string', description: 'Amount received as decimal text. Omit it for the full balance.' }, date: { type: 'string', description: 'When it was received.' } },
      additionalProperties: false,
    },
  },
  {
    name: 'prepare_reminder',
    description: 'Prepare payment reminder emails the owner can review and send. With no invoice or customer it covers overdue invoices.',
    parameters: { type: 'object', properties: { invoiceNumber, customerQuery }, additionalProperties: false },
  },
  {
    name: 'find_invoices',
    description: 'Find invoices to open, review, send or share, by number, customer, or status. Use this for "send my draft", "show Sarah\'s invoices", or "find INV-0012".',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Invoice number or customer name.' },
        status: { type: 'string', enum: [...INVOICE_FILTERS], description: 'draft: not sent yet. open: sent with money owing. overdue: past due. paid.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'open_screen',
    description: 'Link to a screen for something the assistant cannot do itself, such as bills, bank accounts, recurring schedules, or settings.',
    parameters: { type: 'object', properties: { screen: { type: 'string', enum: [...SCREEN_NAMES] } }, required: ['screen'], additionalProperties: false },
  },
];

const text = (value: string): AssistantPart => ({ type: 'text', text: value });
const cardPart = (card: AssistantCard): AssistantPart => ({ type: 'card', id: crypto.randomUUID(), card });
const invoiceLink = (invoice: InvoiceDto, label: string): AssistantPart => ({ type: 'link', href: `/invoices/${invoice.id}`, label });

const DRAFT_INVOICE: [string, string] = ['Draft an invoice', 'Draft an invoice'];
const WHO_OWES: [string, string] = ['Who owes me money?', 'Who owes me money?'];

function chip(value: string): string {
  return value.length <= 80 ? value : `${value.slice(0, 79)}…`;
}

function money(value: string, currency: string): string {
  return currency === 'NZD' ? `$${roundMoney(value)}` : `${roundMoney(value)} ${currency}`;
}

/** "12" and "INV-0012" both find INV-0012; a full number always wins over a shared ending. */
function numberMatches(rows: readonly InvoiceDto[], wanted: string): InvoiceDto[] {
  const needle = wanted.trim().toLocaleLowerCase().replace(/^#/, '');
  const exact = rows.filter((row) => row.invoiceNumber.toLocaleLowerCase() === needle);
  if (exact.length) return exact;
  const digits = needle.replace(/\D/g, '').replace(/^0+/, '');
  if (!digits || /[a-z]{4,}/.test(needle)) return [];
  return rows.filter((row) => (/(\d+)\D*$/.exec(row.invoiceNumber)?.[1] ?? '').replace(/^0+/, '') === digits);
}

function filterOpen(rows: readonly Receivable[], filter: { invoiceNumber?: string; customerQuery?: string }): Receivable[] {
  let kept = [...rows];
  if (filter.invoiceNumber) {
    const found = new Set(numberMatches(rows.map((row) => row.invoice), filter.invoiceNumber).map((row) => row.id));
    kept = kept.filter((row) => found.has(row.invoice.id));
  }
  if (filter.customerQuery) {
    const people = findByName([...new Map(kept.map((row) => [row.invoice.customerId, { id: row.invoice.customerId, name: row.customerName }])).values()], filter.customerQuery);
    const ids = new Set(people.map((person) => person.id));
    kept = kept.filter((row) => ids.has(row.invoice.customerId));
  }
  return kept;
}

function nothingOpen(filter: { invoiceNumber?: string; customerQuery?: string }, hasOpen: boolean): ToolResult {
  const subject = filter.invoiceNumber ?? filter.customerQuery;
  const message = subject
    ? `I couldn't find an unpaid invoice for **${clip(subject)}**.`
    : 'No invoices are waiting to be paid.';
  return {
    modelContent: { count: 0 },
    parts: [text(message), replies(...(hasOpen ? [WHO_OWES] : []), DRAFT_INVOICE)],
  };
}

async function prepareExpense(tx: Database, organisationId: string, args: unknown, now: Date): Promise<ToolResult> {
  const parsed = expenseSchema.safeParse(args ?? {});
  if (!parsed.success) return { modelContent: { error: 'invalid_arguments' }, parts: [] };
  const input = parsed.data;
  const { today, timeZone, currency } = await clock(tx, organisationId, now);
  const profile = await profileRepo.getBusinessProfile(tx, organisationId);
  const categories = await expensesRepo.listCategories(tx, organisationId);
  const category = input.category
    ? findByName(categories, input.category)
    : input.description ? categories.filter((row) => matches(row.name, input.description!) || matches(input.description!, row.name)) : [];
  const stated = input.date ? resolveRelativeDate(input.date, now, timeZone, { past: true }) : null;
  const gstRate = profile?.defaultTaxRate && /^\d+(\.\d+)?$/.test(profile.defaultTaxRate) ? profile.defaultTaxRate : '0';
  const noGst = profile?.gstRegistrationStatus === 'not_registered' || decimal(gstRate).compare(0) === 0;
  const chosen = category.length === 1 ? category[0] : undefined;
  const card: AssistantCard = {
    kind: 'expense',
    description: input.description || null,
    amount: input.amount ?? null,
    date: stated && stated <= today ? stated : today,
    vendorName: input.vendor || null,
    currency,
    gst: noGst ? 'none' : null,
    gstRate,
    categoryId: chosen?.id ?? null,
    // The chosen category stays in the list even when it is past the first few.
    categories: [...(chosen ? [chosen] : []), ...categories.filter((row) => row.id !== chosen?.id)]
      .slice(0, 12).map((row) => ({ id: row.id, name: clip(row.name) })),
  };
  const need = [card.amount ? null : 'the amount', card.description ? null : 'what it was for', card.gst ? null : 'the GST'].filter((item) => item !== null);
  return {
    modelContent: { prepared: 'expense', amount: card.amount, date: card.date, missing: need },
    parts: [
      text(need.length ? `Add ${need.join(' and ')}, then save it.` : 'Check this expense, then save it.'),
      cardPart(card),
    ],
  };
}

async function preparePayment(tx: Database, organisationId: string, args: unknown, now: Date): Promise<ToolResult> {
  const parsed = paymentSchema.safeParse(args ?? {});
  if (!parsed.success) return { modelContent: { error: 'invalid_arguments' }, parts: [] };
  const input = parsed.data;
  const { today, timeZone, currency } = await clock(tx, organisationId, now);
  const book = await receivables(tx, organisationId, now);
  const candidates = filterOpen(book.open, input);
  if (!candidates.length) return nothingOpen(input, book.open.length > 0);
  // "Sarah paid $345" with two open invoices: the one that owes exactly $345 is the one meant.
  const exact = input.amount ? candidates.filter((row) => decimal(row.invoice.balanceDue).compare(input.amount!) === 0) : [];
  const row = candidates.length === 1 ? candidates[0] : exact.length === 1 ? exact[0] : undefined;
  const stated = input.date ? resolveRelativeDate(input.date, now, timeZone, { past: true }) : null;
  if (!row) {
    const amount = input.amount ? ` of $${input.amount}` : '';
    const on = stated ? ` on ${stated}` : '';
    return {
      modelContent: { ambiguous: candidates.slice(0, 6).map((item) => item.invoice.invoiceNumber) },
      parts: [
        text('Which invoice was paid?'),
        replies(...candidates.slice(0, 6).map((item): [string, string] => [
          chip(`${item.invoice.invoiceNumber} · ${item.customerName} · ${money(item.invoice.balanceDue, item.invoice.currency)}`),
          `Record a payment${amount} for ${item.invoice.invoiceNumber}${on}`,
        ])),
        ...(candidates.length > 6 ? [{ type: 'link' as const, href: '/invoices', label: 'All invoices' }] : []),
      ],
    };
  }
  const { invoice } = row;
  if (invoice.currency !== currency) {
    return {
      modelContent: { error: 'foreign_currency', invoiceNumber: invoice.invoiceNumber },
      parts: [
        text(`**${invoice.invoiceNumber}** is in ${invoice.currency}, so record its payment on the invoice, where you can choose the exchange rate.`),
        invoiceLink(invoice, receivableLabel(row)),
      ],
    };
  }
  const balance = roundMoney(invoice.balanceDue);
  const over = input.amount !== undefined && decimal(input.amount).compare(balance) > 0;
  const card: AssistantCard = {
    kind: 'payment',
    invoiceId: invoice.id,
    invoiceNumber: invoice.invoiceNumber,
    customerName: row.customerName,
    balanceDue: balance,
    currency: invoice.currency,
    amount: input.amount && !over ? input.amount : balance,
    date: stated && stated <= today && stated >= invoice.date.slice(0, 10) ? stated : today,
  };
  return {
    modelContent: { prepared: 'payment', invoiceNumber: invoice.invoiceNumber, amount: card.amount, balanceDue: balance },
    parts: [
      text(over
        ? `$${input.amount} is more than the ${money(balance, invoice.currency)} still owing, so I've put the balance. Nothing is recorded until you confirm.`
        : 'Check this payment. Nothing is recorded until you confirm.'),
      cardPart(card),
    ],
  };
}

function reminderMessage(input: { customerName: string; invoice: InvoiceDto; overdue: boolean; businessName: string | null }): string {
  const { invoice } = input;
  const due = displayDate(invoice.dueDate.slice(0, 10));
  const amount = `${money(invoice.balanceDue, invoice.currency)}`;
  return [
    `Hi ${input.customerName},`,
    input.overdue
      ? `Just a reminder that invoice ${invoice.invoiceNumber} for ${amount} was due on ${due}.`
      : `Just a reminder that invoice ${invoice.invoiceNumber} for ${amount} is due on ${due}.`,
    'If you have already paid, thank you, and please ignore this message.',
    `Thanks,${input.businessName ? `\n${input.businessName}` : ''}`,
  ].join('\n\n').slice(0, 1_000);
}

async function prepareReminder(tx: Database, organisationId: string, args: unknown, now: Date): Promise<ToolResult> {
  const parsed = invoiceFilterSchema.safeParse(args ?? {});
  if (!parsed.success) return { modelContent: { error: 'invalid_arguments' }, parts: [] };
  const input = parsed.data;
  const { today } = await clock(tx, organisationId, now);
  const book = await receivables(tx, organisationId, now);
  const named = Boolean(input.invoiceNumber || input.customerQuery);
  const found = filterOpen(book.open, input);
  if (!found.length) return nothingOpen(input, book.open.length > 0);
  const overdue = found.filter((row) => row.overdue);
  if (!overdue.length && !named) {
    return {
      modelContent: { count: 0, open: found.length },
      parts: [
        text(`Nothing is overdue. ${found.length === 1 ? '1 invoice is' : `${found.length} invoices are`} still within terms.`),
        replies(...found.slice(0, 4).map((row): [string, string] => [
          chip(`Remind ${row.customerName} anyway · ${row.invoice.invoiceNumber}`),
          `Send a payment reminder for ${row.invoice.invoiceNumber}`,
        ]), WHO_OWES),
      ],
    };
  }
  const chosen = overdue.length ? overdue : found;
  const profile = await profileRepo.getBusinessProfile(tx, organisationId);
  const customers = new Map((await customersRepo.listCustomers(tx, organisationId)).map((row) => [row.id, row]));
  const cards = chosen.slice(0, MAX_CARDS).map((row): AssistantPart => {
    const dueDate = row.invoice.dueDate.slice(0, 10);
    return cardPart({
      kind: 'reminder',
      invoiceId: row.invoice.id,
      invoiceNumber: row.invoice.invoiceNumber,
      customerName: row.customerName,
      customerEmail: customers.get(row.invoice.customerId)?.email?.trim() || null,
      balanceDue: roundMoney(row.invoice.balanceDue),
      currency: row.invoice.currency,
      dueDate,
      daysOverdue: Math.max(0, Math.round((Date.parse(today) - Date.parse(dueDate)) / 86_400_000)),
      subject: `Payment reminder: invoice ${row.invoice.invoiceNumber}`.slice(0, 200),
      message: reminderMessage({ customerName: row.customerName, invoice: row.invoice, overdue: row.overdue, businessName: profile?.name ?? null }),
    });
  });
  const more = chosen.length > MAX_CARDS;
  return {
    modelContent: { prepared: 'reminder', invoices: chosen.slice(0, MAX_CARDS).map((row) => row.invoice.invoiceNumber), total: chosen.length },
    parts: [
      text(more
        ? `Here are the ${MAX_CARDS} longest overdue of ${chosen.length}. Nothing is emailed until you tap Send.`
        : `${cards.length === 1 ? 'Here is a reminder' : `Here are ${cards.length} reminders`} to check. Nothing is emailed until you tap Send.`),
      ...cards,
      ...(more ? [{ type: 'link' as const, href: '/invoices', label: 'All invoices' }] : []),
    ],
  };
}

const FILTER_WORDS: Record<InvoiceFilter, string> = { draft: 'draft', open: 'unpaid', overdue: 'overdue', paid: 'paid' };

async function findInvoices(tx: Database, organisationId: string, args: unknown, now: Date): Promise<ToolResult> {
  const parsed = findSchema.safeParse(args ?? {});
  if (!parsed.success) return { modelContent: { error: 'invalid_arguments' }, parts: [] };
  const { query, status } = parsed.data;
  const book = await receivables(tx, organisationId, now);
  const openIds = new Map(book.open.map((row) => [row.invoice.id, row]));
  let rows = book.invoices.filter((invoice) => {
    if (status === 'draft' || status === 'paid') return invoice.status === status;
    if (status === 'open') return openIds.has(invoice.id);
    if (status === 'overdue') return openIds.get(invoice.id)?.overdue === true;
    return true;
  });
  if (query) {
    const numbered = numberMatches(rows, query);
    const people = numbered.length ? [] : findByName([...new Map(rows.map((row) => [row.customerId, { id: row.customerId, name: row.customerName ?? '' }])).values()], query);
    const ids = new Set(people.map((row) => row.id));
    rows = numbered.length ? numbered : rows.filter((row) => ids.has(row.customerId));
  }
  rows.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  const word = status ? `${FILTER_WORDS[status]} ` : '';
  if (!rows.length) {
    return {
      modelContent: { count: 0 },
      parts: [
        text(query ? `I couldn't find ${status ? `any ${word}invoices` : 'an invoice'} for **${clip(query)}**.` : `You have no ${word}invoices.`),
        replies(DRAFT_INVOICE, ...(book.open.length ? [WHO_OWES] : [])),
      ],
    };
  }
  if (rows.length === 1) {
    const [invoice] = rows;
    return {
      modelContent: { count: 1, invoiceNumber: invoice.invoiceNumber, status: invoice.status },
      parts: [
        text(invoice.status === 'draft' ? `**${invoice.invoiceNumber}** is a draft. Review it, then send it.` : `Here is **${invoice.invoiceNumber}**.`),
        cardPart({ kind: 'invoice', invoiceId: invoice.id }),
      ],
    };
  }
  const label = (invoice: InvoiceDto) => chip(`${invoice.invoiceNumber} · ${clip(invoice.customerName ?? 'Customer')} · ${money(invoice.total, invoice.currency)}`);
  return {
    modelContent: { count: rows.length, invoices: rows.slice(0, 6).map((row) => ({ number: row.invoiceNumber, status: row.status })) },
    parts: [
      text(`You have ${rows.length} ${word}invoices${query ? ` for **${clip(query)}**` : ''}. ${rows.length > 6 ? 'Here are the latest. ' : ''}Tap one to open it here.`),
      replies(...rows.slice(0, 6).map((invoice): [string, string] => [label(invoice), `Show invoice ${invoice.invoiceNumber}`])),
      { type: 'link', href: '/invoices', label: 'All invoices' },
    ],
  };
}

/** The customer's newest invoice, or the reply to show when there is none or more than one customer fits. */
export async function lastInvoiceFor(tx: Database, organisationId: string, query: string | undefined): Promise<{ invoice: InvoiceDto } | ToolResult> {
  const newest = (await invoicesRepo.listInvoices(tx, organisationId))
    .filter((invoice) => !['cancelled', 'void'].includes(invoice.status))
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  const billed = [...new Map(newest.map((invoice) => [invoice.customerId, { id: invoice.customerId, name: clip(invoice.customerName ?? 'Customer') }])).values()];
  const people = query ? findByName(billed, query) : billed;
  const only = people.length === 1 ? newest.find((invoice) => invoice.customerId === people[0].id) : undefined;
  if (only) {
    const invoice = await invoicesRepo.getInvoice(tx, organisationId, only.id);
    if (invoice) return { invoice };
  }
  if (people.length > 1) {
    return {
      modelContent: { ambiguous: people.slice(0, 6).map((row) => row.name) },
      parts: [text('Whose last invoice should I copy?'), replies(...people.slice(0, 6).map((row): [string, string] => [chip(row.name), `Repeat the last invoice for ${row.name}`.slice(0, 200)]))],
    };
  }
  return {
    modelContent: { count: 0 },
    parts: [text(query ? `There is no earlier invoice for **${clip(query)}** to copy.` : 'There is no earlier invoice to copy yet.'), replies(DRAFT_INVOICE)],
  };
}

export async function executeActionTool(tx: Database, organisationId: string, call: AssistantToolCall, now: Date): Promise<ToolResult | null> {
  switch (call.name) {
    case 'prepare_expense': return prepareExpense(tx, organisationId, call.arguments, now);
    case 'prepare_payment': return preparePayment(tx, organisationId, call.arguments, now);
    case 'prepare_reminder': return prepareReminder(tx, organisationId, call.arguments, now);
    case 'find_invoices': return findInvoices(tx, organisationId, call.arguments, now);
    case 'open_screen': {
      const parsed = z.object({ screen: z.enum(SCREEN_NAMES) }).safeParse(call.arguments ?? {});
      if (!parsed.success) return { modelContent: { error: 'invalid_arguments' }, parts: [] };
      const [href, label] = SCREENS[parsed.data.screen];
      return { modelContent: { opened: parsed.data.screen }, parts: [text(`You can do that in **${label}**.`), { type: 'link', href, label }] };
    }
    default: return null;
  }
}

/** Up to six first taps for an empty chat, led by whatever needs the owner's attention today. */
export async function assistantStarters(tx: Database, organisationId: string, now: Date) {
  const book = await receivables(tx, organisationId, now);
  const drafts = book.invoices.filter((invoice) => invoice.status === 'draft').length;
  const items: Array<[string, string]> = [
    ...(book.overdue.length ? [[`Remind ${book.overdue.length} overdue`, 'Send a payment reminder for overdue invoices'] as [string, string]] : []),
    ...(drafts ? [[drafts === 1 ? 'Send my draft invoice' : `Review ${drafts} draft invoices`, 'Show my draft invoices'] as [string, string]] : []),
    DRAFT_INVOICE,
    ['Draft a quote', 'Draft a quote'],
    ...(book.open.length ? [['Record a payment', 'Record a payment'] as [string, string]] : []),
    ['Add an expense', 'Add an expense'],
    WHO_OWES,
    ['Business summary', 'Give me a business summary'],
  ];
  return { replies: items.slice(0, 6).map(([label, message]) => ({ label, message, mode: 'send' as const })) };
}
