import type { BankAccountDto, BankReconciliationActionDto, BankTransactionDto, TransferBankLineRequest, TransferBankLineResponse, UndoBankTransactionReconciliationRequest } from '@ledgercraft/contracts';
import { HTTPException } from 'hono/http-exception';
import type { Database } from '../../db/client';
import { bankLedgerAccount, postBalancedEntry, reversePosting, type PostingContext } from '../accounting/posting';
import { withOrganisationTx } from '../auth/bind-organisation';
import * as detailsRepo from '../bank/bank-details.repository';
import * as bankRepo from '../bank/bank.repository';
import { assertSupportedStatementBank } from '../currency/currency.service';
import { decimal, roundMoney } from '../invoices/money';
import { bankLineContraAccount, hasCompletedStatement } from './existing-posting.repository';
import * as actionRepo from './reconciliation-actions.repository';
import * as repo from './bank-line-transfer.repository';

const opposite = (type: 'debit' | 'credit') => (type === 'debit' ? 'credit' : 'debit') as 'debit' | 'credit';

async function requireBank(tx: Database, ctx: PostingContext, id: string) {
  const bank = await bankRepo.getAccount(tx, ctx.organisationId, id);
  if (!bank) throw new HTTPException(409, { message: 'Bank account not found' });
  return bank;
}

/** Add money in (credit) or take money out (debit) of the stored balance. */
async function moveBalance(tx: Database, ctx: PostingContext, bankId: string, type: 'debit' | 'credit', amount: string) {
  const bank = await requireBank(tx, ctx, bankId);
  const balance = roundMoney(type === 'credit' ? decimal(bank.currentBalance).add(amount) : decimal(bank.currentBalance).sub(amount));
  await bankRepo.setAccountBalance(tx, ctx.organisationId, bankId, balance);
  return balance;
}

/** Importing a line already moved this bank and parked the other half in the
 * holding account, so a transfer only has to clear that holding entry. */
async function clearHolding(tx: Database, ctx: PostingContext, line: BankTransactionDto, againstAccountId: string, date: string) {
  const holding = await bankLineContraAccount(tx, ctx, line);
  const actionId = crypto.randomUUID();
  const description = `Transfer ${line.description}`;
  const [debitAccount, creditAccount] = line.type === 'debit' ? [againstAccountId, holding] : [holding, againstAccountId];
  const journalEntryId = await postBalancedEntry(tx, ctx, {
    date, description, referenceType: 'bank_reconciliation_accept', referenceId: actionId,
    lines: [
      { accountId: debitAccount, description, debit: line.amount, credit: '0' },
      { accountId: creditAccount, description, debit: '0', credit: line.amount },
    ],
  });
  await actionRepo.insertAction(tx, ctx, { id: actionId, transactionId: line.id, actionType: 'accept', journalEntryId });
  return journalEntryId;
}

async function linkImportedLines(tx: Database, ctx: PostingContext, line: BankTransactionDto, other: BankTransactionDto, currency: string) {
  const transfer = await repo.insertTransferRecord(tx, ctx, line, other.bankAccountId, currency);
  const journalEntryId = await clearHolding(tx, ctx, line, await bankLineContraAccount(tx, ctx, other), line.transactionDate);
  await actionRepo.insertAction(tx, ctx, { transactionId: other.id, actionType: 'accept', journalEntryId });
  await repo.setTransferLink(tx, ctx.organisationId, line.id, transfer.id);
  await repo.setTransferLink(tx, ctx.organisationId, other.id, transfer.id);
  return transfer.id;
}

async function recordOtherSide(tx: Database, ctx: PostingContext, line: BankTransactionDto, other: BankAccountDto, currency: string) {
  const transfer = await repo.insertTransferRecord(tx, ctx, line, other.id, currency);
  await clearHolding(tx, ctx, line, await bankLedgerAccount(tx, ctx, other), line.transactionDate);
  const type = opposite(line.type);
  await repo.insertPlaceholder(tx, ctx, transfer, { bankAccountId: other.id, type, balance: await moveBalance(tx, ctx, other.id, type, line.amount) });
  await repo.setTransferLink(tx, ctx.organisationId, line.id, transfer.id);
  return transfer.id;
}

async function replacePlaceholder(tx: Database, ctx: PostingContext, line: BankTransactionDto, bank: BankAccountDto, { transfer, leg }: repo.TransferPlaceholder) {
  // Take the recorded side out on its own date, so the bank moves on the date
  // the statement shows, unless that date is already inside a completed statement.
  const date = await hasCompletedStatement(tx, ctx.organisationId, bank.id, leg.transactionDate) ? line.transactionDate : leg.transactionDate;
  await clearHolding(tx, ctx, line, await bankLedgerAccount(tx, ctx, bank), date);
  await repo.removePlaceholder(tx, ctx.organisationId, leg.id, line.id);
  await moveBalance(tx, ctx, bank.id, opposite(line.type), line.amount);
  await repo.setTransferLink(tx, ctx.organisationId, line.id, transfer.id);
  return transfer.id;
}

export async function transferBankLineForUser(db: Database, userId: string, transactionId: string, input: TransferBankLineRequest): Promise<TransferBankLineResponse> {
  return withOrganisationTx(db, userId, async (tx, ctx) => {
    const line = await bankRepo.getTransaction(tx, ctx.organisationId, transactionId);
    if (!line) throw new HTTPException(404, { message: 'Bank transaction not found' });
    if (line.isReconciled || line.source === 'transfer' || await actionRepo.getActiveAction(tx, ctx.organisationId, transactionId)) throw new HTTPException(409, { message: 'Bank transaction is already reconciled' });
    if (await detailsRepo.hasAllocations(tx, ctx.organisationId, transactionId)) throw new HTTPException(409, { message: 'This line has an older allocation that was never posted. Clear it first, then match the line' });
    if (input.otherAccountId === line.bankAccountId) throw new HTTPException(400, { message: 'Choose a different bank account' });
    const bank = await requireBank(tx, ctx, line.bankAccountId);
    const other = await bankRepo.getAccount(tx, ctx.organisationId, input.otherAccountId);
    if (!other?.isActive) throw new HTTPException(400, { message: 'Choose an active bank account' });
    await assertSupportedStatementBank(tx, ctx.organisationId, bank.currency);
    await assertSupportedStatementBank(tx, ctx.organisationId, other.currency);

    // A side recorded earlier comes first, otherwise the same money would be
    // counted once by that record and again by this line.
    const placeholder = await repo.placeholderFor(tx, ctx.organisationId, line, other.id);
    if (placeholder) return { transactionId, transferId: await replacePlaceholder(tx, ctx, line, bank, placeholder), outcome: 'replaced', otherTransactionId: null };
    for (const candidate of await repo.counterpartLines(tx, ctx.organisationId, line, other.id)) {
      if (await detailsRepo.hasAllocations(tx, ctx.organisationId, candidate.id)) continue;
      return { transactionId, transferId: await linkImportedLines(tx, ctx, line, candidate, bank.currency), outcome: 'linked', otherTransactionId: candidate.id };
    }
    return { transactionId, transferId: await recordOtherSide(tx, ctx, line, other, bank.currency), outcome: 'recorded', otherTransactionId: null };
  });
}

async function reverseAction(tx: Database, ctx: PostingContext, action: BankReconciliationActionDto, input: UndoBankTransactionReconciliationRequest) {
  const journal = await actionRepo.actionJournalReference(tx, ctx.organisationId, action.journalEntryId);
  if (!journal?.referenceType || !journal.referenceId || journal.status !== 'posted') throw new HTTPException(409, { message: 'The reconciliation journal is missing or already reversed; review this action before undo' });
  await reversePosting(tx, ctx, { referenceType: journal.referenceType, referenceId: journal.referenceId, reversalType: 'bank_reconciliation_undo', date: input.reversalDate, description: `Undo bank transfer: ${input.reason}` });
}

/** Undo one line of a transfer. A line that took over a recorded side gives it
 * back; any other line started the transfer, so the whole transfer is cancelled. */
export async function undoTransferInTx(tx: Database, ctx: PostingContext, line: BankTransactionDto, action: BankReconciliationActionDto, input: UndoBankTransactionReconciliationRequest) {
  const found = line.transferId ? await repo.transferWithLegs(tx, ctx.organisationId, line.transferId) : undefined;
  if (!found) throw new HTTPException(409, { message: 'Bank transfer not found' });
  const { transfer, legs } = found;
  const replaced = async (leg: BankTransactionDto, legAction: BankReconciliationActionDto) =>
    (await repo.journalBankAccounts(tx, ctx.organisationId, legAction.journalEntryId)).has(await bankLedgerAccount(tx, ctx, await requireBank(tx, ctx, leg.bankAccountId)));
  const restorePlaceholder = async (leg: BankTransactionDto, legAction: BankReconciliationActionDto) => {
    await reverseAction(tx, ctx, legAction, input);
    await repo.insertPlaceholder(tx, ctx, transfer, { bankAccountId: leg.bankAccountId, type: leg.type, balance: await moveBalance(tx, ctx, leg.bankAccountId, leg.type, leg.amount) });
    await repo.setTransferLink(tx, ctx.organisationId, leg.id, null);
    return actionRepo.markActionReversed(tx, ctx.organisationId, legAction.id, input.reason);
  };
  if (await replaced(line, action)) return restorePlaceholder(line, action);

  const other = legs.find((leg) => leg.id !== line.id);
  if (other && await hasCompletedStatement(tx, ctx.organisationId, other.bankAccountId, other.transactionDate)) {
    throw new HTTPException(409, { message: 'The other account has a completed statement covering this transfer, so it cannot be undone' });
  }
  const otherAction = other && await actionRepo.getActiveAction(tx, ctx.organisationId, other.id);
  if (other && otherAction && otherAction.journalEntryId !== action.journalEntryId) await restorePlaceholder(other, otherAction);
  await reverseAction(tx, ctx, action, input);
  for (const leg of (await repo.transferWithLegs(tx, ctx.organisationId, transfer.id))!.legs) {
    if (leg.source === 'transfer') {
      await repo.removePlaceholder(tx, ctx.organisationId, leg.id, line.id);
      await moveBalance(tx, ctx, leg.bankAccountId, opposite(leg.type), leg.amount);
    } else await repo.setTransferLink(tx, ctx.organisationId, leg.id, null);
  }
  if (otherAction && otherAction.journalEntryId === action.journalEntryId) await actionRepo.markActionReversed(tx, ctx.organisationId, otherAction.id, input.reason);
  await repo.deleteTransferRecord(tx, ctx.organisationId, transfer.id);
  return actionRepo.markActionReversed(tx, ctx.organisationId, action.id, input.reason);
}
