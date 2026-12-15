import type { TranslationResult } from '@app/shared/types/translate';
import { desc, sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export type Sense = { pos: string; def: string; example: string };
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

export const vocabulary = sqliteTable(
  'vocabulary',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    word: text('word').notNull(),
    wordNorm: text('word_norm').notNull(),
    phoneticUs: text('phonetic_us').notNull().default(''),
    phoneticUk: text('phonetic_uk'),
    contextSense: text('context_sense'),
    contextSnippet: text('context_snippet'),
    sensesJson: text('senses_json', { mode: 'json' }).$type<Sense[]>().notNull().default(sql`'[]'`),
    sourceTitle: text('source_title'),
    sourceDomain: text('source_domain'),
    tagsJson: text('tags_json', { mode: 'json' }).$type<string[]>().notNull().default(sql`'[]'`),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    rev: integer('rev').notNull().default(0),
    deletedAt: text('deleted_at'),
    deletedBatch: text('deleted_batch'),
    originDevice: text('origin_device').notNull(),
  },
  (t) => [
    uniqueIndex('ux_vocabulary_word_norm').on(t.wordNorm),
    index('ix_vocabulary_created_at_live').on(desc(t.createdAt)).where(sql`${t.deletedAt} IS NULL`),
    index('ix_vocabulary_updated_at_live').on(desc(t.updatedAt)).where(sql`${t.deletedAt} IS NULL`),
    index('ix_vocabulary_deleted_at').on(t.deletedAt),

    check('ck_vocabulary_word_len', sql`length(trim(${t.word})) BETWEEN 1 AND 120`),
    check('ck_vocabulary_word_norm_len', sql`length(${t.wordNorm}) BETWEEN 1 AND 120`),
    check('ck_vocabulary_phonetic_us_len', sql`length(${t.phoneticUs}) <= 120`),
    check(
      'ck_vocabulary_phonetic_uk_len',
      sql`${t.phoneticUk} IS NULL OR length(${t.phoneticUk}) <= 120`,
    ),
    check(
      'ck_vocabulary_context_sense_len',
      sql`${t.contextSense} IS NULL OR length(${t.contextSense}) <= 1000`,
    ),
    check(
      'ck_vocabulary_context_snippet_len',
      sql`${t.contextSnippet} IS NULL OR length(${t.contextSnippet}) <= 300`,
    ),
    check(
      'ck_vocabulary_senses_json',
      sql`json_valid(${t.sensesJson}) AND json_type(${t.sensesJson}) = 'array'`,
    ),
    check('ck_vocabulary_senses_len', sql`json_array_length(${t.sensesJson}) <= 5`),
    check(
      'ck_vocabulary_tags_json',
      sql`json_valid(${t.tagsJson}) AND json_type(${t.tagsJson}) = 'array'`,
    ),
    check('ck_vocabulary_tags_len', sql`json_array_length(${t.tagsJson}) <= 5`),
    check(
      'ck_vocabulary_source_title_len',
      sql`${t.sourceTitle} IS NULL OR length(${t.sourceTitle}) <= 300`,
    ),
    check(
      'ck_vocabulary_source_domain_len',
      sql`${t.sourceDomain} IS NULL OR length(${t.sourceDomain}) <= 255`,
    ),
  ],
);

export const term = sqliteTable(
  'term',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    term: text('term').notNull(),
    termNorm: text('term_norm').notNull(),
    matchType: text('match_type', {
      enum: ['exact', 'contains', 'regex'],
    }).notNull(),
    action: text('action', { enum: ['keep', 'translate'] }).notNull(),
    translation: text('translation'),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    rev: integer('rev').notNull().default(0),
    deletedAt: text('deleted_at'),
    deletedBatch: text('deleted_batch'),
    originDevice: text('origin_device').notNull(),
  },
  (t) => [
    uniqueIndex('ux_term_norm_match').on(t.termNorm, t.matchType),
    index('ix_term_enabled_live').on(t.enabled).where(sql`${t.deletedAt} IS NULL`),
    index('ix_term_updated_at_live').on(desc(t.updatedAt)).where(sql`${t.deletedAt} IS NULL`),
    index('ix_term_deleted_at').on(t.deletedAt),

    check('ck_term_len', sql`length(trim(${t.term})) BETWEEN 1 AND 200`),
    check('ck_term_norm_len', sql`length(${t.termNorm}) BETWEEN 1 AND 200`),
    check('ck_term_match_type', sql`${t.matchType} IN ('exact','contains','regex')`),
    check('ck_term_action', sql`${t.action} IN ('keep','translate')`),
    check(
      'ck_term_translation_pair',
      sql`
    (${t.deletedAt} IS NOT NULL)
    OR (${t.action} = 'translate' AND ${t.translation} IS NOT NULL AND length(trim(${t.translation})) > 0)
    OR (${t.action} = 'keep' AND ${t.translation} IS NULL)
  `,
    ),
    check(
      'ck_term_translation_len',
      sql`${t.translation} IS NULL OR length(${t.translation}) <= 500`,
    ),
  ],
);

export const setting = sqliteTable(
  'setting',
  {
    key: text('key').primaryKey().notNull(),
    valueJson: text('value_json', {
      mode: 'json',
    })
      .$type<JsonValue>()
      .notNull(),
    updatedAt: text('updated_at').notNull(),
    rev: integer('rev').notNull().default(0),
    originDevice: text('origin_device').notNull(),
  },
  (t) => [check('ck_setting_value_json', sql`json_valid(${t.valueJson})`)],
);

export const personas = sqliteTable(
  'personas',
  {
    id: text('id').primaryKey().notNull(),
    name: text('name').notNull(),
    prompt: text('prompt').notNull(),
    isSystem: integer('is_system', { mode: 'boolean' }).notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    rev: integer('rev').notNull().default(0),
    deletedAt: text('deleted_at'),
    originDevice: text('origin_device').notNull(),
  },
  (t) => [
    index('ix_personas_sort_live').on(t.sortOrder).where(sql`${t.deletedAt} IS NULL`),
    index('ix_personas_deleted_at').on(t.deletedAt),
    check('ck_personas_name_len', sql`length(trim(${t.name})) BETWEEN 1 AND 12`),
    check('ck_personas_prompt_len', sql`length(trim(${t.prompt})) BETWEEN 1 AND 300`),
  ],
);

export const translationHistory = sqliteTable(
  'translation_history',
  {
    id: text('id').primaryKey().notNull(),
    source: text('source', { enum: ['card', 'home'] }).notNull(),
    mode: text('mode', { enum: ['word', 'sentence'] }).notNull(),
    text: text('text').notNull(),
    context: text('context'),
    personaId: text('persona_id'),
    personaName: text('persona_name'),
    resultJson: text('result_json', { mode: 'json' }).$type<TranslationResult>().notNull(),
    status: text('status', { enum: ['completed', 'aborted'] })
      .notNull()
      .default('completed'),
    abortReason: text('abort_reason', { enum: ['user_stopped', 'superseded'] }),
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    index('ix_translation_history_created_at').on(desc(t.createdAt)),
    index('ix_translation_history_mode_source').on(t.mode, t.source, desc(t.createdAt)),
    check('ck_translation_history_source', sql`${t.source} IN ('card','home')`),
    check('ck_translation_history_mode', sql`${t.mode} IN ('word','sentence')`),
    check('ck_translation_history_text_len', sql`length(trim(${t.text})) >= 1`),
    check(
      'ck_translation_history_result_json',
      sql`json_valid(${t.resultJson}) AND json_type(${t.resultJson}) = 'object'`,
    ),
    check('ck_translation_history_status', sql`${t.status} IN ('completed','aborted')`),
    check(
      'ck_translation_history_abort_reason',
      sql`${t.abortReason} IS NULL OR ${t.abortReason} IN ('user_stopped','superseded')`,
    ),
  ],
);

export const translationCache = sqliteTable(
  'translation_cache',
  {
    id: text('id').notNull().primaryKey(),
    cacheKey: text('cache_key').notNull(),
    model: text('model').notNull(),
    contextVersion: text('context_version').notNull(),
    sourceText: text('source_text').notNull(),
    resultText: text('result_text').notNull(),
    createdAt: text('created_at').notNull(),
    lastUsedAt: text('last_used_at').notNull(),
    hitCount: integer('hit_count').notNull().default(0),
  },
  (t) => [
    uniqueIndex('ux_translation_cache_key').on(t.cacheKey),
    index('ix_translation_cache_last_used_at').on(t.lastUsedAt),

    check('ck_translation_cache_source_text_len', sql`length(${t.sourceText}) BETWEEN 1 AND 1500`),
    check('ck_translation_cache_result_text_nonempty', sql`length(trim(${t.resultText})) >= 1`),
    check(
      'ck_translation_cache_key_format',
      sql`length(${t.cacheKey}) = 64 AND ${t.cacheKey} NOT GLOB '*[^0-9a-f]*'`,
    ),
    check(
      'ck_translation_cache_context_version_nonempty',
      sql`length(trim(${t.contextVersion})) >= 1`,
    ),
    check('ck_translation_cache_hit_count_nonnegative', sql`${t.hitCount} >= 0`),
  ],
);

export const pageTranslationHistory = sqliteTable(
  'page_translation_history',
  {
    recordId: text('record_id').notNull().primaryKey(),
    url: text('url').notNull(),
    title: text('title').notNull(),
    chars: integer('chars').notNull(),
    segments: integer('segments').notNull(),
    estimatedTokens: integer('estimated_tokens').notNull(),
    cacheHits: integer('cache_hits').notNull(),
    status: text('status', {
      enum: ['running', 'ok', 'partial', 'aborted', 'limit-reached'],
    }).notNull(),
    triggerCount: integer('trigger_count').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    index('ix_page_translation_history_updated_at').on(desc(t.updatedAt)),
    index('ix_page_translation_history_url_updated_at').on(t.url, desc(t.updatedAt)),

    check('ck_page_translation_history_url_len', sql`length(${t.url}) BETWEEN 1 AND 2048`),
    check('ck_page_translation_history_title_len', sql`length(${t.title}) <= 200`),
    check('ck_page_translation_history_chars_nonnegative', sql`${t.chars} >= 0`),
    check('ck_page_translation_history_segments_nonnegative', sql`${t.segments} >= 0`),
    check(
      'ck_page_translation_history_estimated_tokens_nonnegative',
      sql`${t.estimatedTokens} >= 0`,
    ),
    check('ck_page_translation_history_cache_hits_nonnegative', sql`${t.cacheHits} >= 0`),
    check(
      'ck_page_translation_history_status',
      sql`${t.status} IN ('running','ok','partial','aborted','limit-reached')`,
    ),
    check('ck_page_translation_history_trigger_count_positive', sql`${t.triggerCount} >= 1`),
  ],
);

export type VocabularyTable = typeof vocabulary.$inferSelect;
export type NewVocabularyTable = typeof vocabulary.$inferInsert;
export type TermTable = typeof term.$inferSelect;
export type NewTermTable = typeof term.$inferInsert;
export type SettingTable = typeof setting.$inferSelect;
export type NewSettingTable = typeof setting.$inferInsert;
export type PersonaTable = typeof personas.$inferSelect;
export type NewPersonaTable = typeof personas.$inferInsert;
export type TranslationHistoryTable = typeof translationHistory.$inferSelect;
export type NewTranslationHistoryTable = typeof translationHistory.$inferInsert;
export type TranslationCacheTable = typeof translationCache.$inferSelect;
export type NewTranslationCacheTable = typeof translationCache.$inferInsert;
export type PageTranslationHistoryTable = typeof pageTranslationHistory.$inferSelect;
export type NewPageTranslationHistoryTable = typeof pageTranslationHistory.$inferInsert;
