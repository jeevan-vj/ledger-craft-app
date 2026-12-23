-- GST accountant review and due-date reminders (issue #237 part f). Additive.
-- `tax_returns.status` is unchanged: 'approved' there already means filed.
ALTER TABLE `tax_returns` ADD COLUMN `review_status` text NOT NULL DEFAULT 'prepared' CHECK (`review_status` IN ('prepared', 'sent_for_review', 'approved'));
--> statement-breakpoint
-- SQLite cannot alter a CHECK in place. `action` is NOT NULL without a default, so
-- copy the table instead of the column. Nothing references this table. Existing rows are preserved.
CREATE TABLE `__new_gst_return_audit_events` (
	`id` text PRIMARY KEY NOT NULL,
	`organisation_id` text NOT NULL,
	`tax_return_id` text NOT NULL,
	`actor_id` text NOT NULL,
	`action` text NOT NULL,
	`reason` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`organisation_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`organisation_id`,`tax_return_id`) REFERENCES `tax_returns`(`organisation_id`,`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "gst_return_audit_events_action_check" CHECK("action" IN ('reopen', 'send_for_review', 'approve', 'return_to_prepared', 'approval_invalidated'))
);
--> statement-breakpoint
INSERT INTO `__new_gst_return_audit_events` (`id`, `organisation_id`, `tax_return_id`, `actor_id`, `action`, `reason`, `created_at`)
SELECT `id`, `organisation_id`, `tax_return_id`, `actor_id`, `action`, `reason`, `created_at` FROM `gst_return_audit_events`;
--> statement-breakpoint
DROP TABLE `gst_return_audit_events`;
--> statement-breakpoint
ALTER TABLE `__new_gst_return_audit_events` RENAME TO `gst_return_audit_events`;
--> statement-breakpoint
CREATE UNIQUE INDEX `gst_return_audit_events_org_id_uidx` ON `gst_return_audit_events` (`organisation_id`,`id`);
--> statement-breakpoint
CREATE INDEX `gst_return_audit_events_org_idx` ON `gst_return_audit_events` (`organisation_id`);
--> statement-breakpoint
CREATE TABLE `gst_workflow_settings` (
	`organisation_id` text PRIMARY KEY NOT NULL,
	`require_accountant_review` integer DEFAULT false NOT NULL,
	`reminders_enabled` integer DEFAULT true NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`organisation_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
-- `user_id` is an Identity user. An invited accountant may not have a row in this
-- ledger's `users` table yet, so there is no foreign key to it.
CREATE TABLE `gst_reminder_opt_outs` (
	`id` text PRIMARY KEY NOT NULL,
	`organisation_id` text NOT NULL,
	`user_id` text NOT NULL,
	`opt_out` integer DEFAULT true NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`organisation_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `gst_reminder_opt_outs_org_user_uidx` ON `gst_reminder_opt_outs` (`organisation_id`,`user_id`);
--> statement-breakpoint
CREATE TABLE `gst_reminder_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`organisation_id` text NOT NULL,
	`period_start` text NOT NULL,
	`period_end` text NOT NULL,
	`due_date` text NOT NULL,
	`offset_days` integer NOT NULL,
	`recipient_user_id` text NOT NULL,
	`status` text NOT NULL,
	`reason` text,
	`attempts` integer DEFAULT 1 NOT NULL,
	`last_attempt_at` integer NOT NULL,
	`sent_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`organisation_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "gst_reminder_logs_offset_check" CHECK("offset_days" IN (7, 1)),
	CONSTRAINT "gst_reminder_logs_status_check" CHECK("status" IN ('sending', 'sent', 'skipped', 'failed'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `gst_reminder_logs_delivery_uidx` ON `gst_reminder_logs` (`organisation_id`,`period_start`,`period_end`,`offset_days`,`recipient_user_id`);
