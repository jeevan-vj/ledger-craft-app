import type { z } from 'zod';
import {
  gstReminderPreferenceSchema, gstReminderSettingsSchema, gstReminderUnsubscribeSchema, gstReturnReviewSchema, gstReviewSettingsSchema,
} from '@ledgercraft/contracts';
import { readApiFailure } from '@/lib/api/readApiError';

async function request<T>(path: string, schema: z.ZodType<T>, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(path, { method, credentials: 'include', ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
  if (!response.ok) throw new Error((await readApiFailure(response)).message);
  return schema.parse(await response.json());
}
const reviewPath = (id: string) => `/api/tax-returns/${encodeURIComponent(id)}/review`;
const withNote = (note: string) => (note.trim() ? { note: note.trim() } : {});

export const gstReviewApi = {
  review: (id: string) => request(reviewPath(id), gstReturnReviewSchema),
  send: (id: string, note: string) => request(`${reviewPath(id)}/send`, gstReturnReviewSchema, 'POST', withNote(note)),
  approve: (id: string, note: string) => request(`${reviewPath(id)}/approve`, gstReturnReviewSchema, 'POST', withNote(note)),
  returnToPrepared: (id: string, note: string) => request(`${reviewPath(id)}/return`, gstReturnReviewSchema, 'POST', { note: note.trim() }),
  settings: () => request('/api/tax/gst-settings/review', gstReviewSettingsSchema),
  saveSettings: (requireAccountantReview: boolean) => request('/api/tax/gst-settings/review', gstReviewSettingsSchema, 'PUT', { requireAccountantReview }),
};

const unsubscribePath = (token: string) => `/api/public/gst-reminders/unsubscribe/${encodeURIComponent(token)}`;
export const gstReminderApi = {
  settings: () => request('/api/tax/gst-settings/reminders', gstReminderSettingsSchema),
  saveSettings: (enabled: boolean) => request('/api/tax/gst-settings/reminders', gstReminderSettingsSchema, 'PUT', { enabled }),
  preference: () => request('/api/tax/gst-reminders/preference', gstReminderPreferenceSchema),
  savePreference: (optOut: boolean) => request('/api/tax/gst-reminders/preference', gstReminderPreferenceSchema, 'PUT', { optOut }),
  unsubscribeStatus: (token: string) => request(unsubscribePath(token), gstReminderUnsubscribeSchema),
  unsubscribe: (token: string) => request(unsubscribePath(token), gstReminderUnsubscribeSchema, 'POST'),
};
