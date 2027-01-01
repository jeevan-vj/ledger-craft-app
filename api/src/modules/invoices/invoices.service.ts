import { assertAccountingDateOpen } from '../accounting/period-lock';
import { assertGstSourceOpen, invoiceSettlementDates } from '../tax/gst-period-lock';
import type {
  CreateInvoiceRequest,
  InvoiceDto,
  InvoiceListResponse,
  RemindInvoiceRequest,
  SendInvoiceRequest,
  UpdateInvoiceRequest,
} from '@ledgercraft/contracts';
import { invoiceListResponseSchema, invoiceSchema } from '@ledgercraft/contracts';
import { HTTPException } from 'hono/http-exception';
import { apiError } from '../../http-error';
import { hasActiveCreditNotes } from '../credit-notes/credit-notes.repository';
import type { Database } from '../../db/client';
import { organisationToday } from '../accounting/organisation-date';
import { withOrganisationTx } from '../auth/bind-organisation';
import * as profileRepo from '../business-profile/business-profile.repository';
import * as customersRepo from '../customers/customers.repository';
import {
  assertReplayMatches,
  getIdempotencyRecord,
  insertIdempotencyRecord,
  type IdempotencyScope,
} from './idempotency';
import { postInvoiceJournal } from './invoices.journal';
import * as invoicesRepo from './invoices.repository';
import type { InvoiceMailer } from './mailer';
import { formatInvoiceNumber } from './numbering';
import { withSalesTaxCodes } from './sales-tax-code';
import { computeInvoiceTotals } from './totals';
import { convertToBase, currencyRepository, resolveDocumentCurrency } from '../currency/currency.service';
import * as shareService from './share';
import { assertGstBuyerInformation, assertGstSellerReady } from './gst-compliance';
import { patchableInvoiceStatus } from './status-transitions';

const PUBLIC_APP_URL = 'https://easybiz.iamjeevan.com';

export { formatInvoiceNumber };

function assertDueDateNotBeforeInvoiceDate(date: string, dueDate: string): void {
  if (dueDate < date) {
    throw apiError(400, 'VALIDATION_ERROR', "Due date can't be before the invoice date");
  }
}

export async function listInvoicesForUser(db: Database, userId: string): Promise<InvoiceListResponse> {
  return withOrganisationTx(db, userId, async (tx, ctx) => {
    const invoices = await invoicesRepo.listInvoices(tx, ctx.organisationId);
    return invoiceListResponseSchema.parse({ invoices });
  });
}

export async function getInvoiceForUser(db: Database, userId: string, id: string): Promise<InvoiceDto> {
  return withOrganisationTx(db, userId, async (tx, ctx) => {
    const invoice = await invoicesRepo.getInvoice(tx, ctx.organisationId, id);
    if (!invoice) throw new HTTPException(404, { message: 'Invoice not found' });
    return invoice;
  });
}

export async function peekNextInvoiceNumber(db: Database, userId: string): Promise<{ invoiceNumber: string }> {
  return withOrganisationTx(db, userId, async (tx, ctx) => {
    const profile = await profileRepo.getBusinessProfile(tx, ctx.organisationId);
    const sequence = profile?.invoiceNumberSequence ?? 1;
    return {
      invoiceNumber: formatInvoiceNumber(
        profile?.invoiceNumberFormat ?? 'INV-{YYYY}-{SEQ}',
        sequence,
        new Date(await organisationToday(tx, ctx.organisationId)),
      ),
    };
  });
}

export async function createInvoiceInTx(
  tx: Database,
  ctx: { organisationId: string; userId: string },
  input: CreateInvoiceRequest,
): Promise<InvoiceDto> {
  await assertAccountingDateOpen(tx, ctx.organisationId, input.date);
  await assertGstSourceOpen(tx, ctx.organisationId, [{ kind: 'sales_document', dates: [input.date] }]);
  const customer = await customersRepo.getCustomer(tx, ctx.organisationId, input.customerId);
  if (!customer) throw new HTTPException(400, { message: 'Customer not found' });

  const profile = await profileRepo.ensureBusinessProfile(tx, ctx);
  if (!profile) {
    throw new HTTPException(400, { message: 'Set up your business profile first' });
  }

  assertDueDateNotBeforeInvoiceDate(input.date, input.dueDate);

  const nextSequence = profile.invoiceNumberSequence ?? 1;
  const invoiceNumber = formatInvoiceNumber(
    profile.invoiceNumberFormat ?? 'INV-{YYYY}-{SEQ}',
    nextSequence,
    new Date(input.date),
  );
  await profileRepo.bumpInvoiceSequence(tx, profile.id, nextSequence + 1);

  const paymentTermDays = input.paymentTermDays ?? profile.paymentTermDays ?? 30;
  // Client dueDate is authoritative. A mismatch against date + paymentTermDays is an override, not rewritten.

  const defaultTaxRate = profile.defaultTaxRate ?? '0';
  const resolved = await resolveDocumentCurrency(tx, ctx.organisationId, input.currency, input.date);
  const totals = withSalesTaxCodes(computeInvoiceTotals(input, defaultTaxRate, resolved.currency.precision), input.items);
  const baseTotal = convertToBase(totals.total, resolved.rate, resolved.base.precision);
  assertGstBuyerInformation(profile, customer, resolved.currency.code, totals.total, input.date, { baseCurrency: resolved.base.code, baseTotal });
  const status = input.status === 'sent' ? 'draft' : (input.status ?? 'draft');
  if (status !== 'draft') assertGstSellerReady(profile, input.date, totals.taxAmount);
  const invoice = await invoicesRepo.insertInvoice(tx, ctx, {
    customerId: input.customerId,
    invoiceNumber,
    externalNumber: input.externalNumber ?? null,
    date: input.date,
    dueDate: input.dueDate,
    paymentTermDays,
    notes: input.notes ?? null,
    terms: input.terms ?? null,
    currency: resolved.currency.code,
    exchangeRate: resolved.rate,
    exchangeRateId: resolved.rateId,
    baseCurrency: resolved.base.code,
    baseSubtotal: convertToBase(totals.subtotal, resolved.rate, resolved.base.precision),
    baseTaxAmount: convertToBase(totals.taxAmount, resolved.rate, resolved.base.precision),
    baseTotal,
    status,
    totals,
  });

  if (invoice.status !== 'draft') {
    await postInvoiceJournal(tx, ctx, {
      invoiceId: invoice.id, invoiceNumber: invoice.invoiceNumber, date: invoice.date,
      subtotal: invoice.subtotal, taxAmount: invoice.taxAmount, total: invoice.total,
    });
  }

  await invoicesRepo.recordHistory(tx, ctx, invoice.id, {
    action: 'created', fromStatus: null, toStatus: invoice.status,
  });
  if (resolved.rateId) await currencyRepository.recordRateUsage(tx, ctx.organisationId, resolved.rateId, 'invoice', invoice.id);

  return invoice;
}

export async function createInvoiceForUser(
  db: Database,
  userId: string,
  input: CreateInvoiceRequest,
  idempotency?: IdempotencyScope,
): Promise<InvoiceDto> {
  return withOrganisationTx(db, userId, async (tx, ctx) => {
    if (idempotency) {
      const existing = await getIdempotencyRecord(tx, ctx, idempotency);
      if (existing) {
        assertReplayMatches(existing.requestHash, idempotency.requestHash);
        return invoiceSchema.parse(existing.responseBody);
      }
    }

    const invoice = await createInvoiceInTx(tx, ctx, input);
    if (idempotency) {
      await insertIdempotencyRecord(tx, ctx, idempotency, { status: 201, body: invoice });
    }
    return invoice;
  });
}

export async function updateInvoiceForUser(
  db: Database,
  userId: string,
  id: string,
  input: UpdateInvoiceRequest,
): Promise<InvoiceDto> {
  return withOrganisationTx(db, userId, (tx, ctx) => updateInvoiceInTx(tx, ctx, id, input));
}

export async function updateInvoiceInTx(
  tx: Database, ctx: { organisationId: string; userId: string }, id: string, input: UpdateInvoiceRequest,
): Promise<InvoiceDto> {
    const existing = await invoicesRepo.getInvoice(tx, ctx.organisationId, id);
    if (!existing) throw new HTTPException(404, { message: 'Invoice not found' });
    const nextStatus = input.status && input.status !== existing.status
      ? patchableInvoiceStatus(existing.status, input.status)
      : undefined;
    await assertGstSourceOpen(tx, ctx.organisationId, [
      { kind: 'sales_document', dates: [existing.date, input.date] },
      { kind: 'customer_settlement', dates: await invoiceSettlementDates(tx, ctx.organisationId, id) },
    ]);
    if (Object.keys(input).some(key=>!['notes','terms','expectedUpdatedAt'].includes(key))) await assertAccountingDateOpen(tx, ctx.organisationId, existing.date, input.date ?? existing.date);
    if (await hasActiveCreditNotes(tx, ctx.organisationId, id) && Object.keys(input).some(key => !['notes', 'terms', 'dueDate', 'paymentTermDays', 'expectedUpdatedAt'].includes(key))) {
      throw apiError(409, 'INVOICE_HAS_CREDIT_NOTES', 'Reverse active credit notes and customer refunds before changing invoice amounts or status');
    }
    if (input.expectedUpdatedAt && input.expectedUpdatedAt !== existing.updatedAt) {
      throw apiError(409, 'INVOICE_CHANGED', 'This invoice changed. Review it and try again.');
    }

    const date = input.date ?? existing.date;
    const dueDate = input.dueDate ?? existing.dueDate;
    assertDueDateNotBeforeInvoiceDate(date, dueDate);
    if (existing.exchangeRateId && input.date && input.date !== existing.date) {
      throw new HTTPException(409, { message: 'Invoice date is locked after a foreign exchange rate is attached' });
    }
    const resolvedCurrency = await resolveDocumentCurrency(tx, ctx.organisationId, existing.currency, date);

    const shouldRecalc =
      input.items !== undefined ||
      input.discountType !== undefined ||
      input.discountPercent !== undefined ||
      input.discount !== undefined ||
      input.taxInclusive !== undefined ||
      input.taxRate !== undefined ||
      input.additionalCharges !== undefined ||
      input.additionalChargesList !== undefined;
    if (existing.status !== 'draft' && (shouldRecalc || input.date !== undefined)) {
      throw apiError(409, 'INVOICE_POSTED', 'Posted invoices are immutable; create a reversal or adjustment');
    }

    let totals = undefined;
    if (shouldRecalc) {
      const profile = await profileRepo.getBusinessProfile(tx, ctx.organisationId);
      const defaultTaxRate = profile?.defaultTaxRate ?? '0';
      const items = input.items ?? existing.items.map((item) => ({
        description: item.description,
        quantity: item.quantity,
        unit: item.unit,
        rate: item.rate,
        rateUnit: item.rateUnit,
        discountType: item.discountType,
        discountValue: item.discountValue,
        taxes: item.taxes,
        taxCode: item.taxCode ?? undefined,
      }));
      totals = withSalesTaxCodes(computeInvoiceTotals(
        {
          items,
          taxInclusive: input.taxInclusive ?? existing.taxInclusive,
          taxRate: input.taxRate,
          discountType: input.discountType ?? existing.discountType,
          discountPercent: input.discountPercent ?? existing.discountPercent,
          discount: input.discount ?? existing.discount,
          additionalCharges: input.additionalCharges !== undefined ? input.additionalCharges : existing.additionalCharges,
          additionalChargesList: input.additionalChargesList !== undefined
            ? input.additionalChargesList
            : input.additionalCharges !== undefined ? undefined : existing.additionalChargesList,
        },
        defaultTaxRate,
        resolvedCurrency.currency.precision,
      ), items);
    }

    const complianceProfile = await profileRepo.getBusinessProfile(tx, ctx.organisationId);
    const complianceCustomer = await customersRepo.getCustomer(tx, ctx.organisationId, existing.customerId);
    if (!complianceCustomer) throw new HTTPException(400, { message: 'Customer not found' });
    assertGstBuyerInformation(complianceProfile, complianceCustomer, existing.currency, totals?.total ?? existing.total, date, {
      baseCurrency: existing.baseCurrency,
      baseTotal: totals ? convertToBase(totals.total, existing.exchangeRate, resolvedCurrency.base.precision) : existing.baseTotal,
    });
    if (nextStatus) assertGstSellerReady(complianceProfile, date, totals?.taxAmount ?? existing.taxAmount);

    const currencySnapshot = totals ? {
      exchangeRate: existing.exchangeRate, exchangeRateId: existing.exchangeRateId,
      baseCurrency: existing.baseCurrency,
      baseSubtotal: convertToBase(totals.subtotal, existing.exchangeRate, resolvedCurrency.base.precision),
      baseTaxAmount: convertToBase(totals.taxAmount, existing.exchangeRate, resolvedCurrency.base.precision),
      baseTotal: convertToBase(totals.total, existing.exchangeRate, resolvedCurrency.base.precision),
    } : undefined;
    const updated = await invoicesRepo.replaceInvoiceTotals(tx, ctx.organisationId, id, {
      date: input.date,
      dueDate: input.dueDate,
      paymentTermDays: input.paymentTermDays,
      notes: input.notes,
      terms: input.terms,
      totals,
      currencySnapshot,
    });
    if (!updated) throw new HTTPException(404, { message: 'Invoice not found' });

    if (nextStatus) {
      const withStatus = await invoicesRepo.updateInvoiceStatus(tx, ctx.organisationId, id, nextStatus);
      if (!withStatus) throw new HTTPException(404, { message: 'Invoice not found' });
      if (updated.status === 'draft' && withStatus.status !== 'draft') {
        await postInvoiceJournal(tx, ctx, { invoiceId: withStatus.id, invoiceNumber: withStatus.invoiceNumber, date: withStatus.date, subtotal: withStatus.subtotal, taxAmount: withStatus.taxAmount, total: withStatus.total });
      }
      await invoicesRepo.recordHistory(tx, ctx, id, {
        action: nextStatus === 'sent' ? 'sent' : 'updated',
        fromStatus: existing.status,
        toStatus: withStatus.status,
      });
      return withStatus;
    }
    await invoicesRepo.recordHistory(tx, ctx, id, { action: 'updated', fromStatus: existing.status, toStatus: updated.status });
    return updated;
}

export async function prepareInvoiceDeliveryInTx(tx: Database, ctx: { organisationId: string; userId: string }, id: string, input: SendInvoiceRequest) {
    const invoice = await invoicesRepo.getInvoice(tx, ctx.organisationId, id);
    if (!invoice) throw new HTTPException(404, { message: 'Invoice not found' });
    if (invoice.status === 'draft') {
      await assertAccountingDateOpen(tx, ctx.organisationId, invoice.date);
      await assertGstSourceOpen(tx, ctx.organisationId, [{ kind: 'sales_document', dates: [invoice.date] }]);
    }
    const customer = await customersRepo.getCustomer(tx, ctx.organisationId, invoice.customerId);
    if (!customer) throw new HTTPException(400, { message: 'Customer not found' });

    const recipients = input.to && input.to.length > 0 ? input.to : [customer.email];
    const validRecipients = recipients.map((address) => address.trim()).filter((address) => address.length > 0);
    if (validRecipients.length === 0) {
      throw apiError(400, 'customer_email_required', 'Add an email to this customer');
    }

    const profile = await profileRepo.getBusinessProfile(tx, ctx.organisationId);
    assertGstBuyerInformation(profile, customer, invoice.currency, invoice.total, invoice.date, invoice);
    assertGstSellerReady(profile, invoice.date, invoice.taxAmount);
    return { invoice, recipients: validRecipients, businessName: profile?.name ?? 'EasyBizInvoice', businessEmail: profile?.email ?? null };
}

export async function completeInvoiceDeliveryInTx(tx: Database, ctx: { organisationId: string; userId: string }, prepared: InvoiceDto): Promise<InvoiceDto> {
  const id = prepared.id;
  const current = await invoicesRepo.getInvoice(tx, ctx.organisationId, id);
  if (!current) throw new HTTPException(404, { message: 'Invoice not found' });
  // Transport acceptance describes the prepared snapshot. A later edit,
  // cancellation or settlement must never be replaced by its completion.
  if (JSON.stringify({ ...current, effectiveStatus: undefined }) !== JSON.stringify({ ...prepared, effectiveStatus: undefined })) {
    throw apiError(409, 'INVOICE_CHANGED_AFTER_DELIVERY', 'Email was accepted for the earlier invoice snapshot. The invoice changed during delivery and has not been marked sent. Review its current state before sending again.');
  }
    // Resending a posted or cancelled document must not rewrite its financial status.
    if (prepared.status !== 'draft') {
      return prepared;
    }
    await assertGstSourceOpen(tx, ctx.organisationId, [{ kind: 'sales_document', dates: [prepared.date] }]);
    const sent = await invoicesRepo.updateInvoiceStatus(tx, ctx.organisationId, id, 'sent');
    if (!sent) throw new HTTPException(404, { message: 'Invoice not found' });
    await postInvoiceJournal(tx, ctx, { invoiceId: sent.id, invoiceNumber: sent.invoiceNumber, date: sent.date, subtotal: sent.subtotal, taxAmount: sent.taxAmount, total: sent.total });
    await invoicesRepo.recordHistory(tx, ctx, id, { action: 'sent', fromStatus: prepared.status, toStatus: 'sent' });
    return sent;
}

export type ManualDeliveryOptions = {
  /** Resend Idempotency-Key for this attempt. Omit to give the attempt a fresh key. */
  deliveryKey?: string;
};

/**
 * Manual sends and reminders need a key per attempt: Resend caches a key for
 * 24 hours and silently drops a repeat, so a static `invoice/<id>` key would
 * swallow a deliberate resend. Scheduled and recurring jobs keep passing their
 * own deterministic keys straight to the mailer.
 */
export function manualDeliveryKey(kind: 'invoice' | 'reminder' | 'quote', documentId: string, attempt: string = crypto.randomUUID()): string {
  return `manual-${kind}/${documentId}/${attempt}`;
}

export async function sendInvoiceForUser(
  db: Database,
  userId: string,
  id: string,
  input: SendInvoiceRequest,
  mailer: InvoiceMailer,
  options: ManualDeliveryOptions = {},
): Promise<InvoiceDto> {
  const prepared = await withOrganisationTx(db, userId, (tx, ctx) => prepareInvoiceDeliveryInTx(tx, ctx, id, input));

  if (mailer.availability === 'unavailable') {
    await mailer.sendInvoice({ invoiceId: prepared.invoice.id, invoiceNumber: prepared.invoice.invoiceNumber, to: prepared.recipients });
  }
  const shared = await shareService.createShareForUser(db, userId, id, { templateName: input.templateName ?? 'classic' });

  // Mail is after the create/update transaction. Status becomes sent only if the mailer accepts.
  try {
    await mailer.sendInvoice({
      invoiceId: prepared.invoice.id,
      invoiceNumber: prepared.invoice.invoiceNumber,
      to: prepared.recipients,
      amountDue: prepared.invoice.balanceDue,
      currency: prepared.invoice.currency,
      dueDate: prepared.invoice.dueDate,
      businessName: prepared.businessName,
      publicUrl: `${PUBLIC_APP_URL}/shared/invoice/${encodeURIComponent(shared.share.shareToken)}`,
      deliveryKey: options.deliveryKey ?? manualDeliveryKey('invoice', prepared.invoice.id),
      replyTo: prepared.businessEmail ?? undefined,
    });
  } catch (error) {
    if (error instanceof HTTPException && error.status === 503) throw error;
    if (prepared.invoice.status !== 'sent') {
      throw apiError(502, 'email_failed', 'Failed to send invoice email');
    }
    throw apiError(502, 'email_failed', 'Failed to resend invoice email');
  }

  return withOrganisationTx(db, userId, (tx, ctx) => completeInvoiceDeliveryInTx(tx, ctx, prepared.invoice));
}

export async function remindInvoiceForUser(
  db: Database,
  userId: string,
  id: string,
  input: RemindInvoiceRequest,
  mailer: InvoiceMailer,
  options: ManualDeliveryOptions = {},
): Promise<InvoiceDto> {
  const prepared = await withOrganisationTx(db, userId, async (tx, ctx) => {
    const invoice = await invoicesRepo.getInvoice(tx, ctx.organisationId, id);
    if (!invoice) throw new HTTPException(404, { message: 'Invoice not found' });
    const customer = await customersRepo.getCustomer(tx, ctx.organisationId, invoice.customerId);
    if (!customer) throw new HTTPException(400, { message: 'Customer not found' });

    const recipients = input.to && input.to.length > 0 ? input.to : [customer.email];
    const validRecipients = recipients.map((address) => address.trim()).filter((address) => address.length > 0);
    if (validRecipients.length === 0) {
      throw apiError(400, 'customer_email_required', 'Add an email to this customer');
    }

    const profile = await profileRepo.getBusinessProfile(tx, ctx.organisationId);
    return { invoice, recipients: validRecipients, businessName: profile?.name ?? 'EasyBizInvoice', businessEmail: profile?.email ?? null };
  });

  if (mailer.availability === 'unavailable') {
    const sendReminder = mailer.sendReminder?.bind(mailer) ?? mailer.sendInvoice.bind(mailer);
    await sendReminder({ invoiceId: prepared.invoice.id, invoiceNumber: prepared.invoice.invoiceNumber, to: prepared.recipients });
  }
  const shared = await shareService.createShareForUser(db, userId, id, { templateName: input.templateName ?? 'classic' });

  try {
    const sendReminder = mailer.sendReminder?.bind(mailer) ?? mailer.sendInvoice.bind(mailer);
    await sendReminder({
      invoiceId: prepared.invoice.id,
      invoiceNumber: prepared.invoice.invoiceNumber,
      to: prepared.recipients,
      subject: input.subject,
      html: input.html,
      amountDue: prepared.invoice.balanceDue,
      currency: prepared.invoice.currency,
      dueDate: prepared.invoice.dueDate,
      businessName: prepared.businessName,
      publicUrl: `${PUBLIC_APP_URL}/shared/invoice/${encodeURIComponent(shared.share.shareToken)}`,
      deliveryKey: options.deliveryKey ?? manualDeliveryKey('reminder', prepared.invoice.id),
      replyTo: prepared.businessEmail ?? undefined,
    });
  } catch (error) {
    if (error instanceof HTTPException && error.status === 503) throw error;
    throw apiError(502, 'email_failed', 'Failed to send payment reminder');
  }

  return prepared.invoice;
}
