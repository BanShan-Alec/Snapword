-- Issue #6165 patch: TEXT PRIMARY KEY 必须显式 NOT NULL（drizzle-kit 生成器遗漏，见既有迁移同款修正）
CREATE TABLE `page_translation_history` (
	`record_id` text PRIMARY KEY NOT NULL,
	`url` text NOT NULL,
	`title` text NOT NULL,
	`chars` integer NOT NULL,
	`segments` integer NOT NULL,
	`estimated_tokens` integer NOT NULL,
	`cache_hits` integer NOT NULL,
	`status` text NOT NULL,
	`trigger_count` integer NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "ck_page_translation_history_url_len" CHECK(length("url") BETWEEN 1 AND 2048),
	CONSTRAINT "ck_page_translation_history_title_len" CHECK(length("title") <= 200),
	CONSTRAINT "ck_page_translation_history_chars_nonnegative" CHECK("chars" >= 0),
	CONSTRAINT "ck_page_translation_history_segments_nonnegative" CHECK("segments" >= 0),
	CONSTRAINT "ck_page_translation_history_estimated_tokens_nonnegative" CHECK("estimated_tokens" >= 0),
	CONSTRAINT "ck_page_translation_history_cache_hits_nonnegative" CHECK("cache_hits" >= 0),
	CONSTRAINT "ck_page_translation_history_status" CHECK("status" IN ('running','ok','partial','aborted','limit-reached')),
	CONSTRAINT "ck_page_translation_history_trigger_count_positive" CHECK("trigger_count" >= 1)
);
--> statement-breakpoint
CREATE TABLE `translation_cache` (
	`id` text PRIMARY KEY NOT NULL,
	`cache_key` text NOT NULL,
	`model` text NOT NULL,
	`context_version` text NOT NULL,
	`source_text` text NOT NULL,
	`result_text` text NOT NULL,
	`created_at` text NOT NULL,
	`last_used_at` text NOT NULL,
	`hit_count` integer DEFAULT 0 NOT NULL,
	CONSTRAINT "ck_translation_cache_source_text_len" CHECK(length("source_text") BETWEEN 1 AND 1500),
	CONSTRAINT "ck_translation_cache_result_text_nonempty" CHECK(length(trim("result_text")) >= 1),
	CONSTRAINT "ck_translation_cache_key_format" CHECK(length("cache_key") = 64 AND "cache_key" NOT GLOB '*[^0-9a-f]*'),
	CONSTRAINT "ck_translation_cache_context_version_nonempty" CHECK(length(trim("context_version")) >= 1),
	CONSTRAINT "ck_translation_cache_hit_count_nonnegative" CHECK("hit_count" >= 0)
);
--> statement-breakpoint
CREATE INDEX `ix_page_translation_history_updated_at` ON `page_translation_history` ("updated_at" desc);--> statement-breakpoint
CREATE INDEX `ix_page_translation_history_url_updated_at` ON `page_translation_history` (`url`,"updated_at" desc);--> statement-breakpoint
CREATE UNIQUE INDEX `ux_translation_cache_key` ON `translation_cache` (`cache_key`);--> statement-breakpoint
CREATE INDEX `ix_translation_cache_last_used_at` ON `translation_cache` (`last_used_at`);