import {
  gstReminderPreferenceRequestSchema,
  gstReviewNoteRequestSchema,
  returnGstReviewRequestSchema,
  updateGstReminderSettingsRequestSchema,
  updateGstReviewSettingsRequestSchema,
} from '@ledgercraft/contracts';
import { Hono } from 'hono';
import type { Database } from '../../db/client';
import type { AppEnv } from '../../types';
import { requireSession } from '../auth/require-session';
import type { InvoiceMailer } from '../invoices/mailer';
import { gstReturnReviewForUser, gstReviewSettingsForUser, moveGstReviewForUser, updateGstReviewSettingsForUser } from './gst-review';
import { gstReminderPreferenceForUser, gstReminderSettingsForUser, gstReminderUnsubscribe, setGstReminderPreferenceForUser, updateGstReminderSettingsForUser } from './gst-reminders';

export function gstWorkflowRoutes(options: { mailer?: InvoiceMailer; reminderSecret: string | null }) {
  const routes = new Hono<AppEnv>();
  const { mailer, reminderSecret } = options;
  for (const prefix of ['', '/api'] as const) {
    routes.get(`${prefix}/tax/gst-settings/review`, async (c) => {
      const { db, user } = await requireSession(c);
      return c.json(await gstReviewSettingsForUser(db, user.id));
    });
    routes.put(`${prefix}/tax/gst-settings/review`, async (c) => {
      const { db, user } = await requireSession(c);
      return c.json(await updateGstReviewSettingsForUser(db, user.id, updateGstReviewSettingsRequestSchema.parse(await c.req.json())));
    });
    routes.get(`${prefix}/tax/gst-settings/reminders`, async (c) => {
      const { db, user } = await requireSession(c);
      return c.json(await gstReminderSettingsForUser(db, user.id, mailer, reminderSecret));
    });
    routes.put(`${prefix}/tax/gst-settings/reminders`, async (c) => {
      const { db, user } = await requireSession(c);
      const { enabled } = updateGstReminderSettingsRequestSchema.parse(await c.req.json());
      const saved = await updateGstReminderSettingsForUser(db, user.id, enabled, mailer, reminderSecret);
      if (saved.enabled) await c.get('scheduleRecurringAlarm')?.(Date.now() + 60_000);
      return c.json(saved);
    });
    routes.get(`${prefix}/tax/gst-reminders/preference`, async (c) => {
      const { db, user } = await requireSession(c);
      return c.json(await gstReminderPreferenceForUser(db, user.id));
    });
    routes.put(`${prefix}/tax/gst-reminders/preference`, async (c) => {
      const { db, user } = await requireSession(c);
      const { optOut } = gstReminderPreferenceRequestSchema.parse(await c.req.json());
      return c.json(await setGstReminderPreferenceForUser(db, user.id, optOut));
    });
    routes.get(`${prefix}/tax-returns/:id/review`, async (c) => {
      const { db, user } = await requireSession(c);
      return c.json(await gstReturnReviewForUser(db, user.id, c.req.param('id')));
    });
    routes.post(`${prefix}/tax-returns/:id/review/send`, async (c) => {
      const { db, user } = await requireSession(c);
      return c.json(await moveGstReviewForUser(db, user.id, c.req.param('id'), 'send', gstReviewNoteRequestSchema.parse(await c.req.json()).note));
    });
    routes.post(`${prefix}/tax-returns/:id/review/approve`, async (c) => {
      const { db, user } = await requireSession(c);
      return c.json(await moveGstReviewForUser(db, user.id, c.req.param('id'), 'approve', gstReviewNoteRequestSchema.parse(await c.req.json()).note));
    });
    routes.post(`${prefix}/tax-returns/:id/review/return`, async (c) => {
      const { db, user } = await requireSession(c);
      return c.json(await moveGstReviewForUser(db, user.id, c.req.param('id'), 'return', returnGstReviewRequestSchema.parse(await c.req.json()).note));
    });
  }
  return routes;
}

/** Mounted before the session gate. The signed token is the only authority. */
export function publicGstReminderRoutes(db: Database, reminderSecret: string | null) {
  const routes = new Hono<AppEnv>();
  for (const prefix of ['', '/api'] as const) {
    const path = `${prefix}/public/gst-reminders/unsubscribe/:token` as const;
    routes.get(path, async (c) => c.json(await gstReminderUnsubscribe(db, reminderSecret, c.req.param('token'), false)));
    routes.post(path, async (c) => c.json(await gstReminderUnsubscribe(db, reminderSecret, c.req.param('token'), true)));
  }
  return routes;
}
