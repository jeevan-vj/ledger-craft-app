import { assertAccountingDateOpen } from '../accounting/period-lock';
import { organisationToday } from '../accounting/organisation-date';
import { assertGstSourceOpen } from '../tax/gst-period-lock';
import { decimal, roundMoney } from '../invoices/money';
import { assertReplayMatches, getIdempotencyRecord, insertIdempotencyRecord, type IdempotencyScope } from '../invoices/idempotency';
import {
  expenseListResponseSchema,
  type CreateExpenseCategoryRequest,
  type CreateExpenseRequest,
  type ExpenseCategoryDto,
  type ExpenseDto,
  type ExpenseListResponse,
  type UpdateExpenseCategoryRequest,
  type UpdateExpenseRequest,
} from '@ledgercraft/contracts';
import { HTTPException } from 'hono/http-exception';
import { apiError } from '../../http-error';
import type { Database } from '../../db/client';
import { withOrganisationTx } from '../auth/bind-organisation';
import * as repo from './expenses.repository';
import { convertToBase, resolveDocumentCurrency, roundAt, currencyRepository } from '../currency/currency.service';
import { postBalancedEntry, reversePosting, systemAccount } from '../accounting/posting';
import { codedExpenseIds } from '../reconciliation/bank-line-gst';

async function postApprovedExpense(tx: Database, ctx: { organisationId: string; userId: string }, expense: ExpenseDto, costAccountId?: string) {
  if (expense.status !== 'approved') return;
  const expenseId = costAccountId ?? await systemAccount(tx, ctx, '5000');
  const gstId = await systemAccount(tx, ctx, '2150');
  const cashId = expense.accountId ?? await systemAccount(tx, ctx, '1110');
  const gross = expense.baseAmount;
  // Preserve receipt GST on the source; only the eligible portion is an input
  // credit. Non-claimable GST remains part of the expense cost.
  const tax = roundMoney(expense.gstTreatment === 'exempt' || expense.gstTreatment === 'zero_rated'
    ? '0'
    : decimal(expense.baseTaxAmount).mul(String(expense.gstClaimablePercentage)).div('100')
      .mul(decimal('100').sub(String(expense.privateUsePercentage))).div('100'));
  const net = decimal(gross).sub(tax);
  const lines = [{ accountId: expenseId, description: expense.description, debit: net.toFixed(), credit: '0' }];
  if (decimal(tax).compare(0) > 0) lines.push({ accountId: gstId, description: `GST - ${expense.description}`, debit: tax, credit: '0' });
  lines.push({ accountId: cashId, description: expense.description, debit: '0', credit: gross });
  await postBalancedEntry(tx, ctx, { date: expense.expenseDate, description: expense.description, referenceType: 'expense', referenceId: expense.id, lines });
}

async function assertRefs(
  tx: Database,
  organisationId: string,
  input: { categoryId?: string | null; accountId?: string | null; customerId?: string | null },
): Promise<void> {
  if (input.categoryId) {
    const category = await repo.getCategory(tx, organisationId, input.categoryId);
    if (!category) throw new HTTPException(400, { message: 'Expense category not found' });
  }
  if (input.accountId) {
    const ok = await repo.orgHasSettlementAccount(tx, organisationId, input.accountId);
    if (!ok) throw new HTTPException(400, { message: 'Paid-from account must be a bank, cash, credit card or loan account in this company' });
  }
  if (input.customerId) {
    const ok = await repo.orgHasCustomer(tx, organisationId, input.customerId);
    if (!ok) throw new HTTPException(400, { message: 'Customer not found' });
  }
}

export async function listExpensesForUser(db: Database, userId: string): Promise<ExpenseListResponse> {
  return withOrganisationTx(db, userId, async (tx, ctx) => {
    const [expenseRows, categories] = await Promise.all([
      repo.listExpenses(tx, ctx.organisationId),
      repo.listCategories(tx, ctx.organisationId),
    ]);
    return expenseListResponseSchema.parse({ expenses: expenseRows, categories });
  });
}

export async function getExpenseForUser(db: Database, userId: string, id: string): Promise<ExpenseDto> {
  return withOrganisationTx(db, userId, async (tx, ctx) => {
    const expense = await repo.getExpense(tx, ctx.organisationId, id);
    if (!expense) throw new HTTPException(404, { message: 'Expense not found' });
    return expense;
  });
}

export async function createExpenseForUser(
  db: Database,
  userId: string,
  input: CreateExpenseRequest,
  idempotency?: IdempotencyScope,
): Promise<ExpenseDto> {
  return withOrganisationTx(db, userId, (tx, ctx) => createExpenseInTx(tx, ctx, input, idempotency));
}

export async function createExpenseInTx(
  tx: Database, ctx: { organisationId: string; userId: string }, input: CreateExpenseRequest, idempotency?: IdempotencyScope, options?: { costAccountId?: string },
): Promise<ExpenseDto> {
    if (idempotency) { const existing = await getIdempotencyRecord(tx, ctx, idempotency); if (existing) { assertReplayMatches(existing.requestHash, idempotency.requestHash); return existing.responseBody as ExpenseDto; } }
    if (decimal(input.taxAmount ?? '0').compare(input.amount) > 0) throw apiError(422, 'INVALID_RECEIPT_AMOUNTS', 'Receipt GST cannot exceed the total amount. Review both amounts before saving.');
    await assertRefs(tx, ctx.organisationId, input);
    await assertAccountingDateOpen(tx, ctx.organisationId, input.expenseDate);
    await assertGstSourceOpen(tx, ctx.organisationId, [{ kind: 'expense', dates: [input.expenseDate] }]);
    const resolved = await resolveDocumentCurrency(tx, ctx.organisationId, input.currency, input.expenseDate);
    const amount = roundAt(input.amount, resolved.currency.precision);
    const taxAmount = roundAt(input.taxAmount ?? '0', resolved.currency.precision);
    const expense = await repo.insertExpense(tx, ctx, input, {
      amount, taxAmount, exchangeRate: resolved.rate, exchangeRateId: resolved.rateId,
      baseCurrency: resolved.base.code, baseAmount: convertToBase(amount, resolved.rate, resolved.base.precision),
      baseTaxAmount: convertToBase(taxAmount, resolved.rate, resolved.base.precision),
    });
    if (resolved.rateId) await currencyRepository.recordRateUsage(tx, ctx.organisationId, resolved.rateId, 'expense', expense.id);
    await postApprovedExpense(tx, ctx, expense, options?.costAccountId);
    if (idempotency) await insertIdempotencyRecord(tx, ctx, idempotency, {status:201,body:expense});
    return expense;
}

export async function updateExpenseForUser(
  db: Database,
  userId: string,
  id: string,
  input: UpdateExpenseRequest,
): Promise<ExpenseDto> {
  return withOrganisationTx(db, userId, async (tx, ctx) => {
    if (input.amount !== undefined && decimal(input.amount).compare(0) <= 0) {
      throw new HTTPException(400, { message: 'Amount must be greater than 0' });
    }
    await assertRefs(tx, ctx.organisationId, input);
    const existing = await repo.getExpense(tx, ctx.organisationId, id);
    if (!existing) throw new HTTPException(404, { message: 'Expense not found' });
    await assertGstSourceOpen(tx, ctx.organisationId, [{ kind: 'expense', dates: [existing.expenseDate, input.expenseDate] }]);
    if (Object.keys(input).some(key=>key!=='notes')) await assertAccountingDateOpen(tx, ctx.organisationId, existing.expenseDate, input.expenseDate ?? existing.expenseDate);
    if (decimal(input.taxAmount ?? existing.taxAmount).compare(input.amount ?? existing.amount) > 0) throw apiError(422, 'INVALID_RECEIPT_AMOUNTS', 'Receipt GST cannot exceed the total amount. Review both amounts before saving.');
    if (existing.status === 'approved' && Object.keys(input).some((key) => key !== 'notes')) {
      throw new HTTPException(409, { message: 'Approved expenses are immutable; reject and record a corrected expense' });
    }
    if (existing.exchangeRateId && ((input.currency && input.currency !== existing.currency) || (input.expenseDate && input.expenseDate !== existing.expenseDate))) {
      throw new HTTPException(409, { message: 'Currency and date are locked after a foreign exchange rate is attached' });
    }
    const resolved = existing.status === 'approved'
      ? null
      : await resolveDocumentCurrency(tx, ctx.organisationId, input.currency ?? existing.currency, input.expenseDate ?? existing.expenseDate);
    const snapshot = resolved
      ? (() => {
          const amount = roundAt(input.amount ?? existing.amount, resolved.currency.precision);
          const taxAmount = roundAt(input.taxAmount ?? existing.taxAmount, resolved.currency.precision);
          return {
            amount, taxAmount, exchangeRate: resolved.rate, exchangeRateId: resolved.rateId,
            baseCurrency: resolved.base.code, baseAmount: convertToBase(amount, resolved.rate, resolved.base.precision),
            baseTaxAmount: convertToBase(taxAmount, resolved.rate, resolved.base.precision),
          };
        })()
      : undefined;
    const expense = await repo.updateExpense(tx, ctx.organisationId, id, input, snapshot);
    if (!expense) throw new HTTPException(404, { message: 'Expense not found' });
    await postApprovedExpense(tx, ctx, expense);
    return expense;
  });
}

/** Reverse an approved expense but keep its record, marked rejected. */
export async function rejectApprovedExpenseInTx(tx: Database, ctx: { organisationId: string; userId: string }, id: string, date: string) {
  const expense = await repo.getExpense(tx, ctx.organisationId, id);
  if (!expense || expense.status !== 'approved') throw new HTTPException(409, { message: 'The expense recorded from this bank line has changed; review it before undo' });
  await assertGstSourceOpen(tx, ctx.organisationId, [{ kind: 'expense', dates: [expense.expenseDate, date] }]);
  await reversePosting(tx, ctx, { referenceType: 'expense', referenceId: id, reversalType: 'expense_reversal', date, description: `Reverse expense ${expense.description}` });
  await repo.updateExpense(tx, ctx.organisationId, id, { status: 'rejected' });
}

export async function deleteExpenseForUser(db: Database, userId: string, id: string): Promise<void> {
  return withOrganisationTx(db, userId, async (tx, ctx) => {
    const current = await repo.getExpense(tx, ctx.organisationId, id);
    if (current) {
      if ((await codedExpenseIds(tx, ctx.organisationId, id)).size) throw new HTTPException(409, { message: 'This expense was recorded from a bank line. Undo that line in bank reconciliation instead' });
      const reversalDate = current.status === 'approved' ? await organisationToday(tx, ctx.organisationId) : undefined;
      await assertAccountingDateOpen(tx, ctx.organisationId, current.expenseDate, ...(reversalDate ? [reversalDate] : []));
      await assertGstSourceOpen(tx, ctx.organisationId, [{ kind: 'expense', dates: [current.expenseDate, reversalDate] }]);
      if (reversalDate) await reversePosting(tx, ctx, { referenceType: 'expense', referenceId: id, reversalType: 'expense_reversal', date: reversalDate, description: `Reverse expense ${current.description}` });
    }
    const deleted = await repo.deleteExpense(tx, ctx.organisationId, id);
    if (!deleted) throw new HTTPException(404, { message: 'Expense not found' });
  });
}

export async function listCategoriesForUser(
  db: Database,
  userId: string,
): Promise<{ categories: ExpenseCategoryDto[] }> {
  return withOrganisationTx(db, userId, async (tx, ctx) => ({
    categories: await repo.listCategories(tx, ctx.organisationId),
  }));
}

export async function createCategoryForUser(
  db: Database,
  userId: string,
  input: CreateExpenseCategoryRequest,
): Promise<ExpenseCategoryDto> {
  return withOrganisationTx(db, userId, async (tx, ctx) => repo.insertCategory(tx, ctx, input));
}

export async function updateCategoryForUser(
  db: Database,
  userId: string,
  id: string,
  input: UpdateExpenseCategoryRequest,
): Promise<ExpenseCategoryDto> {
  return withOrganisationTx(db, userId, async (tx, ctx) => {
    const category = await repo.updateCategory(tx, ctx.organisationId, id, input);
    if (!category) throw new HTTPException(404, { message: 'Expense category not found' });
    return category;
  });
}

export async function deleteCategoryForUser(db: Database, userId: string, id: string): Promise<void> {
  return withOrganisationTx(db, userId, async (tx, ctx) => {
    const deleted = await repo.deleteCategory(tx, ctx.organisationId, id);
    if (!deleted) throw new HTTPException(404, { message: 'Expense category not found' });
  });
}
