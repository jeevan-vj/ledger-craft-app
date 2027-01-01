import {
  paymentReceiptSchema,
  type PaymentReceiptDto,
  type PaymentReceiptListQuery,
} from '@ledgercraft/contracts';
import { and, desc, eq, like, sql } from 'drizzle-orm';
import type { Database } from '../../db/client';
import { receipts } from '../../db/schema/receipts';

function toDto(row: typeof receipts.$inferSelect): PaymentReceiptDto {
  return paymentReceiptSchema.parse({
    id: row.id,
    paymentId: row.paymentId,
    receiptNumber: row.receiptNumber,
    generatedAt: row.generatedAt.toISOString(),
    emailSentAt: row.emailSentAt ? row.emailSentAt.toISOString() : null,
    isEmailed: row.isEmailed,
    receiptData: row.receiptData,
    createdAt: row.createdAt.toISOString(),
  });
}

export async function listReceipts(
  tx: Database,
  organisationId: string,
  filter: PaymentReceiptListQuery = {},
): Promise<PaymentReceiptDto[]> {
  const conditions = [eq(receipts.organisationId, organisationId)];
  if (filter.paymentId) conditions.push(eq(receipts.paymentId, filter.paymentId));
  if (filter.invoiceId) {
    conditions.push(sql`json_extract(${receipts.receiptData}, '$.invoiceId') = ${filter.invoiceId}`);
  }
  const rows = await tx
    .select()
    .from(receipts)
    .where(and(...conditions))
    .orderBy(desc(receipts.createdAt));
  return rows.map(toDto);
}

export async function getReceipt(
  tx: Database,
  organisationId: string,
  id: string,
): Promise<PaymentReceiptDto | undefined> {
  const [row] = await tx
    .select()
    .from(receipts)
    .where(and(eq(receipts.id, id), eq(receipts.organisationId, organisationId)));
  return row ? toDto(row) : undefined;
}

export async function getReceiptByPayment(
  tx: Database,
  organisationId: string,
  paymentId: string,
): Promise<PaymentReceiptDto | undefined> {
  const [row] = await tx
    .select()
    .from(receipts)
    .where(and(eq(receipts.paymentId, paymentId), eq(receipts.organisationId, organisationId)));
  return row ? toDto(row) : undefined;
}

/** Highest sequence already issued under `prefix`. Nothing in the database stops a repeated number. */
export async function lastReceiptSequence(tx: Database, organisationId: string, prefix: string): Promise<number> {
  const rows = await tx
    .select({ receiptNumber: receipts.receiptNumber })
    .from(receipts)
    .where(and(eq(receipts.organisationId, organisationId), like(receipts.receiptNumber, `${prefix}%`)));
  return rows.reduce((last, row) => Math.max(last, Number(row.receiptNumber.slice(prefix.length)) || 0), 0);
}

export async function insertReceipt(
  tx: Database,
  ctx: { organisationId: string; userId: string },
  input: {
    paymentId: string;
    receiptNumber: string;
    receiptData: Record<string, unknown>;
  },
): Promise<PaymentReceiptDto> {
  const [row] = await tx
    .insert(receipts)
    .values({
      organisationId: ctx.organisationId,
      userId: ctx.userId,
      paymentId: input.paymentId,
      receiptNumber: input.receiptNumber,
      receiptData: input.receiptData,
    })
    .returning();
  return toDto(row);
}
