-- Tax to set aside (issue #238). Additive. No existing row changes.
-- Null means nobody has chosen yet, so no income tax is estimated.
ALTER TABLE `business_profiles` ADD COLUMN `entity_type` text CHECK (`entity_type` IN ('sole_trader', 'company'));
--> statement-breakpoint
CREATE TABLE `tax_estimate_inputs` (
	`id` text PRIMARY KEY NOT NULL,
	`organisation_id` text NOT NULL,
	`tax_year` integer NOT NULL,
	`other_income` text DEFAULT '0.00' NOT NULL,
	`last_year_residual_tax` text,
	`provisional_tax_paid` text DEFAULT '0.00' NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`organisation_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tax_estimate_inputs_org_year_uidx` ON `tax_estimate_inputs` (`organisation_id`,`tax_year`);
