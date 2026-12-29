import type { BankAccountDto, BankTransactionDto } from '@ledgercraft/contracts';
import { isNzBusinessCountry } from '@ledgercraft/contracts';
import { and, eq, inArray, like } from 'drizzle-orm';
import type { Database } from '../../db/client';
import type { accounts } from '../../db/schema/accounts';
import { bankTransactionSplits } from '../../db/schema/bank';
import { apiError } from '../../http-error';
import { bankLedgerAccount, type PostingContext, type PostingLine } from '../accounting/posting';
import * as profileRepo from '../business-profile/business-profile.repository';
import { createExpenseInTx, rejectApprovedExpenseInTx } from '../expenses/expenses.service';
import { decimal, roundMoney } from '../invoices/money';

/** Split category that ties a coded bank line to the expense holding its GST. */
const EXPENSE = 'Expense:';

async function assertGstCodingAllowed(tx: Database, organisationId: string, line: BankTransactionDto, account: typeof accounts.$inferSelect, date: string) {
  if (line.type !== 'debit') throw apiError(422, 'GST_SALE_RECORD_REQUIRED', 'For money in that includes GST, record the invoice or quick sale first, then match this line to it.');
  const profile = await profileRepo.getBusinessProfile(tx, organisationId);
  if (!profile || !isNzBusinessCountry(profile.country) || profile.gstRegistrationStatus !== 'registered' || !profile.gstRegisteredFrom || date < profile.gstRegisteredFrom) {
    throw apiError(422, 'GST_NOT_REGISTERED', 'GST can only be claimed on payments made while the business is GST registered. Choose No GST, or review GST settings.');
  }
  const cost = account.accountClass === 'expense' || (account.accountClass === 'asset' && account.type === 'asset' && !['1200', '2150'].includes(account.accountNumber ?? ''));
  if (!cost) throw apiError(422, 'GST_ACCOUNT_UNSUPPORTED', 'GST can only be claimed on an expense or a purchased asset. Choose No GST for this account.');
}

/** GST returns and cash reports read purchases from expenses and bills, not from
 * bank matching journals. So a GST split becomes an approved expense paid from
 * this bank, and the bank line is matched to it like any recorded expense. */
export async function codeSplitWithGst(tx: Database, ctx: PostingContext, input: {
  line: BankTransactionDto; bank: BankAccountDto; account: typeof accounts.$inferSelect; amount: string; description?: string; date: string;
}): Promise<{ category: string; target: PostingLine }> {
  await assertGstCodingAllowed(tx, ctx.organisationId, input.line, input.account, input.date);
  const bankAccountId = await bankLedgerAccount(tx, ctx, input.bank);
  const description = input.description ?? input.line.description;
  const expense = await createExpenseInTx(tx, ctx, {
    description, amount: input.amount, taxAmount: roundMoney(decimal(input.amount).mul('3').div('23')), currency: 'NZD', expenseDate: input.date,
    status: 'approved', accountId: bankAccountId, vendorName: input.line.merchant ?? input.line.counterparty, paymentMethod: 'bank_transfer',
    notes: `Coded from bank transaction ${input.line.id}`, gstTreatment: 'standard',
  }, undefined, { costAccountId: input.account.id });
  return { category: `${EXPENSE}${expense.id}`, target: { accountId: bankAccountId, description, debit: input.amount, credit: '0' } };
}

/** Undo the expenses behind a coded line. Each source stays as a rejected
 * expense, so earlier GST periods keep their evidence. */
export async function undoCodedExpenses(tx: Database, ctx: PostingContext, transactionId: string, date: string) {
  const rows = await tx.select({ category: bankTransactionSplits.category }).from(bankTransactionSplits).where(and(
    eq(bankTransactionSplits.organisationId, ctx.organisationId), eq(bankTransactionSplits.transactionId, transactionId), like(bankTransactionSplits.category, `${EXPENSE}%`)));
  for (const row of rows) await rejectApprovedExpenseInTx(tx, ctx, row.category.slice(EXPENSE.length), date);
}

/** Expenses already settled by the bank line they were coded from. */
export async function codedExpenseIds(tx: Database, organisationId: string, only?: string) {
  const rows = await tx.select({ category: bankTransactionSplits.category }).from(bankTransactionSplits).where(and(
    eq(bankTransactionSplits.organisationId, organisationId), only ? inArray(bankTransactionSplits.category, [`${EXPENSE}${only}`]) : like(bankTransactionSplits.category, `${EXPENSE}%`)));
  return new Set(rows.map((row) => row.category.slice(EXPENSE.length)));
}
