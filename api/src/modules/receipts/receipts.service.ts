import {
  paymentReceiptListResponseSchema,
  type CreatePaymentReceiptRequest,
  type PaymentReceiptDto,
  type PaymentReceiptListQuery,
  type PaymentReceiptListResponse,
} from '@ledgercraft/contracts';
import { HTTPException } from 'hono/http-exception';
import type { Database } from '../../db/client';
import { organisationToday } from '../accounting/organisation-date';
import { withOrganisationTx } from '../auth/bind-organisation';
import * as customersRepo from '../customers/customers.repository';
import * as invoicesRepo from '../invoices/invoices.repository';
import * as paymentsRepo from '../payments/payments.repository';
import * as repo from './receipts.repository';

export async function listReceiptsForUser(
  db: Database,
  userId: string,
  query: PaymentReceiptListQuery = {},
): Promise<PaymentReceiptListResponse> {
  return withOrganisationTx(db, userId, async (tx, ctx) => {
    const rows = await repo.listReceipts(tx, ctx.organisationId, query);
    return paymentReceiptListResponseSchema.parse({ receipts: rows });
  });
}

export async function getReceiptForUser(db: Database, userId: string, id: string): Promise<PaymentReceiptDto> {
  return withOrganisationTx(db, userId, async (tx, ctx) => {
    const receipt = await repo.getReceipt(tx, ctx.organisationId, id);
    if (!receipt) throw new HTTPException(404, { message: 'Receipt not found' });
    return receipt;
  });
}

export async function createReceiptInTx(
  tx: Database,
  ctx: { organisationId: string; userId: string },
  input: CreatePaymentReceiptRequest,
  providerMetadata?: { provider: 'stripe'; paymentIntentId: string; checkoutSessionId: string },
): Promise<PaymentReceiptDto> {
  const existing = await repo.getReceiptByPayment(tx, ctx.organisationId, input.paymentId);
  if (existing) return existing;

  const payment = await paymentsRepo.getPayment(tx, ctx.organisationId, input.paymentId);
  if (!payment) throw new HTTPException(404, { message: 'Payment not found' });

  const invoice = await invoicesRepo.getInvoice(tx, ctx.organisationId, payment.invoiceId);
  if (!invoice) throw new HTTPException(404, { message: 'Invoice not found' });

  const customer = await customersRepo.getCustomer(tx, ctx.organisationId, invoice.customerId);
  const [year, month] = (await organisationToday(tx, ctx.organisationId)).split('-');
  const prefix = `REC-${year}${month}-`;
  const sequence = (await repo.lastReceiptSequence(tx, ctx.organisationId, prefix)) + 1;

  return repo.insertReceipt(tx, ctx, {
    paymentId: payment.id,
    receiptNumber: `${prefix}${String(sequence).padStart(4, '0')}`,
    receiptData: {
      paymentId: payment.id,
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      customerName: customer?.name ?? invoice.customerName,
      customerEmail: customer?.email || null,
      amountPaid: payment.amount,
      paymentDate: payment.paymentDate,
      invoiceDate: invoice.date,
      invoiceDueDate: invoice.dueDate,
      paymentMethod: payment.paymentMethod,
      currency: invoice.currency,
      invoiceTotal: invoice.total,
      totalPaid: invoice.totalPaid,
      balanceDue: invoice.balanceDue,
      ...providerMetadata,
    },
  });
}

export async function createReceiptForUser(
  db: Database,
  userId: string,
  input: CreatePaymentReceiptRequest,
): Promise<PaymentReceiptDto> {
  return withOrganisationTx(db, userId, (tx, ctx) => createReceiptInTx(tx, ctx, input));
}
