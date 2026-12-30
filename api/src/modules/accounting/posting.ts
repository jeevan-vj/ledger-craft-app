import { isGstClearing } from './gst-settlement-types';
import { assertAccountingDateOpen } from './period-lock';
import { assertGstSourceOpen, gstJournalChecks } from '../tax/gst-period-lock';
import { and, eq } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import type { Database } from '../../db/client';
import { accounts, journalEntries, journalEntryLines } from '../../db/schema/accounts';
import { decimal, roundMoney } from '../invoices/money';
import { apiError } from '../../http-error';
import { postingTouchesClosedBank } from './bank-close.repository';
import { bankLedgerClass, bankLedgerCode } from './bank-ledger-class';

export type PostingContext = { organisationId: string; userId: string };
export type PostingLine = { accountId: string; description: string; debit: string; credit: string };

export async function assertOpenBankPostingDate(tx: Database, organisationId: string, date: string, accountIds: string[]) {
  const parsed = new Date(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw apiError(422, 'INVALID_POSTING_DATE', 'Choose a valid posting date in YYYY-MM-DD format.');
  }
  await assertAccountingDateOpen(tx, organisationId, date);
  if (await postingTouchesClosedBank(tx, organisationId, date, accountIds)) {
    throw apiError(409, 'BANK_STATEMENT_CLOSED', 'This posting would change a completed bank statement. Use a date after the completed statement cutoff.');
  }
}

/** GST from filed returns that is owed to IRD, less payments and refunds. */
export const GST_IRD_ACCOUNT = 'GST-IRD';

/** Holds imported and manual bank lines until they are matched or coded. */
export const BANK_HOLDING_ACCOUNT = 'SUSPENSE';

const SYSTEM_ACCOUNTS: Record<string, { name: string; type: string; accountClass: string; normalBalance: string }> = {
  '1110': { name: 'Bank Account - Current', type: 'bank', accountClass: 'asset', normalBalance: 'debit' },
  '1130': { name: 'Stripe Clearing', type: 'bank', accountClass: 'asset', normalBalance: 'debit' },
  [BANK_HOLDING_ACCOUNT]: { name: 'Bank Items to Reconcile', type: 'asset', accountClass: 'asset', normalBalance: 'debit' },
  '1200': { name: 'Accounts Receivable', type: 'asset', accountClass: 'asset', normalBalance: 'debit' },
  '2100': { name: 'Accounts Payable', type: 'liability', accountClass: 'liability', normalBalance: 'credit' },
  '2150': { name: 'GST Paid on Purchases', type: 'asset', accountClass: 'asset', normalBalance: 'debit' },
  '2200': { name: 'GST Collected on Sales', type: 'liability', accountClass: 'liability', normalBalance: 'credit' },
  [GST_IRD_ACCOUNT]: { name: 'GST Payable to IRD', type: 'liability', accountClass: 'liability', normalBalance: 'credit' },
  '3100': { name: 'Owner Drawings', type: 'equity', accountClass: 'equity', normalBalance: 'credit' },
  '4900': { name: 'Other Income', type: 'revenue', accountClass: 'revenue', normalBalance: 'credit' },
  '5000': { name: 'Operating Expenses', type: 'expense', accountClass: 'expense', normalBalance: 'debit' },
  '5100': { name: 'Merchant and Platform Fees', type: 'expense', accountClass: 'expense', normalBalance: 'debit' },
};

export async function systemAccount(tx: Database, ctx: PostingContext, accountNumber: keyof typeof SYSTEM_ACCOUNTS) {
  const [existing] = await tx.select().from(accounts).where(and(eq(accounts.organisationId, ctx.organisationId), eq(accounts.accountNumber, accountNumber)));
  if (existing) return existing.id;
  const [row] = await tx.insert(accounts).values({ organisationId: ctx.organisationId, userId: ctx.userId, accountNumber, ...SYSTEM_ACCOUNTS[accountNumber] }).returning();
  if (!row) throw new Error(`Failed to create system account ${accountNumber}`);
  return row.id;
}

export async function bankLedgerAccount(tx: Database, ctx: PostingContext, bankAccount: { id: string; accountName: string; accountType: string; currency: string }) {
  const accountNumber = bankLedgerCode(bankAccount.id);
  const [existing] = await tx.select().from(accounts).where(and(eq(accounts.organisationId, ctx.organisationId), eq(accounts.accountNumber, accountNumber)));
  if (existing) return existing.id;
  const [row] = await tx.insert(accounts).values({ organisationId: ctx.organisationId, userId: ctx.userId, accountNumber, name: bankAccount.accountName, ...bankLedgerClass(bankAccount.accountType), currency: bankAccount.currency }).returning();
  if (!row) throw new Error('Failed to create bank ledger account');
  return row.id;
}

export async function postBalancedEntry(tx: Database, ctx: PostingContext, input: { date: string; description: string; referenceType: string; referenceId: string; lines: PostingLine[] }) {
  const [existing] = await tx.select({ id: journalEntries.id }).from(journalEntries).where(and(eq(journalEntries.organisationId, ctx.organisationId), eq(journalEntries.referenceType, input.referenceType), eq(journalEntries.referenceId, input.referenceId), eq(journalEntries.status, 'posted')));
  if (existing) return existing.id;
  if (!isGstClearing(input.referenceType)) await assertGstSourceOpen(tx, ctx.organisationId, await gstJournalChecks(tx, ctx.organisationId, input.date, input.lines.map((line) => line.accountId)));
  await assertOpenBankPostingDate(tx, ctx.organisationId, input.date, input.lines.map(line => line.accountId));
  const debit = input.lines.reduce((sum, line) => sum.add(line.debit), decimal(0));
  const credit = input.lines.reduce((sum, line) => sum.add(line.credit), decimal(0));
  if (debit.compare(credit) !== 0 || debit.compare(0) <= 0) throw new HTTPException(500, { message: 'Journal entry is not balanced' });
  const [entry] = await tx.insert(journalEntries).values({ organisationId: ctx.organisationId, userId: ctx.userId, entryNumber: `JE-${input.date.slice(0, 4)}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`, entryDate: input.date, description: input.description, referenceType: input.referenceType, referenceId: input.referenceId, totalAmount: roundMoney(debit), status: 'posted' }).returning();
  if (!entry) throw new Error('Failed to create journal entry');
  await tx.insert(journalEntryLines).values(input.lines.map((line, index) => ({ organisationId: ctx.organisationId, journalEntryId: entry.id, accountId: line.accountId, description: line.description, debitAmount: roundMoney(line.debit), creditAmount: roundMoney(line.credit), lineOrder: index + 1 })));
  return entry.id;
}

export async function reversePosting(tx: Database, ctx: PostingContext, input: { referenceType: string; referenceId: string; reversalType: string; date: string; description: string }) {
  const [source] = await tx.select().from(journalEntries).where(and(eq(journalEntries.organisationId, ctx.organisationId), eq(journalEntries.referenceType, input.referenceType), eq(journalEntries.referenceId, input.referenceId), eq(journalEntries.status, 'posted')));
  if (!source) return;
  await assertAccountingDateOpen(tx, ctx.organisationId, source.entryDate, input.date);
  const lines = await tx.select().from(journalEntryLines).where(and(eq(journalEntryLines.organisationId, ctx.organisationId), eq(journalEntryLines.journalEntryId, source.id)));
  await postBalancedEntry(tx, ctx, { date: input.date, description: input.description, referenceType: input.reversalType, referenceId: source.id, lines: lines.map((line) => ({ accountId: line.accountId, description: input.description, debit: line.creditAmount, credit: line.debitAmount })) });
  await tx.update(journalEntries).set({ status: 'reversed', updatedAt: new Date() }).where(and(eq(journalEntries.organisationId, ctx.organisationId), eq(journalEntries.id, source.id)));
}
