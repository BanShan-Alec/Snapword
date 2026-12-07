-- Issue #6165 patch: ensure TEXT PRIMARY KEY includes explicit NOT NULL
CREATE TABLE `translation_history` (
	`id` text PRIMARY KEY NOT NULL,
	`source` text NOT NULL,
	`mode` text NOT NULL,
	`text` text NOT NULL,
	`context` text,
	`persona_id` text,
	`persona_name` text,
	`result_json` text NOT NULL,
	`created_at` text NOT NULL,
	CONSTRAINT "ck_translation_history_source" CHECK("source" IN ('card','home')),
	CONSTRAINT "ck_translation_history_mode" CHECK("mode" IN ('word','sentence')),
	CONSTRAINT "ck_translation_history_text_len" CHECK(length(trim("text")) >= 1),
	CONSTRAINT "ck_translation_history_result_json" CHECK(json_valid("result_json") AND json_type("result_json") = 'object')
);
--> statement-breakpoint
CREATE INDEX `ix_translation_history_created_at` ON `translation_history` ("created_at" desc);--> statement-breakpoint
CREATE INDEX `ix_translation_history_mode_source` ON `translation_history` (`mode`,`source`,"created_at" desc);