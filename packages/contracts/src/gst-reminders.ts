import { z } from 'zod';

/** Calendar days before the GST due date when a reminder is sent. */
export const GST_REMINDER_OFFSETS = [7, 1] as const;

export const updateGstReminderSettingsRequestSchema = z.object({ enabled: z.boolean() }).strict();
export const gstReminderSettingsSchema = z.object({
  enabled: z.boolean(),
  emailAvailable: z.boolean(),
  warnings: z.array(z.string()),
}).strict();

/** The signed-in person's own choice for the current organisation. */
export const gstReminderPreferenceRequestSchema = z.object({ optOut: z.boolean() }).strict();
export const gstReminderPreferenceSchema = z.object({
  optOut: z.boolean(),
  /** False when this role is never emailed, so a client can explain why. */
  receivesReminders: z.boolean(),
}).strict();

export const gstReminderUnsubscribeSchema = z.object({
  organisationName: z.string(),
  optOut: z.boolean(),
}).strict();

export type UpdateGstReminderSettingsRequest = z.infer<typeof updateGstReminderSettingsRequestSchema>;
export type GstReminderSettings = z.infer<typeof gstReminderSettingsSchema>;
export type GstReminderPreferenceRequest = z.infer<typeof gstReminderPreferenceRequestSchema>;
export type GstReminderPreference = z.infer<typeof gstReminderPreferenceSchema>;
export type GstReminderUnsubscribe = z.infer<typeof gstReminderUnsubscribeSchema>;
