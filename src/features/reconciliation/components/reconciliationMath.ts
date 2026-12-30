import type { BankTransactionDto } from '@ledgercraft/contracts';
import { cents, moneyFromCents } from '../api/bankReconciliationApi';

export function calculateAmountLeft(
  bankAmount: string,
  allocations: Array<{ amount: string }>,
  splits: Array<{ amount: string }>,
  bankFee: string,
) {
  const totalCents = [...allocations, ...splits].reduce((sum, item) => sum + cents(item.amount), cents(bankFee || '0'));
  const bankCents = cents(bankAmount);
  return {
    allocated: moneyFromCents(totalCents),
    amountLeft: moneyFromCents(bankCents - totalCents),
    overflow: totalCents > bankCents,
    complete: totalCents === bankCents && bankCents > 0n,
  };
}

export type GstChoice = 'included' | 'none';

/** GST registered businesses must say whether each purchase includes GST. */
export function needsGstChoice(
  profile: { country?: string | null; gstRegistrationStatus?: string; gstRegisteredFrom?: string | null } | null | undefined,
  transaction: { type?: string; transactionDate?: string } | null | undefined,
  account: { accountClass?: string | null; type?: string | null; accountNumber?: string | null } | undefined,
): boolean {
  if (transaction?.type !== 'debit' || profile?.gstRegistrationStatus !== 'registered' || !profile.gstRegisteredFrom) return false;
  if (!transaction.transactionDate || transaction.transactionDate < profile.gstRegisteredFrom) return false;
  return account?.accountClass === 'expense'
    || (account?.accountClass === 'asset' && account.type === 'asset' && !['1200', '2150', 'SUSPENSE'].includes(account.accountNumber ?? ''));
}

/** Businesses that have left GST can still have a final return to settle. */
export const canSettleGst = (profile: { gstRegistrationStatus?: string; gstRegisteredFrom?: string | null } | null | undefined) =>
  profile?.gstRegistrationStatus === 'registered' || Boolean(profile?.gstRegisteredFrom);

/** Coding a bank line to these would change the GST return, and the server refuses it. */
export const isGstReturnAccount = (account: { accountNumber?: string | null }) => account.accountNumber === '2150' || account.accountNumber === '2200';

/** New Zealand GST (15%) inside a GST-inclusive amount. */
export function gstInside(amount: string): string {
  return moneyFromCents((cents(amount) * 6n + 23n) / 46n);
}

/** Earlier versions could save splits and document links that never reached the accounts. */
export const hasUnpostedAllocation = (transaction: BankTransactionDto) =>
  !transaction.isReconciled && Boolean(transaction.splits?.length || transaction.documentConnections?.length);
