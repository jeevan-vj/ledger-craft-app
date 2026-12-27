-- Quote requests received by webhook, and the keys that may send them. Additive. No existing table changes.
-- Only the SHA-256 of a key is stored. The window columns rate-limit each key.
CREATE TABLE `quote_request_sources` (
	`id` text PRIMARY KEY NOT NULL,
	`organisation_id` text NOT NULL,
	`name` text NOT NULL,
	`key_hash` text NOT NULL,
	`key_hint` text NOT NULL,
	`created_by` text NOT NULL,
	`window_started_at` integer,
	`window_count` integer DEFAULT 0 NOT NULL,
	`last_used_at` integer,
	`revoked_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`organisation_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "quote_request_sources_window_count_check" CHECK("window_count" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `quote_request_sources_org_id_uidx` ON `quote_request_sources` (`organisation_id`,`id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `quote_request_sources_key_hash_uidx` ON `quote_request_sources` (`key_hash`);
--> statement-breakpoint
CREATE TABLE `quote_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`organisation_id` text NOT NULL,
	`source_id` text NOT NULL,
	`external_id` text NOT NULL,
	`payload_hash` text NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`phone` text,
	`message` text NOT NULL,
	`items` text NOT NULL,
	`status` text DEFAULT 'new' NOT NULL,
	`quote_id` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`organisation_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`organisation_id`,`source_id`) REFERENCES `quote_request_sources`(`organisation_id`,`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`organisation_id`,`quote_id`) REFERENCES `quotes`(`organisation_id`,`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "quote_requests_status_check" CHECK("status" IN ('new', 'quoted', 'dismissed')),
	CONSTRAINT "quote_requests_quoted_check" CHECK(("status" = 'quoted') = ("quote_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `quote_requests_org_id_uidx` ON `quote_requests` (`organisation_id`,`id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `quote_requests_external_uidx` ON `quote_requests` (`organisation_id`,`source_id`,`external_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `quote_requests_quote_uidx` ON `quote_requests` (`organisation_id`,`quote_id`);
--> statement-breakpoint
CREATE INDEX `quote_requests_org_created_idx` ON `quote_requests` (`organisation_id`,`created_at`);
