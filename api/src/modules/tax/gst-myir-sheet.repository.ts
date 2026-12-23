import { and, eq, inArray } from 'drizzle-orm';
import type { Database } from '../../db/client';
import { journalEntries } from '../../db/schema/accounts';
import { creditNoteRefunds, creditNotes } from '../../db/schema/credit-notes';
import { customers } from '../../db/schema/customers';
import { expenses } from '../../db/schema/expenses';
import { invoices } from '../../db/schema/invoices';
import { payments } from '../../db/schema/payments';
import { billPayments, bills, vendors } from '../../db/schema/purchases';
import { customsGstEntries } from '../../db/schema/tax';

export type GstReferenceKind = 'invoice' | 'bill' | 'expense' | 'credit_note' | 'payment' | 'bill_payment' | 'credit_note_refund' | 'customs_gst' | 'journal';
export type GstSourceReference = { reference: string | null; counterparty: string | null; parentId?: string };

/** Durable Object SQLite allows 100 bound parameters in one statement. */
const CHUNK = 90;

/**
 * Names for the drill-down only: document numbers and counterparties. No amount, tax or date is read here.
 * Every query, including each join, is limited to the session's organisation.
 */
export async function gstSourceReferences(tx: Database, organisationId: string, kind: GstReferenceKind, ids: string[]): Promise<Map<string, GstSourceReference>> {
  const found = new Map<string, GstSourceReference>();
  const unique = [...new Set(ids)];
  for (let start = 0; start < unique.length; start += CHUNK) {
    for (const { id, ...row } of await lookup(tx, organisationId, kind, unique.slice(start, start + CHUNK))) found.set(id, row);
  }
  return found;
}

async function lookup(tx: Database, organisationId: string, kind: GstReferenceKind, ids: string[]): Promise<Array<GstSourceReference & { id: string }>> {
  const customer = and(eq(customers.id, invoices.customerId), eq(customers.organisationId, organisationId));
  const vendor = and(eq(vendors.id, bills.vendorId), eq(vendors.organisationId, organisationId));
  switch (kind) {
    case 'invoice':
      return tx.select({ id: invoices.id, reference: invoices.invoiceNumber, counterparty: customers.name }).from(invoices)
        .leftJoin(customers, customer).where(and(eq(invoices.organisationId, organisationId), inArray(invoices.id, ids)));
    case 'bill':
      return tx.select({ id: bills.id, reference: bills.billNumber, counterparty: vendors.name }).from(bills)
        .leftJoin(vendors, vendor).where(and(eq(bills.organisationId, organisationId), inArray(bills.id, ids)));
    case 'expense':
      return tx.select({ id: expenses.id, reference: expenses.description, counterparty: expenses.vendorName }).from(expenses)
        .where(and(eq(expenses.organisationId, organisationId), inArray(expenses.id, ids)));
    case 'credit_note':
      return tx.select({ id: creditNotes.id, reference: creditNotes.creditNoteNumber, counterparty: customers.name, parentId: creditNotes.invoiceId }).from(creditNotes)
        .leftJoin(customers, and(eq(customers.id, creditNotes.customerId), eq(customers.organisationId, organisationId)))
        .where(and(eq(creditNotes.organisationId, organisationId), inArray(creditNotes.id, ids)));
    case 'credit_note_refund':
      return tx.select({ id: creditNoteRefunds.id, reference: creditNotes.creditNoteNumber, counterparty: customers.name, parentId: creditNotes.invoiceId }).from(creditNoteRefunds)
        .innerJoin(creditNotes, and(eq(creditNotes.id, creditNoteRefunds.creditNoteId), eq(creditNotes.organisationId, organisationId)))
        .leftJoin(customers, and(eq(customers.id, creditNotes.customerId), eq(customers.organisationId, organisationId)))
        .where(and(eq(creditNoteRefunds.organisationId, organisationId), inArray(creditNoteRefunds.id, ids)));
    case 'payment':
      return (await tx.select({ id: payments.id, number: payments.referenceNumber, invoice: invoices.invoiceNumber, counterparty: customers.name, parentId: invoices.id }).from(payments)
        .innerJoin(invoices, and(eq(invoices.id, payments.invoiceId), eq(invoices.organisationId, organisationId)))
        .leftJoin(customers, customer).where(and(eq(payments.organisationId, organisationId), inArray(payments.id, ids))))
        .map(({ number, invoice, ...row }) => ({ ...row, reference: number ? `${number} (${invoice})` : invoice }));
    case 'bill_payment':
      return (await tx.select({ id: billPayments.id, number: billPayments.referenceNumber, bill: bills.billNumber, counterparty: vendors.name, parentId: bills.id }).from(billPayments)
        .innerJoin(bills, and(eq(bills.id, billPayments.billId), eq(bills.organisationId, organisationId)))
        .leftJoin(vendors, vendor).where(and(eq(billPayments.organisationId, organisationId), inArray(billPayments.id, ids))))
        .map(({ number, bill, ...row }) => ({ ...row, reference: number ? `${number} (${bill})` : bill }));
    case 'customs_gst':
      return (await tx.select({ id: customsGstEntries.id, reference: customsGstEntries.reference }).from(customsGstEntries)
        .where(and(eq(customsGstEntries.organisationId, organisationId), inArray(customsGstEntries.id, ids)))).map((row) => ({ ...row, counterparty: 'NZ Customs' }));
    case 'journal':
      return (await tx.select({ id: journalEntries.id, reference: journalEntries.entryNumber }).from(journalEntries)
        .where(and(eq(journalEntries.organisationId, organisationId), inArray(journalEntries.id, ids)))).map((row) => ({ ...row, counterparty: null }));
  }
}
