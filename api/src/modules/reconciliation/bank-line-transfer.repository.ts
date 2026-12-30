import { and, eq, gte, like, lte, ne } from 'drizzle-orm';
import type { BankTransactionDto } from '@ledgercraft/contracts';
import type { Database } from '../../db/client';
import { accounts, journalEntryLines } from '../../db/schema/accounts';
import { bankTransactionAttachments, bankTransactions, bankTransfers } from '../../db/schema/bank';
import { toTxDto } from '../bank/bank.repository';

/** Bank transfers normally clear within a few days, including a weekend. */
const CLEARING_DAYS = 7;
const DAY = 86_400_000;
const shift = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const distance = (a: string, b: string) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`));

type TransferRow = typeof bankTransfers.$inferSelect;
export type TransferPlaceholder = { transfer: TransferRow; leg: BankTransactionDto };

/** Open lines on the other account that could be the other half, closest date first. */
export async function counterpartLines(tx: Database, organisationId: string, line: BankTransactionDto, otherAccountId: string) {
  const rows = await tx.select().from(bankTransactions).where(and(
    eq(bankTransactions.organisationId, organisationId), eq(bankTransactions.bankAccountId, otherAccountId),
    eq(bankTransactions.type, line.type === 'debit' ? 'credit' : 'debit'), eq(bankTransactions.amount, line.amount),
    eq(bankTransactions.isReconciled, false), ne(bankTransactions.source, 'transfer'),
    gte(bankTransactions.transactionDate, shift(line.transactionDate, -CLEARING_DAYS)),
    lte(bankTransactions.transactionDate, shift(line.transactionDate, CLEARING_DAYS)),
  ));
  return rows.map(toTxDto).sort((a, b) => distance(a.transactionDate, line.transactionDate) - distance(b.transactionDate, line.transactionDate));
}

/** A side of an earlier transfer with the other account, recorded here before this line was imported. */
export async function placeholderFor(tx: Database, organisationId: string, line: BankTransactionDto, otherAccountId: string): Promise<TransferPlaceholder | undefined> {
  const [source, destination] = line.type === 'debit' ? [line.bankAccountId, otherAccountId] : [otherAccountId, line.bankAccountId];
  const rows = await tx.select({ transfer: bankTransfers, leg: bankTransactions }).from(bankTransactions).innerJoin(bankTransfers, and(
    eq(bankTransfers.organisationId, organisationId), eq(bankTransfers.id, bankTransactions.transferId),
  )).where(and(
    eq(bankTransactions.organisationId, organisationId), eq(bankTransactions.bankAccountId, line.bankAccountId),
    eq(bankTransactions.source, 'transfer'), eq(bankTransactions.type, line.type), eq(bankTransactions.amount, line.amount),
    eq(bankTransfers.sourceAccountId, source), eq(bankTransfers.destinationAccountId, destination),
    eq(bankTransfers.currency, bankTransfers.destinationCurrency),
    gte(bankTransactions.transactionDate, shift(line.transactionDate, -CLEARING_DAYS)),
    lte(bankTransactions.transactionDate, shift(line.transactionDate, CLEARING_DAYS)),
  ));
  const [closest] = rows.sort((a, b) => distance(a.leg.transactionDate, line.transactionDate) - distance(b.leg.transactionDate, line.transactionDate));
  return closest && { transfer: closest.transfer, leg: toTxDto(closest.leg) };
}

export async function insertTransferRecord(tx: Database, ctx: { organisationId: string; userId: string }, line: BankTransactionDto, otherAccountId: string, currency: string) {
  const [sourceAccountId, destinationAccountId] = line.type === 'debit' ? [line.bankAccountId, otherAccountId] : [otherAccountId, line.bankAccountId];
  const [row] = await tx.insert(bankTransfers).values({
    organisationId: ctx.organisationId, userId: ctx.userId, sourceAccountId, destinationAccountId, transactionDate: line.transactionDate,
    amount: line.amount, currency, destinationCurrency: currency, destinationAmount: line.amount, description: line.description, reference: line.reference,
  }).returning();
  if (!row) throw new Error('Failed to record bank transfer');
  return row;
}

/** Stands in for the other account's line until that statement is imported. */
export async function insertPlaceholder(tx: Database, ctx: { organisationId: string; userId: string }, transfer: TransferRow, leg: { bankAccountId: string; type: 'debit' | 'credit'; balance: string }) {
  await tx.insert(bankTransactions).values({
    ...leg, organisationId: ctx.organisationId, userId: ctx.userId, transactionDate: transfer.transactionDate, description: transfer.description, reference: transfer.reference,
    amount: transfer.amount, category: 'Transfer', paymentMethod: 'bank_transfer', source: 'transfer', transferId: transfer.id, isReconciled: true,
  });
}

/** Remove a placeholder; anything attached to it moves to the line taking its place. */
export async function removePlaceholder(tx: Database, organisationId: string, id: string, keepAttachmentsOn: string) {
  await tx.update(bankTransactionAttachments).set({ transactionId: keepAttachmentsOn })
    .where(and(eq(bankTransactionAttachments.organisationId, organisationId), eq(bankTransactionAttachments.transactionId, id)));
  await tx.delete(bankTransactions).where(and(eq(bankTransactions.organisationId, organisationId), eq(bankTransactions.id, id), eq(bankTransactions.source, 'transfer')));
}

export async function setTransferLink(tx: Database, organisationId: string, id: string, transferId: string | null) {
  await tx.update(bankTransactions).set({ transferId, isReconciled: transferId !== null, updatedAt: new Date() })
    .where(and(eq(bankTransactions.organisationId, organisationId), eq(bankTransactions.id, id)));
}

export async function transferWithLegs(tx: Database, organisationId: string, id: string) {
  const [transfer] = await tx.select().from(bankTransfers).where(and(eq(bankTransfers.organisationId, organisationId), eq(bankTransfers.id, id)));
  if (!transfer) return undefined;
  const legs = await tx.select().from(bankTransactions).where(and(eq(bankTransactions.organisationId, organisationId), eq(bankTransactions.transferId, id)));
  return { transfer, legs: legs.map(toTxDto) };
}

export async function deleteTransferRecord(tx: Database, organisationId: string, id: string) {
  await tx.delete(bankTransfers).where(and(eq(bankTransfers.organisationId, organisationId), eq(bankTransfers.id, id)));
}

/** Ledger accounts of the banks a journal moves money on. */
export async function journalBankAccounts(tx: Database, organisationId: string, journalEntryId: string) {
  const rows = await tx.select({ id: accounts.id }).from(journalEntryLines).innerJoin(accounts, and(eq(accounts.organisationId, organisationId), eq(accounts.id, journalEntryLines.accountId)))
    .where(and(eq(journalEntryLines.organisationId, organisationId), eq(journalEntryLines.journalEntryId, journalEntryId), like(accounts.accountNumber, 'BANK-%')));
  return new Set(rows.map((row) => row.id));
}
