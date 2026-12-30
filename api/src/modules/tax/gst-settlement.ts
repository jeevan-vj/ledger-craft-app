import type { TaxReturnDto } from '@ledgercraft/contracts';
import { and, eq } from 'drizzle-orm';
import type { Database } from '../../db/client';
import { journalEntries } from '../../db/schema/accounts';
import { GST_IRD_ACCOUNT, postBalancedEntry, systemAccount, type PostingContext, type PostingLine } from '../accounting/posting';
import { GST_FILED, GST_REOPENED } from '../accounting/gst-settlement-types';
import { organisationToday } from '../accounting/organisation-date';
import { decimal, roundMoney } from '../invoices/money';

/** Move a filed return's GST out of the GST accounts and into what is owed to,
 * or due from, IRD. These entries never count towards a GST return or report. */
export async function postGstFiling(tx: Database, ctx: PostingContext, filed: TaxReturnDto, direction: 'file' | 'reopen') {
  if (direction === 'reopen') {
    // Returns filed before this account existed were never moved, so there is nothing to put back.
    const [moved] = await tx.select({ id: journalEntries.id }).from(journalEntries).where(and(eq(journalEntries.organisationId, ctx.organisationId), eq(journalEntries.referenceType, GST_FILED), eq(journalEntries.referenceId, filed.id)));
    if (!moved) return;
  }
  const purchases = decimal(filed.gstOnPurchases);
  const net = decimal(filed.netGst);
  const [output, input, ird] = await Promise.all([systemAccount(tx, ctx, '2200'), systemAccount(tx, ctx, '2150'), systemAccount(tx, ctx, GST_IRD_ACCOUNT)]);
  const description = `${direction === 'file' ? 'GST return filed' : 'GST return reopened'} ${filed.periodStart} to ${filed.periodEnd}`;
  const sign = direction === 'file' ? '1' : '-1';
  const lines = ([[output, net.add(purchases)], [input, decimal(0).sub(purchases)], [ird, decimal(0).sub(net)]] as const).flatMap(([accountId, amount]): PostingLine[] => {
    const debit = amount.mul(sign);
    if (debit.compare(0) === 0) return [];
    return [{ accountId, description, debit: debit.compare(0) > 0 ? roundMoney(debit) : '0', credit: debit.compare(0) < 0 ? roundMoney(decimal(0).sub(debit)) : '0' }];
  });
  if (!lines.length) return;
  await postBalancedEntry(tx, ctx, { date: await organisationToday(tx, ctx.organisationId), description, referenceType: direction === 'file' ? GST_FILED : GST_REOPENED, referenceId: filed.id, lines });
}
