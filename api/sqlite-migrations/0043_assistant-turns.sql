-- Reverse: DROP TABLE assistant_turns;
CREATE TABLE `assistant_turns` (
	`id` text PRIMARY KEY NOT NULL,
	`organisation_id` text NOT NULL,
	`user_id` text NOT NULL,
	`conversation_id` text NOT NULL,
	`request_id` text NOT NULL,
	`idempotency_key` text,
	`status` text NOT NULL,
	`parts_json` text DEFAULT '[]' NOT NULL,
	`error_code` text,
	`error_message` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`finished_at` integer,
	FOREIGN KEY (`organisation_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`organisation_id`, `conversation_id`) REFERENCES `conversations`(`organisation_id`, `id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "assistant_turns_status_check" CHECK(status IN ('queued', 'running', 'completed', 'failed', 'cancelled'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `assistant_turns_org_id_uidx` ON `assistant_turns` (`organisation_id`,`id`);
--> statement-breakpoint
CREATE INDEX `assistant_turns_org_user_created_idx` ON `assistant_turns` (`organisation_id`,`user_id`,`created_at`);
--> statement-breakpoint
CREATE UNIQUE INDEX `assistant_turns_idempotency_uidx` ON `assistant_turns` (`organisation_id`,`user_id`,`idempotency_key`);
