import {
  createTaxReturnRequestSchema,
  fileTaxReturnRequestSchema,
  reopenGstReturnRequestSchema,
  updateTaxReturnRequestSchema,
  upsertTaxConfigurationRequestSchema,
  gstPreparationQuerySchema,
  gstAdjustmentPreparationRequestSchema,
  companyIncomeTaxPreparationRequestSchema,
  salesTaxReclassifyPreviewRequestSchema,
  salesTaxReclassifyRequestSchema,
  undoSalesTaxReclassificationRequestSchema,
  updateTaxSetAsideRequestSchema,
  createCustomsGstRequestSchema,
  payCustomsGstRequestSchema,
  voidCustomsGstRequestSchema,
  createGstCorrectionRequestSchema,
  resolveGstCorrectionRequestSchema,
} from '@ledgercraft/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../../types';
import { requireSession } from '../auth/require-session';
import * as taxService from './tax.service';
import { gstPreparationForUser, reviewedGstPreparationForUser } from './gst-preparation';
import { hashIdempotencyPayload, parseIdempotencyKey } from '../invoices/idempotency';
import { companyIncomeTaxPreparationForUser } from './company-income-tax';
import { gstSettingsRoutes } from './gst-settings';
import { applySalesTaxReclassificationForUser, listSalesTaxReclassificationsForUser, previewSalesTaxReclassificationForUser, undoSalesTaxReclassificationForUser } from './gst-sales-reclassify';
import { createCustomsGstForUser, listCustomsGstForUser, payCustomsGstForUser, voidCustomsGstForUser } from './customs-gst.service';
import { listGstCorrectionsForUser, recordGstCorrectionForUser, resolveGstCorrectionForUser } from './gst-correction.service';
import { gstMyIrSheetForUser } from './gst-myir-sheet';
import { taxSetAsideForUser, updateTaxSetAsideForUser } from './tax-set-aside';
import { apiError } from '../../http-error';

export function taxRoutes() {
  const routes = new Hono<AppEnv>();
  routes.route('', gstSettingsRoutes());

  for (const prefix of ['', '/api'] as const) {
    routes.get(`${prefix}/tax/gst-preparation`, async (c) => {
      const { db, user } = await requireSession(c);
      const period = gstPreparationQuerySchema.parse(c.req.query());
      return c.json(await gstPreparationForUser(db, user.id, period));
    });
    routes.post(`${prefix}/tax/gst-preparation`, async (c) => {
      const { db, user } = await requireSession(c);
      const input = gstAdjustmentPreparationRequestSchema.parse(await c.req.json());
      return c.json(await reviewedGstPreparationForUser(db, user.id, input));
    });
    routes.get(`${prefix}/tax/sales-tax-reclassifications`, async (c) => {
      const { db, user } = await requireSession(c);
      return c.json(await listSalesTaxReclassificationsForUser(db, user.id));
    });
    routes.post(`${prefix}/tax/sales-tax-reclassifications/preview`, async (c) => {
      const { db, user } = await requireSession(c);
      const input = salesTaxReclassifyPreviewRequestSchema.parse(await c.req.json());
      return c.json(await previewSalesTaxReclassificationForUser(db, user.id, input));
    });
    routes.post(`${prefix}/tax/sales-tax-reclassifications`, async (c) => {
      const { db, user } = await requireSession(c);
      const input = salesTaxReclassifyRequestSchema.parse(await c.req.json());
      return c.json(await applySalesTaxReclassificationForUser(db, user.id, input), 201);
    });
    routes.post(`${prefix}/tax/sales-tax-reclassifications/:id/undo`, async (c) => {
      const { db, user } = await requireSession(c);
      const input = undoSalesTaxReclassificationRequestSchema.parse(await c.req.json());
      return c.json(await undoSalesTaxReclassificationForUser(db, user.id, c.req.param('id'), input));
    });
    routes.get(`${prefix}/tax/customs-gst`, async (c) => {
      const { db, user } = await requireSession(c);
      return c.json(await listCustomsGstForUser(db, user.id));
    });
    routes.post(`${prefix}/tax/customs-gst`, async (c) => {
      const { db, user } = await requireSession(c);
      const input = createCustomsGstRequestSchema.parse(await c.req.json());
      const key = parseIdempotencyKey(c.req.header('Idempotency-Key'));
      const scope = key ? { key, method: 'POST', path: '/api/tax/customs-gst', requestHash: hashIdempotencyPayload(input) } : undefined;
      return c.json(await createCustomsGstForUser(db, user.id, input, scope), 201);
    });
    routes.post(`${prefix}/tax/customs-gst/:id/payment`, async (c) => {
      const { db, user } = await requireSession(c);
      const input = payCustomsGstRequestSchema.parse(await c.req.json());
      const key = parseIdempotencyKey(c.req.header('Idempotency-Key'));
      const scope = key ? { key, method: 'POST', path: `/api/tax/customs-gst/${c.req.param('id')}/payment`, requestHash: hashIdempotencyPayload(input) } : undefined;
      return c.json(await payCustomsGstForUser(db, user.id, c.req.param('id'), input, scope));
    });
    routes.get(`${prefix}/tax/gst-corrections`, async (c) => {
      const { db, user } = await requireSession(c);
      const period = gstPreparationQuerySchema.parse(c.req.query());
      return c.json(await listGstCorrectionsForUser(db, user.id, period.from, period.to));
    });
    routes.post(`${prefix}/tax/gst-corrections`, async (c) => {
      const { db, user } = await requireSession(c);
      const input = createGstCorrectionRequestSchema.parse(await c.req.json());
      const key = parseIdempotencyKey(c.req.header('Idempotency-Key'));
      const scope = key ? { key, method: 'POST', path: '/api/tax/gst-corrections', requestHash: hashIdempotencyPayload(input) } : undefined;
      const correction = await recordGstCorrectionForUser(db, user.id, input, scope);
      if (correction.status === 'over_limit') throw apiError(422, 'GST_CORRECTION_OVER_LIMIT', correction.guidance ?? 'Amend the original return in myIR instead of carrying this correction forward.');
      return c.json(correction, 201);
    });
    routes.post(`${prefix}/tax/gst-corrections/:id/resolve`, async (c) => {
      const { db, user } = await requireSession(c);
      const input = resolveGstCorrectionRequestSchema.parse(await c.req.json());
      return c.json(await resolveGstCorrectionForUser(db, user.id, c.req.param('id'), input));
    });
    routes.post(`${prefix}/tax/customs-gst/:id/void`, async (c) => {
      const { db, user } = await requireSession(c);
      const input = voidCustomsGstRequestSchema.parse(await c.req.json());
      const key = parseIdempotencyKey(c.req.header('Idempotency-Key'));
      const scope = key ? { key, method: 'POST', path: `/api/tax/customs-gst/${c.req.param('id')}/void`, requestHash: hashIdempotencyPayload(input) } : undefined;
      return c.json(await voidCustomsGstForUser(db, user.id, c.req.param('id'), input, scope));
    });
    routes.post(`${prefix}/tax/company-income-tax-preparation`, async (c) => {
      const { db, user } = await requireSession(c);
      const input = companyIncomeTaxPreparationRequestSchema.parse(await c.req.json());
      return c.json(await companyIncomeTaxPreparationForUser(db, user.id, input));
    });
    routes.get(`${prefix}/tax/set-aside`, async (c) => {
      const { db, user } = await requireSession(c);
      return c.json(await taxSetAsideForUser(db, user.id));
    });
    routes.put(`${prefix}/tax/set-aside`, async (c) => {
      const { db, user } = await requireSession(c);
      return c.json(await updateTaxSetAsideForUser(db, user.id, updateTaxSetAsideRequestSchema.parse(await c.req.json())));
    });
    routes.get(`${prefix}/tax-configurations`, async (c) => {
      const { db, user } = await requireSession(c);
      return c.json(await taxService.getTaxConfigurationForUser(db, user.id, c.req.query('countryCode') ?? 'NZ'));
    });

    routes.put(`${prefix}/tax-configurations`, async (c) => {
      const { db, user } = await requireSession(c);
      const input = upsertTaxConfigurationRequestSchema.parse(await c.req.json());
      return c.json(await taxService.upsertTaxConfigurationForUser(db, user.id, input));
    });

    routes.get(`${prefix}/tax-returns`, async (c) => {
      const { db, user } = await requireSession(c);
      return c.json(await taxService.listTaxReturnsForUser(db, user.id));
    });

    routes.get(`${prefix}/tax-returns/:id/myir-sheet`, async (c) => {
      const { db, user } = await requireSession(c);
      return c.json(await gstMyIrSheetForUser(db, user.id, c.req.param('id')));
    });

    routes.get(`${prefix}/tax-returns/:id/recalculation`, async (c) => {
      const { db, user } = await requireSession(c);
      return c.json(await taxService.recalculateGstReturnForUser(db, user.id, c.req.param('id')));
    });

    routes.get(`${prefix}/tax-returns/:id`, async (c) => {
      const { db, user } = await requireSession(c);
      return c.json(await taxService.getTaxReturnForUser(db, user.id, c.req.param('id')));
    });

    routes.post(`${prefix}/tax-returns`, async (c) => {
      const { db, user } = await requireSession(c);
      const input = createTaxReturnRequestSchema.parse(await c.req.json());
      const key = parseIdempotencyKey(c.req.header('Idempotency-Key'));
      const scope = key ? { key, method: 'POST', path: '/api/tax-returns', requestHash: hashIdempotencyPayload(input) } : undefined;
      return c.json(await taxService.createTaxReturnForUser(db, user.id, input, scope), 201);
    });

    routes.patch(`${prefix}/tax-returns/:id`, async (c) => {
      const { db, user } = await requireSession(c);
      const input = updateTaxReturnRequestSchema.parse(await c.req.json());
      return c.json(await taxService.updateTaxReturnForUser(db, user.id, c.req.param('id'), input));
    });

    routes.post(`${prefix}/tax-returns/:id/file`, async (c) => {
      const { db, user } = await requireSession(c);
      const input = fileTaxReturnRequestSchema.parse(await c.req.json());
      return c.json(await taxService.fileTaxReturnForUser(db, user.id, c.req.param('id'), input));
    });

    routes.post(`${prefix}/tax-returns/:id/reopen`, async (c) => {
      const { db, user } = await requireSession(c);
      const input = reopenGstReturnRequestSchema.parse(await c.req.json());
      return c.json(await taxService.reopenGstReturnForUser(db, user.id, c.req.param('id'), input));
    });

    routes.delete(`${prefix}/tax-returns/:id`, async (c) => {
      const { db, user } = await requireSession(c);
      await taxService.deleteTaxReturnForUser(db, user.id, c.req.param('id'));
      return c.body(null, 204);
    });
  }

  return routes;
}
