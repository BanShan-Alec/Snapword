-- Issue #6165 patch: ensure TEXT PRIMARY KEY includes explicit NOT NULL
CREATE TABLE `personas` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`prompt` text NOT NULL,
	`is_system` integer DEFAULT false NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`rev` integer DEFAULT 0 NOT NULL,
	`deleted_at` text,
	`origin_device` text NOT NULL,
	CONSTRAINT "ck_personas_name_len" CHECK(length(trim("name")) BETWEEN 1 AND 12),
	CONSTRAINT "ck_personas_prompt_len" CHECK(length(trim("prompt")) BETWEEN 1 AND 300)
);
--> statement-breakpoint
CREATE INDEX `ix_personas_sort_live` ON `personas` (`sort_order`) WHERE "personas"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `ix_personas_deleted_at` ON `personas` (`deleted_at`);