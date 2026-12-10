-- translation_history 新增 status / abort_reason（spec #93 §2）。
-- SQLite 无法直接 ALTER 追加 CHECK 约束，drizzle-kit 因此走「建新表 + 拷数据 + 改名」重建路径；
-- 重建语句已完整承载两列与两条 CHECK，故此处删除其一并生成的冗余 ADD COLUMN 语句。
--
-- 前置依赖（不可当作自包含脚本复用）：
-- `DROP TABLE translation_history` 不触发级联删表，靠的是迁移连接以
-- `enableForeignKeyConstraints: false` 打开（见 packages/main/src/db/client.ts），而非下面这行 PRAGMA：
-- drizzle-orm@1.0.0-rc.5 的 node-sqlite migrator 经 `migrateSync`
-- （`sqlite-core/async/session.js`）把整批 pending 迁移包在同一个 `BEGIN…COMMIT` 里，
-- 而 SQLite 规定 `PRAGMA foreign_keys` 在事务内是 no-op（本机实测：事务内 OFF 后读回仍为 1）。
-- 即该行在本仓库实际执行路径上不生效，但单独拿到未开事务的连接上执行时会真生效，
-- 故本文件只是 drizzle-kit 的生成产物，不得脱离 client.ts 的迁移连接单独复用。
PRAGMA foreign_keys=OFF;--> statement-breakpoint
-- Issue #6165 patch: ensure TEXT PRIMARY KEY includes explicit NOT NULL（drizzle-kit 重建路径不输出该约束）
CREATE TABLE `__new_translation_history` (
	`id` text PRIMARY KEY NOT NULL,
	`source` text NOT NULL,
	`mode` text NOT NULL,
	`text` text NOT NULL,
	`context` text,
	`persona_id` text,
	`persona_name` text,
	`result_json` text NOT NULL,
	`status` text DEFAULT 'completed' NOT NULL,
	`abort_reason` text,
	`created_at` text NOT NULL,
	CONSTRAINT "ck_translation_history_source" CHECK("source" IN ('card','home')),
	CONSTRAINT "ck_translation_history_mode" CHECK("mode" IN ('word','sentence')),
	CONSTRAINT "ck_translation_history_text_len" CHECK(length(trim("text")) >= 1),
	CONSTRAINT "ck_translation_history_result_json" CHECK(json_valid("result_json") AND json_type("result_json") = 'object'),
	CONSTRAINT "ck_translation_history_status" CHECK("status" IN ('completed','aborted')),
	CONSTRAINT "ck_translation_history_abort_reason" CHECK("abort_reason" IS NULL OR "abort_reason" IN ('user_stopped','superseded'))
);
--> statement-breakpoint
-- 旧库升级场景下 status / abort_reason 均为新增列，不存在需要保留的旧值：显式回填
-- 'completed' / NULL，让迁移意图自证，不依赖列 DEFAULT 的隐式补值。
INSERT INTO `__new_translation_history`(`id`, `source`, `mode`, `text`, `context`, `persona_id`, `persona_name`, `result_json`, `status`, `abort_reason`, `created_at`) SELECT `id`, `source`, `mode`, `text`, `context`, `persona_id`, `persona_name`, `result_json`, 'completed', NULL, `created_at` FROM `translation_history`;--> statement-breakpoint
DROP TABLE `translation_history`;--> statement-breakpoint
ALTER TABLE `__new_translation_history` RENAME TO `translation_history`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `ix_translation_history_created_at` ON `translation_history` ("created_at" desc);--> statement-breakpoint
CREATE INDEX `ix_translation_history_mode_source` ON `translation_history` (`mode`,`source`,"created_at" desc);
