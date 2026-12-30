import { eq } from 'drizzle-orm';
import type { Database } from '../../db/client';
import { bankAccounts } from '../../db/schema/bank';

export const bankLedgerCode = (bankAccountId: string) => `BANK-${bankAccountId.slice(0, 8).toUpperCase()}`;

/** A credit card is money owed; every other bank account is money held. */
export function bankLedgerClass(bankAccountType: string) {
  return bankAccountType === 'credit_card'
    ? { type: 'credit_card', accountClass: 'liability', normalBalance: 'credit' }
    : { type: 'bank', accountClass: 'asset', normalBalance: 'debit' };
}

/** The class of each bank account's ledger account, by account number.
 * Ledger accounts made before cards were liabilities are still stored as
 * assets. Reading the class from the bank account keeps those right, with no
 * change to stored accounts or journals, and follows a later change of type. */
export async function bankLedgerClasses(tx: Database, organisationId: string) {
  const rows = await tx.select({ id: bankAccounts.id, accountType: bankAccounts.accountType }).from(bankAccounts).where(eq(bankAccounts.organisationId, organisationId));
  return new Map(rows.map((row) => [bankLedgerCode(row.id), bankLedgerClass(row.accountType)]));
}
