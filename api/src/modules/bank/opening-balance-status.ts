import type { BankAccountDto } from '@ledgercraft/contracts';
import { and, eq, inArray } from 'drizzle-orm';
import type { Database } from '../../db/client';
import { accounts, journalEntries, journalEntryLines } from '../../db/schema/accounts';
import { bankLedgerCode } from '../accounting/bank-ledger-class';
import { decimal } from '../invoices/money';

export type OpeningBalanceStatus = NonNullable<BankAccountDto['openingBalanceStatus']>;

/**
 * Whether each bank account's opening balance is in the ledger. The opening
 * balance typed on a bank account is a note; reports only see posted journals.
 * It counts as posted when the opening journal, with or without manual journals
 * correcting it, puts the same amount on the bank's ledger account. Read only:
 * nothing is posted here.
 */
export async function withOpeningBalanceStatus(tx: Database, organisationId: string, banks: BankAccountDto[]): Promise<BankAccountDto[]> {
  if (!banks.some((bank) => decimal(bank.openingBalance).compare(0) !== 0)) return banks.map((bank) => ({ ...bank, openingBalanceStatus: 'none' }));
  const codes = banks.map((bank) => bankLedgerCode(bank.id));
  const [openings, lines] = await Promise.all([
    tx.select({ id: journalEntries.id }).from(journalEntries)
      .where(and(eq(journalEntries.organisationId, organisationId), eq(journalEntries.referenceType, 'opening_balance'), eq(journalEntries.status, 'posted'))).limit(1),
    tx.select({ code: accounts.accountNumber, type: journalEntries.referenceType, debit: journalEntryLines.debitAmount, credit: journalEntryLines.creditAmount })
      .from(journalEntryLines)
      .innerJoin(journalEntries, and(eq(journalEntries.organisationId, organisationId), eq(journalEntries.id, journalEntryLines.journalEntryId)))
      .innerJoin(accounts, and(eq(accounts.organisationId, organisationId), eq(accounts.id, journalEntryLines.accountId)))
      .where(and(eq(journalEntryLines.organisationId, organisationId), eq(journalEntries.status, 'posted'), inArray(journalEntries.referenceType, ['opening_balance', 'manual']), inArray(accounts.accountNumber, codes))),
  ]);
  return banks.map((bank) => ({ ...bank, openingBalanceStatus: statusOf(bank, lines.filter((line) => line.code === bankLedgerCode(bank.id)), openings.length > 0) }));
}

function statusOf(bank: BankAccountDto, lines: Array<{ type: string | null; debit: string; credit: string }>, openingPosted: boolean): OpeningBalanceStatus {
  if (decimal(bank.openingBalance).compare(0) === 0) return 'none';
  const net = (line: { debit: string; credit: string }) => decimal(line.debit).sub(line.credit);
  const opening = lines.filter((line) => line.type === 'opening_balance').reduce((sum, line) => sum.add(net(line)), decimal(0));
  const manual = lines.filter((line) => line.type === 'manual');
  const missing = decimal(bank.openingBalance).sub(opening);
  const corrected = manual.reduce((sum, line) => sum.add(net(line)), decimal(0));
  if (missing.compare(0) === 0 || corrected.compare(missing) === 0 || manual.some((line) => net(line).compare(missing) === 0)) return 'posted';
  // The opening journal is allowed once per company, so a second one is not the fix.
  return openingPosted ? 'needs_correction' : 'not_posted';
}
