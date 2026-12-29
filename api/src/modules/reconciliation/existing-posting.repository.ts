import { and, eq, getTableColumns, gte, inArray, like, lt, lte, not, or } from 'drizzle-orm';
import type { CreateReconciliationMatchRequest } from '@ledgercraft/contracts';
import type { Database } from '../../db/client';
import { accounts, journalEntries, journalEntryLines } from '../../db/schema/accounts';
import { reconciliationMatches, reconciliationSessions, reconciliationSupplierPaymentLinks } from '../../db/schema/reconciliation';
import { bankTransactionDocumentConnections, bankTransactions, bankTransactionSplits } from '../../db/schema/bank';
import { systemAccount, type PostingContext } from '../accounting/posting';
import { decimal, roundMoney } from '../invoices/money';

export async function bankLedgerBalance(tx: Database, organisationId: string, bankId: string, date: string, before = false) {
  const rows = await tx.select({ debit: journalEntryLines.debitAmount, credit: journalEntryLines.creditAmount })
    .from(journalEntryLines).innerJoin(journalEntries, and(eq(journalEntries.id, journalEntryLines.journalEntryId), eq(journalEntries.organisationId, organisationId)))
    .innerJoin(accounts, and(eq(accounts.id, journalEntryLines.accountId), eq(accounts.organisationId, organisationId)))
    .where(and(eq(journalEntryLines.organisationId, organisationId), inArray(journalEntries.status, ['posted', 'reversed']),
      eq(accounts.accountNumber, `BANK-${bankId.slice(0, 8).toUpperCase()}`),
      before ? lt(journalEntries.entryDate, date) : lte(journalEntries.entryDate, date)));
  return { hasEntries: rows.length > 0, balance: roundMoney(rows.reduce((sum, row) => sum.add(row.debit).sub(row.credit), decimal(0))) };
}

/** The account a bank line was first posted against, which reconciling must clear.
 * New lines use the holding account; lines posted by earlier releases used
 * 4900 or 5000, and their journals are never rewritten. */
export async function bankLineContraAccount(tx: Database, ctx: PostingContext, transaction: { id: string; type: 'debit' | 'credit' }) {
  const [line] = await tx.select({ accountId: accounts.id })
    .from(journalEntryLines).innerJoin(journalEntries, and(eq(journalEntries.id, journalEntryLines.journalEntryId), eq(journalEntries.organisationId, ctx.organisationId)))
    .innerJoin(accounts, and(eq(accounts.id, journalEntryLines.accountId), eq(accounts.organisationId, ctx.organisationId)))
    .where(and(eq(journalEntryLines.organisationId, ctx.organisationId), eq(journalEntries.status, 'posted'),
      eq(journalEntries.referenceType, 'bank_transaction'), eq(journalEntries.referenceId, transaction.id), not(like(accounts.accountNumber, 'BANK-%'))));
  return line?.accountId ?? systemAccount(tx, ctx, transaction.type === 'credit' ? '4900' : '5000');
}

/** Unreconciled lines dated inside a statement. Lines split or linked through
 * transaction details cannot be reconciled later, so they are counted apart. */
export async function openStatementLines(tx: Database, organisationId: string, bankId: string, from: string, to: string) {
  const inStatement = and(eq(bankTransactions.organisationId, organisationId), eq(bankTransactions.bankAccountId, bankId),
    eq(bankTransactions.isReconciled, false), gte(bankTransactions.transactionDate, from), lte(bankTransactions.transactionDate, to));
  const rows = await tx.select({ id: bankTransactions.id }).from(bankTransactions).where(inStatement);
  const split = await tx.select({ id: bankTransactions.id }).from(bankTransactions).innerJoin(bankTransactionSplits, and(
    eq(bankTransactionSplits.organisationId, organisationId), eq(bankTransactionSplits.transactionId, bankTransactions.id))).where(inStatement);
  const linked = await tx.select({ id: bankTransactions.id }).from(bankTransactions).innerJoin(bankTransactionDocumentConnections, and(
    eq(bankTransactionDocumentConnections.organisationId, organisationId), eq(bankTransactionDocumentConnections.transactionId, bankTransactions.id))).where(inStatement);
  const allocated = new Set([...split, ...linked].map((row) => row.id)).size;
  return { open: rows.length - allocated, allocated };
}

export async function hasCompletedStatement(tx: Database, organisationId: string, bankId: string, date: string) {
  const rows = await tx.select({ id: reconciliationSessions.id }).from(reconciliationSessions).where(and(
    eq(reconciliationSessions.organisationId, organisationId), eq(reconciliationSessions.bankAccountId, bankId),
    inArray(reconciliationSessions.status, ['completed', 'locked']),
    lte(reconciliationSessions.statementStartDate, date), gte(reconciliationSessions.statementEndDate, date),
  ));
  return rows.length > 0;
}

export async function confirmedMatches(tx: Database, organisationId: string, input: CreateReconciliationMatchRequest) {
  return tx.select({ ...getTableColumns(reconciliationMatches), billPaymentId: reconciliationSupplierPaymentLinks.billPaymentId }).from(reconciliationMatches)
    .leftJoin(reconciliationSupplierPaymentLinks, and(eq(reconciliationSupplierPaymentLinks.organisationId, organisationId), eq(reconciliationSupplierPaymentLinks.matchId, reconciliationMatches.id))).where(and(
    eq(reconciliationMatches.organisationId, organisationId), eq(reconciliationMatches.status, 'confirmed'),
    or(eq(reconciliationMatches.bankTransactionId, input.bankTransactionId),
      eq(input.bookItemType === 'credit_refund' ? reconciliationMatches.journalEntryId : input.bookItemType === 'payment' ? reconciliationMatches.paymentId : input.bookItemType === 'bill_payment' ? reconciliationSupplierPaymentLinks.billPaymentId : reconciliationMatches.expenseId, input.bookItemId)),
  ));
}

export async function postedCashLines(tx: Database, organisationId: string, type: 'payment' | 'bill_payment' | 'expense' | 'credit_refund', id: string) {
  return tx.select({ accountId: accounts.id, debit: journalEntryLines.debitAmount, credit: journalEntryLines.creditAmount })
    .from(journalEntryLines).innerJoin(journalEntries, and(eq(journalEntries.id, journalEntryLines.journalEntryId), eq(journalEntries.organisationId, organisationId)))
    .innerJoin(accounts, and(eq(accounts.id, journalEntryLines.accountId), eq(accounts.organisationId, organisationId)))
    .where(and(eq(journalEntryLines.organisationId, organisationId), eq(journalEntries.status, 'posted'),
      eq(journalEntries.referenceType, type === 'credit_refund' ? 'credit_note_refund' : type === 'payment' ? 'invoice_payment' : type === 'bill_payment' ? 'bill_payment' : 'expense'),
      eq(type === 'credit_refund' ? journalEntries.id : journalEntries.referenceId, id), inArray(accounts.type, ['bank', 'cash', 'credit_card', 'loan'])));
}

export async function rejectTransactionMatches(tx: Database, organisationId: string, transactionId: string) {
  await tx.update(reconciliationMatches).set({ status: 'rejected' }).where(and(
    eq(reconciliationMatches.organisationId, organisationId), eq(reconciliationMatches.bankTransactionId, transactionId),
    eq(reconciliationMatches.status, 'confirmed'),
  ));
}
