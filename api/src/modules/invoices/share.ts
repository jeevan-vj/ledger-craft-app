import {
  invoiceShareListResponseSchema,
  publicSharedInvoiceSchema,
  revokeInvoiceSharesResponseSchema,
  shareInvoiceResponseSchema,
  type CreateShareInvoiceRequest,
  type InvoiceShareListResponse,
  type PublicSharedInvoice,
  type RevokeInvoiceSharesResponse,
  type ShareInvoiceResponse,
} from '@ledgercraft/contracts';
import { and, desc, eq, gt, isNull, or, sql } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import type { Database } from '../../db/client';
import { sharedInvoices } from '../../db/schema/shared-invoices';
import { apiError } from '../../http-error';
import { withOrganisationTx } from '../auth/bind-organisation';
import * as profileRepo from '../business-profile/business-profile.repository';
import * as invoicesRepo from './invoices.repository';
import * as customersRepo from '../customers/customers.repository';
import { assertGstBuyerInformation, assertGstSellerReady } from './gst-compliance';

type ShareRow = typeof sharedInvoices.$inferSelect;

function parseExpiry(value: string | null | undefined): Date | null {
  if (value == null || value === '') return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw apiError(400, 'VALIDATION_ERROR', 'expiresAt must be an ISO date');
  }
  return parsed;
}

function templateNameOf(row: ShareRow): string {
  const templateData = (row.templateData ?? {}) as { templateName?: string };
  return templateData.templateName?.trim() || 'classic';
}

function presentShare(row: ShareRow): ShareInvoiceResponse {
  return shareInvoiceResponseSchema.parse({
    shareToken: row.shareToken,
    templateName: templateNameOf(row),
    expiresAt: row.expiresAt ? new Date(row.expiresAt).toISOString() : null,
    isActive: row.isActive,
    accessCount: row.accessCount,
    createdAt: new Date(row.createdAt).toISOString(),
  });
}

function activeShareWhere(organisationId: string, invoiceId: string, now: Date) {
  return and(
    eq(sharedInvoices.organisationId, organisationId),
    eq(sharedInvoices.originalInvoiceId, invoiceId),
    eq(sharedInvoices.isActive, true),
    or(isNull(sharedInvoices.expiresAt), gt(sharedInvoices.expiresAt, now)),
  );
}

async function listActiveShares(tx: Database, organisationId: string, invoiceId: string, now: Date) {
  return tx
    .select()
    .from(sharedInvoices)
    .where(activeShareWhere(organisationId, invoiceId, now))
    .orderBy(desc(sharedInvoices.createdAt), desc(sharedInvoices.id));
}

async function requireInvoice(tx: Database, organisationId: string, invoiceId: string) {
  const invoice = await invoicesRepo.getInvoice(tx, organisationId, invoiceId);
  if (!invoice) throw new HTTPException(404, { message: 'Invoice not found' });
  return invoice;
}

export async function listSharesForUser(
  db: Database,
  userId: string,
  invoiceId: string,
): Promise<InvoiceShareListResponse> {
  return withOrganisationTx(db, userId, async (tx, ctx) => {
    await requireInvoice(tx, ctx.organisationId, invoiceId);
    const rows = await listActiveShares(tx, ctx.organisationId, invoiceId, new Date());
    return invoiceShareListResponseSchema.parse({ shares: rows.map(presentShare) });
  });
}

export async function revokeSharesForUser(
  db: Database,
  userId: string,
  invoiceId: string,
): Promise<RevokeInvoiceSharesResponse> {
  return withOrganisationTx(db, userId, async (tx, ctx) => {
    await requireInvoice(tx, ctx.organisationId, invoiceId);
    const revoked = await deactivateInvoiceSharesInTx(tx, ctx.organisationId, invoiceId);
    return revokeInvoiceSharesResponseSchema.parse({ revoked });
  });
}

export async function createShareForUser(
  db: Database, userId: string, invoiceId: string, input: CreateShareInvoiceRequest,
): Promise<{ share: ShareInvoiceResponse; created: boolean }> {
  return withOrganisationTx(db, userId, (tx, ctx) => createInvoiceShareInTx(tx, ctx, invoiceId, input));
}

/** For authenticated server-owned jobs already bound to a verified organisation. */
export async function createInvoiceShareInTx(
  tx: Database, ctx: { organisationId: string; userId: string }, invoiceId: string, input: CreateShareInvoiceRequest,
): Promise<{ share: ShareInvoiceResponse; created: boolean }> {
  const invoice = await requireInvoice(tx, ctx.organisationId, invoiceId);
  const profile = await profileRepo.getBusinessProfile(tx, ctx.organisationId);
  if (!profile) {
    throw new HTTPException(400, { message: 'Set up your business profile first' });
  }
  const customer = await customersRepo.getCustomer(tx, ctx.organisationId, invoice.customerId);
  if (!customer) throw new HTTPException(400, { message: 'Customer not found' });
  assertGstBuyerInformation(profile, customer, invoice.currency, invoice.total, invoice.date, invoice);
  assertGstSellerReady(profile, invoice.date, invoice.taxAmount);

  const templateName = input.templateName ?? 'classic';
  const now = new Date();
  if (!input.replace) {
    const existing = (await listActiveShares(tx, ctx.organisationId, invoice.id, now))
      .find((row) => templateNameOf(row) === templateName);
    if (existing) return { share: presentShare(existing), created: false };
  }

  const expiresAt = parseExpiry(input.expiresAt);
  if (input.replace) await deactivateInvoiceSharesInTx(tx, ctx.organisationId, invoice.id);

  const shareToken = `${ctx.organisationId}_${crypto.randomUUID()}`;
  const attachments = (await invoicesRepo.listAttachments(tx, ctx.organisationId, invoice.id))
    .filter((attachment) => attachment.role !== 'source_document');
  const [row] = await tx.insert(sharedInvoices).values({
    organisationId: ctx.organisationId,
    originalInvoiceId: invoice.id,
    invoiceData: invoice,
    templateData: { templateName, businessProfile: profile, attachments },
    attachmentIds: attachments.map((attachment) => attachment.id),
    shareToken,
    expiresAt,
    accessCount: 0,
    isActive: true,
    createdBy: ctx.userId,
    createdAt: now,
  }).returning();
  if (!row) throw new HTTPException(500, { message: 'Share was not created' });
  return { share: presentShare(row), created: true };
}

function shareInactive(): never {
  throw apiError(410, 'SHARE_INACTIVE', 'This link is no longer active');
}

/** A share only stays live while its invoice is still an active, unarchived document. */
function isShareableInvoice(invoice: { status: string; archivedAt?: string | null } | undefined): invoice is NonNullable<typeof invoice> {
  return invoice != null && invoice.status !== 'cancelled' && !invoice.archivedAt;
}

/** Deactivate every active share for an invoice, inside the caller's organisation-bound transaction. */
export async function deactivateInvoiceSharesInTx(tx: Database, organisationId: string, invoiceId: string): Promise<number> {
  const rows = await tx
    .update(sharedInvoices)
    .set({ isActive: false })
    .where(and(
      eq(sharedInvoices.organisationId, organisationId),
      eq(sharedInvoices.originalInvoiceId, invoiceId),
      eq(sharedInvoices.isActive, true),
    ))
    .returning({ id: sharedInvoices.id });
  return rows.length;
}

export async function getPublicSharedInvoice(
  db: Database,
  token: string,
): Promise<PublicSharedInvoice> {
  const organisationId = token.split('_')[0] ?? '';
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(sharedInvoices).where(and(
      eq(sharedInvoices.organisationId, organisationId),
      eq(sharedInvoices.shareToken, token),
    )).limit(1);
    if (!row) throw new HTTPException(404, { message: 'Invoice not found' });
    const expired = row.expiresAt != null && row.expiresAt.getTime() <= Date.now();
    if (!row.isActive || expired) shareInactive();

    // The link is a pointer, not a snapshot: payments, credit notes, edits and
    // cancellation must show up on the very next view.
    const invoice = await invoicesRepo.getInvoice(tx, organisationId, row.originalInvoiceId);
    if (!isShareableInvoice(invoice)) shareInactive();
    const businessProfile = await profileRepo.getBusinessProfile(tx, organisationId);
    if (!businessProfile) shareInactive();
    const sharedIds = new Set((row.attachmentIds ?? []) as string[]);
    const attachments = (await invoicesRepo.listAttachments(tx, organisationId, invoice.id))
      .filter((attachment) => attachment.role !== 'source_document' && sharedIds.has(attachment.id));

    await tx.update(sharedInvoices).set({
      accessCount: sql`${sharedInvoices.accessCount} + 1`,
    }).where(and(
      eq(sharedInvoices.organisationId, organisationId),
      eq(sharedInvoices.id, row.id),
    ));

    // Buyer identity stays as it was on the tax invoice when shared (GST buyer
    // information); status, lines, payments and credits are always live.
    const issued = (row.invoiceData ?? {}) as Partial<Pick<typeof invoice, 'customerName' | 'customerEmail' | 'customerDetails'>>;
    return publicSharedInvoiceSchema.parse({
      invoice: {
        ...invoice,
        ...('customerName' in issued ? { customerName: issued.customerName } : {}),
        ...('customerEmail' in issued ? { customerEmail: issued.customerEmail } : {}),
        ...('customerDetails' in issued ? { customerDetails: issued.customerDetails } : {}),
      },
      templateName: templateNameOf(row),
      businessProfile,
      attachments,
    });
  });
}

export async function getPublicSharedAttachment(
  db: Database,
  token: string,
  attachmentId: string,
) {
  const organisationId = token.split('_')[0];
  const [share] = await db.select().from(sharedInvoices).where(and(
    eq(sharedInvoices.organisationId, organisationId), eq(sharedInvoices.shareToken, token),
    eq(sharedInvoices.isActive, true), or(isNull(sharedInvoices.expiresAt), gt(sharedInvoices.expiresAt, new Date())),
  )).limit(1);
  const ids = (share?.attachmentIds ?? []) as string[];
  if (!share || !ids.includes(attachmentId)) throw new HTTPException(404, { message: 'Attachment not found' });
  if (!isShareableInvoice(await invoicesRepo.getInvoice(db, organisationId, share.originalInvoiceId))) {
    throw new HTTPException(404, { message: 'Attachment not found' });
  }
  const attachment = await invoicesRepo.getAttachment(db, organisationId, share.originalInvoiceId, attachmentId);
  if (!attachment || attachment.role === 'source_document') throw new HTTPException(404, { message: 'Attachment not found' });
  return attachment;
}
