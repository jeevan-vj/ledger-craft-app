import { type AssistantPart, type AssistantProposal } from '@ledgercraft/contracts';
import { eq } from 'drizzle-orm';
import type { Database } from '../../db/client';
import { organisationLocalizationSettings } from '../../db/schema/currency';
import { DEFAULT_ORGANISATION_TIMEZONE, localDateIn } from '../accounting/organisation-date';
import * as customersRepo from '../customers/customers.repository';
import * as invoicesRepo from '../invoices/invoices.repository';
import { decimal, roundMoney } from '../invoices/money';

/** Pieces shared by the assistant tools: reply parts, name matching, and the open-invoice list. */

export type ToolResult = {
  modelContent: unknown;
  parts: AssistantPart[];
  proposal?: AssistantProposal;
  /** Shown only when nothing else in the turn already covers it (a single search match). */
  summary?: AssistantPart;
};

export function clip(value: string): string {
  const trimmed = value.trim().slice(0, 200);
  return trimmed || 'Item';
}

export function matches(query: string, name: string): boolean {
  const target = name.toLocaleLowerCase();
  return query.trim().toLocaleLowerCase().split(/\s+/).every((word) => target.includes(word));
}

/** Rows whose name matches, up to eight. One exact name wins, so picking "Sarah" is not asked again because of "Sarah Chen". */
export function findByName<T extends { name: string }>(rows: readonly T[], query: string): T[] {
  const wanted = query.trim().toLocaleLowerCase();
  const exact = rows.filter((row) => row.name.trim().toLocaleLowerCase() === wanted);
  if (exact.length === 1) return exact;
  return rows.filter((row) => matches(query, row.name)).slice(0, 8);
}

export async function clock(tx: Database, organisationId: string, now: Date) {
  const [settings] = await tx.select({
    timezone: organisationLocalizationSettings.timezone,
    baseCurrency: organisationLocalizationSettings.baseCurrency,
  }).from(organisationLocalizationSettings)
    .where(eq(organisationLocalizationSettings.organisationId, organisationId))
    .limit(1);
  const timeZone = settings?.timezone ?? DEFAULT_ORGANISATION_TIMEZONE;
  return { timeZone, today: localDateIn(now, timeZone), currency: settings?.baseCurrency ?? 'NZD' };
}

export function subtitle(value: string | null | undefined): { subtitle?: string } {
  const trimmed = (value ?? '').trim().slice(0, 120);
  return trimmed ? { subtitle: trimmed } : {};
}

/** "$95.00 / hr" for a priced item, nothing for an unpriced one. */
export function itemPriceText(item: { salePrice: string | null; unit: string | null }): string | null {
  if (!item.salePrice) return null;
  return `$${roundMoney(item.salePrice)}${item.unit?.trim() ? ` / ${item.unit.trim().slice(0, 20)}` : ''}`;
}

export type CustomerRow = { id: string; name: string; email?: string | null };
export type ItemRow = { id: string; name: string; salePrice: string | null; unit: string | null };

export const NEW_CUSTOMER_ROW = { action: 'new_customer', label: '+ New customer' } as const;
export const CUSTOM_ITEM_ROW = { action: 'custom_item', label: '+ Custom item' } as const;

export function customerPicks(rows: readonly CustomerRow[], prompt: string): AssistantPart {
  return {
    type: 'quick_picks',
    field: 'customerId',
    prompt,
    options: rows.slice(0, 8).map((row) => ({ id: row.id, label: clip(row.name), ...subtitle(row.email) })),
    allowCustom: { ...NEW_CUSTOMER_ROW },
  };
}

export function itemPicks(rows: readonly ItemRow[], prompt: string): AssistantPart {
  return {
    type: 'quick_picks',
    field: 'itemId',
    prompt,
    options: rows.slice(0, 8).map((row) => ({ id: row.id, label: clip(row.name), ...subtitle(itemPriceText(row)) })),
    allowCustom: { ...CUSTOM_ITEM_ROW },
  };
}

export function replies(...items: Array<[label: string, message: string, mode?: 'send' | 'prefill']>): AssistantPart {
  return { type: 'suggested_replies', replies: items.map(([label, message, mode = 'send']) => ({ label, message, mode })) };
}

/** The tappable answers for the first thing a needs-input proposal still lacks. */
export function proposalReplies(missing: readonly string[]): AssistantPart | null {
  if (missing.includes('taxInclusive')) return replies(['Plus GST', 'Plus GST'], ['Including GST', 'Including GST']);
  if (missing.includes('dueDate')) return replies(['Due in 7 days', 'Due in 7 days'], ['Due in 14 days', 'Due in 14 days'], ['Due Friday', 'Due Friday']);
  if (missing.some((field) => /^lines\.\d+\.rate$/.test(field))) return replies(['Set price…', 'At $', 'prefill']);
  return null;
}

export function itemSummary(item: { name: string; salePrice: string | null; unit: string | null }): string {
  if (!item.salePrice) return `Found item **${item.name}** (no saved price).`;
  return `Found item **${item.name}** ($${roundMoney(item.salePrice)}${item.unit ? ` / ${clip(item.unit)}` : ''}).`;
}

export const CLOSED_STATUSES = new Set<string>(['draft', 'cancelled', 'void', 'paid']);

export type InvoiceRow = Awaited<ReturnType<typeof invoicesRepo.listInvoices>>[number];
export type Receivable = { invoice: InvoiceRow; customerName: string; overdue: boolean };

function sumBalances(rows: readonly Receivable[]): string | null {
  const currencies = new Set(rows.map((row) => row.invoice.currency));
  if (currencies.size !== 1) return null;
  return roundMoney(rows.reduce((sum, row) => sum.add(row.invoice.balanceDue), decimal(0)));
}

/** Open receivables only: issued, not paid, cancelled, or void, with a balance left. Read-only. */
export async function receivables(tx: Database, organisationId: string, now: Date) {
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

export function receivableLabel(row: Receivable): string {
  const base = `${row.invoice.invoiceNumber} · ${row.customerName} · ${roundMoney(row.invoice.balanceDue)} ${row.invoice.currency}`;
  const suffix = row.overdue ? ' (Overdue)' : '';
  return base.length + suffix.length <= 80 ? `${base}${suffix}` : `${base.slice(0, 79 - suffix.length)}…${suffix}`;
}

export function countText(count: number): string {
  return `${count} ${count === 1 ? 'invoice' : 'invoices'}`;
}

export function amountText(count: number, total: string | null, currencies: readonly string[], empty: string): string {
  if (count === 0) return empty;
  return total ? `${countText(count)} · ${total} ${currencies[0]}` : `${countText(count)} in more than one currency`;
}
