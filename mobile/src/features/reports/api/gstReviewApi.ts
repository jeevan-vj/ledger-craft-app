import {
  gstReminderPreferenceSchema, gstReminderSettingsSchema, gstReturnReviewSchema, gstReviewSettingsSchema,
} from '@ledgercraft/contracts';
import { apiRequest } from '@/features/auth/api/http';

const reviewPath = (id: string) => `/api/tax-returns/${id}/review`;
const send = (path: string, method: 'POST' | 'PUT', body: object) => apiRequest(path, { method, body: JSON.stringify(body) });
const withNote = (note: string) => (note.trim() ? { note: note.trim() } : {});

export const gstReviewApi = {
  async review(id: string) { return gstReturnReviewSchema.parse(await apiRequest(reviewPath(id), { method: 'GET' })); },
  async send(id: string, note: string) { return gstReturnReviewSchema.parse(await send(`${reviewPath(id)}/send`, 'POST', withNote(note))); },
  async approve(id: string, note: string) { return gstReturnReviewSchema.parse(await send(`${reviewPath(id)}/approve`, 'POST', withNote(note))); },
  async returnToPrepared(id: string, note: string) { return gstReturnReviewSchema.parse(await send(`${reviewPath(id)}/return`, 'POST', { note: note.trim() })); },
  async settings() { return gstReviewSettingsSchema.parse(await apiRequest('/api/tax/gst-settings/review', { method: 'GET' })); },
  async saveSettings(requireAccountantReview: boolean) { return gstReviewSettingsSchema.parse(await send('/api/tax/gst-settings/review', 'PUT', { requireAccountantReview })); },
  async reminders() { return gstReminderSettingsSchema.parse(await apiRequest('/api/tax/gst-settings/reminders', { method: 'GET' })); },
  async saveReminders(enabled: boolean) { return gstReminderSettingsSchema.parse(await send('/api/tax/gst-settings/reminders', 'PUT', { enabled })); },
  async preference() { return gstReminderPreferenceSchema.parse(await apiRequest('/api/tax/gst-reminders/preference', { method: 'GET' })); },
  async savePreference(optOut: boolean) { return gstReminderPreferenceSchema.parse(await send('/api/tax/gst-reminders/preference', 'PUT', { optOut })); },
};
