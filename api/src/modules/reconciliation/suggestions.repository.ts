import { and, eq, inArray, ne } from 'drizzle-orm';
import type { Database } from '../../db/client';
import { accounts, journalEntries, journalEntryLines } from '../../db/schema/accounts';
import { customers } from '../../db/schema/customers';
import { expenses } from '../../db/schema/expenses';
import { invoices } from '../../db/schema/invoices';
import { payments } from '../../db/schema/payments';
import { billPayments, bills, vendors } from '../../db/schema/purchases';
import { reconciliationMatches, reconciliationSupplierPaymentLinks } from '../../db/schema/reconciliation';
import { decimal, roundMoney } from '../invoices/money';
import { codedExpenseIds } from './bank-line-gst';

export type SuggestionCandidate = {
  id: string;
  type: 'invoice' | 'bill' | 'expense' | 'payment' | 'bill_payment';
  date: string;
  description: string;
  reference: string | null;
  counterparty: string | null;
  amount: string;
};

/** Book settlements already confirmed against a statement row. */
async function confirmedSettlementIds(tx: Database, organisationId: string) {
  const rows = await tx.select({
    paymentId: reconciliationMatches.paymentId,
    expenseId: reconciliationMatches.expenseId,
    billPaymentId: reconciliationSupplierPaymentLinks.billPaymentId,
  }).from(reconciliationMatches)
    .leftJoin(reconciliationSupplierPaymentLinks, and(
      eq(reconciliationSupplierPaymentLinks.organisationId, organisationId),
      eq(reconciliationSupplierPaymentLinks.matchId, reconciliationMatches.id),
    ))
    .where(and(eq(reconciliationMatches.organisationId, organisationId), eq(reconciliationMatches.status, 'confirmed')));
  return new Set(rows.flatMap((row) => [row.paymentId, row.expenseId, row.billPaymentId]));
}

/**
 * Settlements holding their own posted cash line, which matchExistingPosting
 * needs. Payments created by accepting a statement row have no cash journal, so
 * they are never offered again. Stripe clearing (1130) receipts reach the bank
 * as payouts, not as individual payments.
 */
async function settlementIdsWithCashJournal(tx: Database, organisationId: string, referenceType: 'invoice_payment' | 'bill_payment') {
  const rows = await tx.select({ id: journalEntries.referenceId }).from(journalEntryLines)
    .innerJoin(journalEntries, and(eq(journalEntries.organisationId, organisationId), eq(journalEntries.id, journalEntryLines.journalEntryId)))
    .innerJoin(accounts, and(eq(accounts.organisationId, organisationId), eq(accounts.id, journalEntryLines.accountId)))
    .where(and(
      eq(journalEntryLines.organisationId, organisationId),
      eq(journalEntries.status, 'posted'),
      eq(journalEntries.referenceType, referenceType),
      inArray(accounts.type, ['bank', 'cash', 'credit_card', 'loan']),
      ne(accounts.accountNumber, '1130'),
    ));
  return new Set(rows.map((row) => row.id));
}

export async function listCandidates(
  tx: Database,
  organisationId: string,
  direction: 'debit' | 'credit',
): Promise<SuggestionCandidate[]> {
  const confirmed = await confirmedSettlementIds(tx, organisationId);
  const coded = await codedExpenseIds(tx, organisationId);
  if (direction === 'credit') {
    const [rows, paymentRows, posted] = await Promise.all([
      tx.select({ invoice: invoices, customerName: customers.name })
        .from(invoices)
        .innerJoin(customers, and(eq(customers.organisationId, organisationId), eq(customers.id, invoices.customerId)))
        .where(eq(invoices.organisationId, organisationId)),
      tx.select({ payment: payments, invoiceNumber: invoices.invoiceNumber, customerName: customers.name })
        .from(payments)
        .innerJoin(invoices, and(eq(invoices.organisationId, organisationId), eq(invoices.id, payments.invoiceId)))
        .innerJoin(customers, and(eq(customers.organisationId, organisationId), eq(customers.id, invoices.customerId)))
        .where(and(eq(payments.organisationId, organisationId), eq(payments.status, 'completed'))),
      settlementIdsWithCashJournal(tx, organisationId, 'invoice_payment'),
    ]);
    return [
      ...paymentRows
        .filter(({ payment }) => posted.has(payment.id) && !confirmed.has(payment.id))
        .map(({ payment, invoiceNumber, customerName }) => ({
          id: payment.id,
          type: 'payment' as const,
          date: payment.paymentDate,
          description: `Recorded payment for invoice ${invoiceNumber}`,
          reference: payment.referenceNumber ?? invoiceNumber,
          counterparty: customerName,
          amount: roundMoney(payment.baseAmount ?? payment.amount),
        })),
      ...rows
        .filter(({ invoice }) => invoice.lifecycleStatus === 'active' && invoice.status !== 'draft' && decimal(invoice.balanceDue).compare(0) > 0)
        .map(({ invoice, customerName }) => ({
          id: invoice.id,
          type: 'invoice' as const,
          date: invoice.dueDate || invoice.date,
          description: `Invoice ${invoice.invoiceNumber}`,
          reference: invoice.externalNumber ?? invoice.invoiceNumber,
          counterparty: customerName,
          amount: roundMoney(invoice.balanceDue),
        })),
    ];
  }

  const [billRows, expenseRows, paymentRows, posted] = await Promise.all([
    tx.select({ bill: bills, vendorName: vendors.name })
      .from(bills)
      .innerJoin(vendors, and(eq(vendors.organisationId, organisationId), eq(vendors.id, bills.vendorId)))
      .where(eq(bills.organisationId, organisationId)),
    tx.select().from(expenses).where(eq(expenses.organisationId, organisationId)),
    tx.select({ payment: billPayments, billNumber: bills.billNumber, vendorName: vendors.name })
      .from(billPayments)
      .innerJoin(bills, and(eq(bills.organisationId, organisationId), eq(bills.id, billPayments.billId)))
      .innerJoin(vendors, and(eq(vendors.organisationId, organisationId), eq(vendors.id, bills.vendorId)))
      .where(and(eq(billPayments.organisationId, organisationId), eq(billPayments.status, 'completed'))),
    settlementIdsWithCashJournal(tx, organisationId, 'bill_payment'),
  ]);
  return [
    ...paymentRows
      .filter(({ payment }) => posted.has(payment.id) && !confirmed.has(payment.id))
      .map(({ payment, billNumber, vendorName }) => ({
        id: payment.id,
        type: 'bill_payment' as const,
        date: payment.paymentDate,
        description: `Recorded payment for bill ${billNumber}`,
        reference: payment.referenceNumber ?? billNumber,
        counterparty: vendorName,
        amount: roundMoney(payment.baseAmount ?? payment.amount),
      })),
    ...billRows
      .filter(({ bill }) => bill.lifecycleStatus === 'received' && decimal(bill.balanceDue).compare(0) > 0)
      .map(({ bill, vendorName }) => ({
        id: bill.id,
        type: 'bill' as const,
        date: bill.dueDate || bill.issueDate,
        description: `Bill ${bill.billNumber}`,
        reference: bill.vendorReference ?? bill.externalNumber ?? bill.billNumber,
        counterparty: vendorName,
        amount: roundMoney(bill.balanceDue),
      })),
    ...expenseRows
      .filter((expense) => expense.status === 'approved' && !confirmed.has(expense.id) && !coded.has(expense.id))
      .map((expense) => ({
        id: expense.id,
        type: 'expense' as const,
        date: expense.expenseDate,
        description: expense.description,
        reference: expense.vendorName ?? null,
        counterparty: expense.vendorName ?? null,
        amount: roundMoney(expense.amount),
      })),
  ];
}
