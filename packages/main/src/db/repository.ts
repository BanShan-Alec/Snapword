import crypto from 'node:crypto';
import {
  PAGE_TRANSLATION_HISTORY_MAX_ITEMS,
  PAGE_TRANSLATION_HISTORY_MERGE_WINDOW_MS,
  TRANSLATION_CACHE_MAX_ENTRIES,
  TRANSLATION_CACHE_TTL_MS,
} from '@app/shared/constants/extension-persistence';
import {
  DEFAULT_PERSONA_ID,
  DEFAULT_PERSONA_NAME,
  DEFAULT_PERSONA_PROMPT,
} from '@app/shared/constants/preferences';
import {
  HISTORY_MAX_ITEMS,
  type HistoryMode,
  type HistorySource,
  type ListHistoryInput,
  type TranslationHistoryItem,
} from '@app/shared/schemas/history';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import type { NodeSQLiteDatabase } from 'drizzle-orm/node-sqlite';
import { db as defaultDb } from './client.ts';
import {
  type JsonValue,
  pageTranslationHistory,
  personas,
  type Sense,
  setting,
  term,
  translationCache,
  translationHistory,
  vocabulary,
} from './schema.ts';

export interface VocabularyRecord {
  id: number;
  word: string;
  wordNorm: string;
  phoneticUs: string;
  phoneticUk: string | null;
  contextSense: string | null;
  contextSnippet: string | null;
  senses: Sense[];
  sourceTitle: string | null;
  sourceDomain: string | null;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  rev: number;
  deletedAt: string | null;
  deletedBatch: string | null;
  originDevice: string;
}

export interface UpsertWordInput {
  word: string;
  phoneticUs?: string;
  phoneticUk?: string | null;
  contextSense?: string | null;
  contextSnippet?: string | null;
  senses: Sense[];
  sourceTitle?: string | null;
  sourceDomain?: string | null;
  tags?: string[];
  originDevice?: string;
}

export interface UpsertWordResult {
  record: VocabularyRecord;
  isNew: boolean;
}

export interface TermRecord {
  id: number;
  term: string;
  termNorm: string;
  matchType: 'exact' | 'contains' | 'regex';
  action: 'keep' | 'translate';
  translation: string | null;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
  rev: number;
  deletedAt: string | null;
  deletedBatch: string | null;
  originDevice: string;
}

export interface UpsertTermInput {
  term: string;
  matchType: 'exact' | 'contains' | 'regex';
  action: 'keep' | 'translate';
  translation?: string | null;
  enabled?: boolean;
  originDevice?: string;
}

export interface SettingRecord {
  key: string;
  value: JsonValue;
  updatedAt: string;
  rev: number;
  originDevice: string;
}

export interface PersonaRecord {
  id: string;
  name: string;
  prompt: string;
  isSystem: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  rev: number;
  deletedAt: string | null;
  originDevice: string;
}

export interface SavePersonaRepoInput {
  id?: string;
  name: string;
  prompt: string;
  sortOrder?: number;
  originDevice?: string;
}

export function normalizeWord(word: string): string {
  return word.trim().normalize('NFC').toLowerCase();
}

export function normalizeTerm(t: string): string {
  return t.trim().normalize('NFC').toLowerCase();
}

export function escapeLike(str: string): string {
  return str.replace(/([\\%_])/g, '\\$1');
}

function mapVocabularyRow(row: typeof vocabulary.$inferSelect): VocabularyRecord {
  return {
    id: row.id,
    word: row.word,
    wordNorm: row.wordNorm,
    phoneticUs: row.phoneticUs,
    phoneticUk: row.phoneticUk,
    contextSense: row.contextSense,
    contextSnippet: row.contextSnippet,
    senses: Array.isArray(row.sensesJson) ? row.sensesJson : [],
    sourceTitle: row.sourceTitle,
    sourceDomain: row.sourceDomain,
    tags: Array.isArray(row.tagsJson) ? row.tagsJson : [],
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    rev: row.rev,
    deletedAt: row.deletedAt,
    deletedBatch: row.deletedBatch,
    originDevice: row.originDevice,
  };
}

function mapTermRow(row: typeof term.$inferSelect): TermRecord {
  return {
    id: row.id,
    term: row.term,
    termNorm: row.termNorm,
    matchType: row.matchType as 'exact' | 'contains' | 'regex',
    action: row.action as 'keep' | 'translate',
    translation: row.translation,
    enabled: Boolean(row.enabled),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    rev: row.rev,
    deletedAt: row.deletedAt,
    deletedBatch: row.deletedBatch,
    originDevice: row.originDevice,
  };
}

export class VocabularyRepository {
  constructor(private readonly database: NodeSQLiteDatabase = defaultDb) {}

  upsertWord(params: UpsertWordInput): UpsertWordResult {
    const trimmedWord = params.word.trim();
    if (trimmedWord.length < 1 || trimmedWord.length > 120) {
      throw new Error('Word length must be between 1 and 120 characters');
    }

    const wordNorm = normalizeWord(trimmedWord);
    if (wordNorm.length < 1 || wordNorm.length > 120) {
      throw new Error('Normalized word length must be between 1 and 120 characters');
    }

    if (!Array.isArray(params.senses) || params.senses.length === 0 || params.senses.length > 5) {
      throw new Error('Word senses must be an array of 1 to 5 items');
    }

    for (const sense of params.senses) {
      if (!sense.pos || !sense.def) {
        throw new Error('Every sense item must specify non-empty pos and def');
      }
    }

    const tags = Array.from(
      new Set(
        (params.tags ?? []).map((t) => t.trim()).filter((t) => t.length > 0 && t.length <= 32),
      ),
    ).slice(0, 5);

    const now = new Date().toISOString();
    const originDevice = params.originDevice ?? 'local-device';
    const phoneticUs = params.phoneticUs ?? '';
    const phoneticUk = params.phoneticUk ?? null;
    const contextSense = params.contextSense ?? null;
    const contextSnippet = params.contextSnippet ?? null;
    const sourceTitle = params.sourceTitle ?? null;
    const sourceDomain = params.sourceDomain ?? null;

    const existingRows = this.database
      .select({ id: vocabulary.id })
      .from(vocabulary)
      .where(eq(vocabulary.wordNorm, wordNorm))
      .limit(1)
      .all();
    const isNew = existingRows.length === 0;

    const rows = this.database
      .insert(vocabulary)
      .values({
        word: trimmedWord,
        wordNorm,
        phoneticUs,
        phoneticUk,
        contextSense,
        contextSnippet,
        sensesJson: params.senses,
        sourceTitle,
        sourceDomain,
        tagsJson: tags,
        createdAt: now,
        updatedAt: now,
        rev: 1,
        deletedAt: null,
        deletedBatch: null,
        originDevice,
      })
      .onConflictDoUpdate({
        target: vocabulary.wordNorm,
        set: {
          word: sql`excluded.word`,
          phoneticUs: sql`excluded.phonetic_us`,
          phoneticUk: sql`excluded.phonetic_uk`,
          contextSense: sql`excluded.context_sense`,
          contextSnippet: sql`excluded.context_snippet`,
          sensesJson: sql`excluded.senses_json`,
          sourceTitle: sql`excluded.source_title`,
          sourceDomain: sql`excluded.source_domain`,
          tagsJson: sql`CASE WHEN excluded.tags_json = '[]' THEN ${vocabulary.tagsJson} ELSE excluded.tags_json END`,
          deletedAt: sql`NULL`,
          deletedBatch: sql`NULL`,
          updatedAt: sql`excluded.updated_at`,
          rev: sql`${vocabulary.rev} + 1`,
          originDevice: sql`excluded.origin_device`,
        },
      })
      .returning()
      .all();

    const row = rows[0];
    return {
      record: mapVocabularyRow(row),
      isNew,
    };
  }

  getWords(options?: {
    limit?: number;
    offset?: number;
    tag?: string;
    search?: string;
    sort?: 'time' | 'alpha';
  }): VocabularyRecord[] {
    const limit = Math.max(1, options?.limit ?? 50);
    const offset = Math.max(0, options?.offset ?? 0);

    const conditions = [isNull(vocabulary.deletedAt)];
    if (options?.tag) {
      conditions.push(
        sql`EXISTS (SELECT 1 FROM json_each(${vocabulary.tagsJson}) WHERE json_each.value = ${options.tag})`,
      );
    }
    if (options?.search?.trim()) {
      const pattern = `%${escapeLike(options.search.trim().toLowerCase())}%`;
      conditions.push(
        or(
          sql`${vocabulary.wordNorm} LIKE ${pattern} ESCAPE '\\'`,
          sql`lower(coalesce(${vocabulary.contextSense}, '')) LIKE ${pattern} ESCAPE '\\'`,
          sql`lower(${vocabulary.sensesJson}) LIKE ${pattern} ESCAPE '\\'`,
        )!,
      );
    }

    const orderByClause =
      options?.sort === 'alpha' ? asc(vocabulary.wordNorm) : desc(vocabulary.createdAt);

    const rows = this.database
      .select()
      .from(vocabulary)
      .where(and(...conditions))
      .orderBy(orderByClause)
      .limit(limit)
      .offset(offset)
      .all();

    return rows.map(mapVocabularyRow);
  }

  countWords(options?: { tag?: string; search?: string }): number {
    const conditions = [isNull(vocabulary.deletedAt)];
    if (options?.tag) {
      conditions.push(
        sql`EXISTS (SELECT 1 FROM json_each(${vocabulary.tagsJson}) WHERE json_each.value = ${options.tag})`,
      );
    }
    if (options?.search?.trim()) {
      const pattern = `%${escapeLike(options.search.trim().toLowerCase())}%`;
      conditions.push(
        or(
          sql`${vocabulary.wordNorm} LIKE ${pattern} ESCAPE '\\'`,
          sql`lower(coalesce(${vocabulary.contextSense}, '')) LIKE ${pattern} ESCAPE '\\'`,
          sql`lower(${vocabulary.sensesJson}) LIKE ${pattern} ESCAPE '\\'`,
        )!,
      );
    }

    const rows = this.database
      .select({ count: sql<number>`count(*)` })
      .from(vocabulary)
      .where(and(...conditions))
      .all();

    return Number(rows[0]?.count ?? 0);
  }

  getAllLiveWords(): VocabularyRecord[] {
    const rows = this.database
      .select()
      .from(vocabulary)
      .where(isNull(vocabulary.deletedAt))
      .orderBy(desc(vocabulary.createdAt))
      .all();

    return rows.map(mapVocabularyRow);
  }

  getAllWordsForBackup(): VocabularyRecord[] {
    const rows = this.database.select().from(vocabulary).orderBy(asc(vocabulary.wordNorm)).all();
    return rows.map(mapVocabularyRow);
  }

  getWordById(id: number): VocabularyRecord | null {
    const rows = this.database
      .select()
      .from(vocabulary)
      .where(and(isNull(vocabulary.deletedAt), eq(vocabulary.id, id)))
      .limit(1)
      .all();

    return rows.length > 0 ? mapVocabularyRow(rows[0]) : null;
  }

  getWordByNorm(wordNorm: string, includeDeleted = false): VocabularyRecord | null {
    const conditions = [eq(vocabulary.wordNorm, wordNorm)];
    if (!includeDeleted) {
      conditions.push(isNull(vocabulary.deletedAt));
    }

    const rows = this.database
      .select()
      .from(vocabulary)
      .where(and(...conditions))
      .limit(1)
      .all();

    return rows.length > 0 ? mapVocabularyRow(rows[0]) : null;
  }

  searchWords(query: string, limit = 200): VocabularyRecord[] {
    const trimmed = query.trim();
    if (!trimmed) {
      return [];
    }

    const pattern = `%${escapeLike(trimmed.toLowerCase())}%`;
    const rows = this.database
      .select()
      .from(vocabulary)
      .where(
        and(
          isNull(vocabulary.deletedAt),
          or(
            sql`${vocabulary.wordNorm} LIKE ${pattern} ESCAPE '\\'`,
            sql`lower(coalesce(${vocabulary.contextSense}, '')) LIKE ${pattern} ESCAPE '\\'`,
            sql`lower(${vocabulary.sensesJson}) LIKE ${pattern} ESCAPE '\\'`,
          ),
        ),
      )
      .orderBy(desc(vocabulary.createdAt))
      .limit(Math.min(limit, 500))
      .all();

    return rows.map(mapVocabularyRow);
  }

  softDeleteWord(
    id: number | number[],
    deviceId = 'local-device',
  ): { batchId: string; affectedCount: number } {
    const batchId = crypto.randomUUID();
    const now = new Date().toISOString();
    const idList = Array.isArray(id) ? id : [id];

    if (idList.length === 0) {
      return { batchId, affectedCount: 0 };
    }

    const res = this.database
      .update(vocabulary)
      .set({
        deletedAt: now,
        deletedBatch: batchId,
        updatedAt: now,
        rev: sql`${vocabulary.rev} + 1`,
        originDevice: deviceId,
      })
      .where(and(isNull(vocabulary.deletedAt), inArray(vocabulary.id, idList)))
      .run();

    return {
      batchId,
      affectedCount: (res as { changes?: number }).changes ?? 0,
    };
  }

  softDeleteAll(deviceId = 'local-device'): { batchId: string; affectedCount: number } {
    const batchId = crypto.randomUUID();
    const now = new Date().toISOString();

    const res = this.database
      .update(vocabulary)
      .set({
        deletedAt: now,
        deletedBatch: batchId,
        updatedAt: now,
        rev: sql`${vocabulary.rev} + 1`,
        originDevice: deviceId,
      })
      .where(isNull(vocabulary.deletedAt))
      .run();

    return {
      batchId,
      affectedCount: (res as { changes?: number }).changes ?? 0,
    };
  }

  undoBatch(batchId: string, deviceId = 'local-device'): { restoredCount: number } {
    const now = new Date().toISOString();
    const res = this.database
      .update(vocabulary)
      .set({
        deletedAt: null,
        deletedBatch: null,
        updatedAt: now,
        rev: sql`${vocabulary.rev} + 1`,
        originDevice: deviceId,
      })
      .where(eq(vocabulary.deletedBatch, batchId))
      .run();

    return {
      restoredCount: (res as { changes?: number }).changes ?? 0,
    };
  }

  updateWordTags(id: number, tags: string[], deviceId = 'local-device'): VocabularyRecord | null {
    const cleanTags = Array.from(
      new Set(tags.map((t) => t.trim()).filter((t) => t.length > 0 && t.length <= 32)),
    ).slice(0, 5);
    const now = new Date().toISOString();
    const rows = this.database
      .update(vocabulary)
      .set({
        tagsJson: cleanTags,
        updatedAt: now,
        rev: sql`${vocabulary.rev} + 1`,
        originDevice: deviceId,
      })
      .where(and(eq(vocabulary.id, id), isNull(vocabulary.deletedAt)))
      .returning()
      .all();

    return rows.length > 0 ? mapVocabularyRow(rows[0]) : null;
  }

  purgeOldTombstones(options?: { fiveSecondsAgoCutoff?: string; hardDeleteCutoff?: string }): {
    cleanedCount: number;
    hardDeletedCount: number;
  } {
    const fiveSecondsAgo =
      options?.fiveSecondsAgoCutoff ?? new Date(Date.now() - 5000).toISOString();

    const cleanRes = this.database
      .update(vocabulary)
      .set({
        phoneticUs: '',
        phoneticUk: null,
        contextSense: null,
        contextSnippet: null,
        sensesJson: sql`'[]'`,
        sourceTitle: null,
        sourceDomain: null,
        tagsJson: sql`'[]'`,
      })
      .where(and(isNotNull(vocabulary.deletedAt), lt(vocabulary.deletedAt, fiveSecondsAgo)))
      .run();

    let hardDeletedCount = 0;
    if (options?.hardDeleteCutoff) {
      const deleteRes = this.database
        .delete(vocabulary)
        .where(
          and(isNotNull(vocabulary.deletedAt), lt(vocabulary.deletedAt, options.hardDeleteCutoff)),
        )
        .run();
      hardDeletedCount = (deleteRes as { changes?: number }).changes ?? 0;
    }

    return {
      cleanedCount: (cleanRes as { changes?: number }).changes ?? 0,
      hardDeletedCount,
    };
  }
}

export class TermRepository {
  constructor(private readonly database: NodeSQLiteDatabase = defaultDb) {}

  upsertTerm(params: UpsertTermInput): TermRecord {
    const trimmed = params.term.trim();
    if (trimmed.length < 1 || trimmed.length > 200) {
      throw new Error('Term length must be between 1 and 200 characters');
    }

    if (params.matchType === 'regex') {
      try {
        new RegExp(trimmed);
      } catch (e) {
        throw new Error(`Invalid regular expression: ${(e as Error).message}`);
      }
    }

    if (params.action === 'translate') {
      if (!params.translation || params.translation.trim().length === 0) {
        throw new Error('Translation must be provided when action is "translate"');
      }
    } else if (params.action === 'keep') {
      if (params.translation) {
        throw new Error('Translation must be null when action is "keep"');
      }
    }

    const termNorm = normalizeTerm(trimmed);
    const now = new Date().toISOString();
    const originDevice = params.originDevice ?? 'local-device';
    const translation = params.translation ? params.translation.trim() : null;
    const enabled = params.enabled ?? true;

    const rows = this.database
      .insert(term)
      .values({
        term: trimmed,
        termNorm,
        matchType: params.matchType,
        action: params.action,
        translation,
        enabled,
        createdAt: now,
        updatedAt: now,
        rev: 1,
        deletedAt: null,
        deletedBatch: null,
        originDevice,
      })
      .onConflictDoUpdate({
        target: [term.termNorm, term.matchType],
        set: {
          term: sql`excluded.term`,
          action: sql`excluded.action`,
          translation: sql`excluded.translation`,
          enabled: sql`excluded.enabled`,
          deletedAt: sql`NULL`,
          deletedBatch: sql`NULL`,
          updatedAt: sql`excluded.updated_at`,
          rev: sql`${term.rev} + 1`,
          originDevice: sql`excluded.origin_device`,
        },
      })
      .returning()
      .all();

    return mapTermRow(rows[0]);
  }

  getLiveTerms(): TermRecord[] {
    const rows = this.database
      .select()
      .from(term)
      .where(and(isNull(term.deletedAt), eq(term.enabled, true)))
      .orderBy(desc(term.updatedAt))
      .all();

    return rows.map(mapTermRow);
  }

  listAllTerms(): TermRecord[] {
    const rows = this.database
      .select()
      .from(term)
      .where(isNull(term.deletedAt))
      .orderBy(desc(term.updatedAt), desc(term.id))
      .all();

    return rows.map(mapTermRow);
  }

  getTermById(id: number, includeDeleted = false): TermRecord | null {
    const conditions = [eq(term.id, id)];
    if (!includeDeleted) {
      conditions.push(isNull(term.deletedAt));
    }
    const rows = this.database
      .select()
      .from(term)
      .where(and(...conditions))
      .limit(1)
      .all();
    return rows.length > 0 ? mapTermRow(rows[0]) : null;
  }

  getTermByNormAndMatch(
    termNorm: string,
    matchType: 'exact' | 'contains' | 'regex',
    includeDeleted = false,
  ): TermRecord | null {
    const conditions = [eq(term.termNorm, termNorm), eq(term.matchType, matchType)];
    if (!includeDeleted) {
      conditions.push(isNull(term.deletedAt));
    }
    const rows = this.database
      .select()
      .from(term)
      .where(and(...conditions))
      .limit(1)
      .all();
    return rows.length > 0 ? mapTermRow(rows[0]) : null;
  }

  saveTerm(params: UpsertTermInput & { id?: number }): TermRecord {
    const trimmed = params.term.trim();
    if (trimmed.length < 1 || trimmed.length > 200) {
      throw new Error('Term length must be between 1 and 200 characters');
    }

    if (params.matchType === 'regex') {
      try {
        new RegExp(trimmed);
      } catch (e) {
        throw new Error(`Invalid regular expression: ${(e as Error).message}`);
      }
    }

    const translation = params.action === 'translate' ? (params.translation?.trim() ?? '') : null;
    if (params.action === 'translate' && (!translation || translation.length === 0)) {
      throw new Error('Translation must be provided when action is "translate"');
    }

    const termNorm = normalizeTerm(trimmed);
    const originDevice = params.originDevice ?? 'local-device';

    if (params.id === undefined) {
      const existingLive = this.getTermByNormAndMatch(termNorm, params.matchType, false);
      if (existingLive) {
        throw new Error('Term rule already exists');
      }
      return this.upsertTerm({
        ...params,
        term: trimmed,
        translation,
        originDevice,
      });
    }

    const current = this.getTermById(params.id, false);
    if (!current) {
      throw new Error('Term rule not found');
    }

    const conflict = this.getTermByNormAndMatch(termNorm, params.matchType, true);
    if (conflict && conflict.id !== current.id) {
      if (conflict.deletedAt === null) {
        throw new Error('Term rule already exists');
      }
      this.database.delete(term).where(eq(term.id, conflict.id)).run();
    }

    const now = new Date().toISOString();
    const rows = this.database
      .update(term)
      .set({
        term: trimmed,
        termNorm,
        matchType: params.matchType,
        action: params.action,
        translation,
        enabled: params.enabled ?? current.enabled,
        updatedAt: now,
        rev: sql`${term.rev} + 1`,
        originDevice,
      })
      .where(and(eq(term.id, current.id), isNull(term.deletedAt)))
      .returning()
      .all();

    return mapTermRow(rows[0]);
  }

  setTermEnabled(id: number, enabled: boolean, deviceId = 'local-device'): TermRecord | null {
    const now = new Date().toISOString();
    const rows = this.database
      .update(term)
      .set({
        enabled,
        updatedAt: now,
        rev: sql`${term.rev} + 1`,
        originDevice: deviceId,
      })
      .where(and(eq(term.id, id), isNull(term.deletedAt)))
      .returning()
      .all();
    return rows.length > 0 ? mapTermRow(rows[0]) : null;
  }

  getAllTermsForBackup(): TermRecord[] {
    const rows = this.database
      .select()
      .from(term)
      .orderBy(asc(term.termNorm), asc(term.matchType))
      .all();
    return rows.map(mapTermRow);
  }

  softDeleteTerm(
    id: number | number[],
    deviceId = 'local-device',
  ): { batchId: string; affectedCount: number } {
    const batchId = crypto.randomUUID();
    const now = new Date().toISOString();
    const idList = Array.isArray(id) ? id : [id];

    if (idList.length === 0) {
      return { batchId, affectedCount: 0 };
    }

    const res = this.database
      .update(term)
      .set({
        deletedAt: now,
        deletedBatch: batchId,
        updatedAt: now,
        rev: sql`${term.rev} + 1`,
        originDevice: deviceId,
      })
      .where(and(isNull(term.deletedAt), inArray(term.id, idList)))
      .run();

    return {
      batchId,
      affectedCount: (res as { changes?: number }).changes ?? 0,
    };
  }

  undoBatch(batchId: string, deviceId = 'local-device'): { restoredCount: number } {
    const now = new Date().toISOString();
    const res = this.database
      .update(term)
      .set({
        deletedAt: null,
        deletedBatch: null,
        updatedAt: now,
        rev: sql`${term.rev} + 1`,
        originDevice: deviceId,
      })
      .where(eq(term.deletedBatch, batchId))
      .run();

    return {
      restoredCount: (res as { changes?: number }).changes ?? 0,
    };
  }
}

export class SettingRepository {
  constructor(private readonly database: NodeSQLiteDatabase = defaultDb) {}

  getSetting(key: string): SettingRecord | null {
    const rows = this.database.select().from(setting).where(eq(setting.key, key)).limit(1).all();

    if (rows.length === 0) {
      return null;
    }

    const row = rows[0];
    return {
      key: row.key,
      value: row.valueJson,
      updatedAt: row.updatedAt,
      rev: row.rev,
      originDevice: row.originDevice,
    };
  }

  setSetting(key: string, value: JsonValue, originDevice = 'local-device'): SettingRecord {
    if (!key || key.trim().length === 0) {
      throw new Error('Setting key must not be empty');
    }

    const now = new Date().toISOString();
    const rows = this.database
      .insert(setting)
      .values({
        key: key.trim(),
        valueJson: value,
        updatedAt: now,
        rev: 1,
        originDevice,
      })
      .onConflictDoUpdate({
        target: setting.key,
        set: {
          valueJson: sql`excluded.value_json`,
          updatedAt: sql`excluded.updated_at`,
          rev: sql`${setting.rev} + 1`,
          originDevice: sql`excluded.origin_device`,
        },
      })
      .returning()
      .all();

    const row = rows[0];
    return {
      key: row.key,
      value: row.valueJson,
      updatedAt: row.updatedAt,
      rev: row.rev,
      originDevice: row.originDevice,
    };
  }

  getAllSettings(): SettingRecord[] {
    const rows = this.database.select().from(setting).orderBy(asc(setting.key)).all();
    return rows.map((r: typeof setting.$inferSelect) => ({
      key: r.key,
      value: r.valueJson,
      updatedAt: r.updatedAt,
      rev: r.rev,
      originDevice: r.originDevice,
    }));
  }

  deleteSetting(key: string): void {
    this.database.delete(setting).where(eq(setting.key, key)).run();
  }
}

function mapPersonaRow(row: typeof personas.$inferSelect): PersonaRecord {
  return {
    id: row.id,
    name: row.name,
    prompt: row.prompt,
    isSystem: Boolean(row.isSystem),
    sortOrder: row.sortOrder,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    rev: row.rev,
    deletedAt: row.deletedAt,
    originDevice: row.originDevice,
  };
}

export class PersonaRepository {
  constructor(private readonly database: NodeSQLiteDatabase = defaultDb) {}

  ensureSystemDefault(originDevice = 'local-device'): PersonaRecord {
    const existing = this.getById(DEFAULT_PERSONA_ID, true);
    if (existing && existing.deletedAt === null) {
      return existing;
    }

    const now = new Date().toISOString();
    const rows = this.database
      .insert(personas)
      .values({
        id: DEFAULT_PERSONA_ID,
        name: DEFAULT_PERSONA_NAME,
        prompt: DEFAULT_PERSONA_PROMPT,
        isSystem: true,
        sortOrder: 0,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        rev: (existing?.rev ?? 0) + 1,
        deletedAt: null,
        originDevice,
      })
      .onConflictDoUpdate({
        target: personas.id,
        set: {
          isSystem: true,
          deletedAt: null,
          updatedAt: sql`excluded.updated_at`,
          rev: sql`${personas.rev} + 1`,
          originDevice: sql`excluded.origin_device`,
        },
      })
      .returning()
      .all();

    return mapPersonaRow(rows[0]);
  }

  getById(id: string, includeDeleted = false): PersonaRecord | null {
    const conditions = [eq(personas.id, id)];
    if (!includeDeleted) {
      conditions.push(isNull(personas.deletedAt));
    }

    const rows = this.database
      .select()
      .from(personas)
      .where(and(...conditions))
      .limit(1)
      .all();

    return rows.length > 0 ? mapPersonaRow(rows[0]) : null;
  }

  listLivePersonas(): PersonaRecord[] {
    const rows = this.database
      .select()
      .from(personas)
      .where(isNull(personas.deletedAt))
      .orderBy(asc(personas.sortOrder), asc(personas.createdAt))
      .all();

    return rows.map(mapPersonaRow);
  }

  getAllPersonasForBackup(): PersonaRecord[] {
    const rows = this.database.select().from(personas).orderBy(asc(personas.id)).all();
    return rows.map(mapPersonaRow);
  }

  savePersona(input: SavePersonaRepoInput): PersonaRecord {
    const name = input.name.trim();
    const prompt = input.prompt.trim();
    if (name.length < 1 || name.length > 12) {
      throw new Error('Persona name must be between 1 and 12 characters');
    }
    if (prompt.length < 1 || prompt.length > 300) {
      throw new Error('Persona prompt must be between 1 and 300 characters');
    }

    const now = new Date().toISOString();
    const originDevice = input.originDevice ?? 'local-device';
    const targetId = input.id?.trim() || crypto.randomUUID();
    const existing = this.getById(targetId, true);

    const sortOrder =
      input.sortOrder ?? existing?.sortOrder ?? (targetId === DEFAULT_PERSONA_ID ? 0 : 100);
    const isSystem = targetId === DEFAULT_PERSONA_ID ? true : Boolean(existing?.isSystem);

    const rows = this.database
      .insert(personas)
      .values({
        id: targetId,
        name,
        prompt,
        isSystem,
        sortOrder,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        rev: 1,
        deletedAt: null,
        originDevice,
      })
      .onConflictDoUpdate({
        target: personas.id,
        set: {
          name: sql`excluded.name`,
          prompt: sql`excluded.prompt`,
          sortOrder: sql`excluded.sort_order`,
          deletedAt: sql`NULL`,
          updatedAt: sql`excluded.updated_at`,
          rev: sql`${personas.rev} + 1`,
          originDevice: sql`excluded.origin_device`,
        },
      })
      .returning()
      .all();

    return mapPersonaRow(rows[0]);
  }

  softDeletePersona(id: string, originDevice = 'local-device'): boolean {
    const existing = this.getById(id, false);
    if (!existing) {
      return false;
    }
    if (existing.isSystem || id === DEFAULT_PERSONA_ID) {
      throw new Error('Cannot delete system built-in persona');
    }

    const now = new Date().toISOString();
    const res = this.database
      .update(personas)
      .set({
        deletedAt: now,
        updatedAt: now,
        rev: sql`${personas.rev} + 1`,
        originDevice,
      })
      .where(and(eq(personas.id, id), isNull(personas.deletedAt)))
      .run();

    return ((res as { changes?: number }).changes ?? 0) > 0;
  }
}

function mapHistoryRow(row: typeof translationHistory.$inferSelect): TranslationHistoryItem {
  const parsedTime = Date.parse(row.createdAt);
  return {
    id: row.id,
    timestamp: Number.isFinite(parsedTime) ? parsedTime : 0,
    createdAt: row.createdAt,
    source: row.source as HistorySource,
    mode: row.mode as HistoryMode,
    text: row.text,
    ...(row.context !== null ? { context: row.context } : {}),
    personaId: row.personaId,
    personaName: row.personaName,
    result: row.resultJson,
    // 旧库升级后的既有行由 DEFAULT 'completed' 补齐；abort_reason 仅终止记录有值
    status: row.status,
    abortReason: row.abortReason,
  };
}

function buildHistoryWhereConditions(
  options?: Pick<ListHistoryInput, 'id' | 'search' | 'mode' | 'source' | 'personaId'>,
): SQL[] {
  const conditions: SQL[] = [];

  if (options?.id?.trim()) {
    conditions.push(eq(translationHistory.id, options.id.trim()));
  }
  if (options?.mode) {
    conditions.push(eq(translationHistory.mode, options.mode));
  }
  if (options?.source) {
    conditions.push(eq(translationHistory.source, options.source));
  }
  if (options?.personaId?.trim()) {
    conditions.push(eq(translationHistory.personaId, options.personaId.trim()));
  }
  if (options?.search?.trim()) {
    const pattern = `%${escapeLike(options.search.trim().toLowerCase())}%`;
    conditions.push(
      or(
        sql`lower(${translationHistory.text}) LIKE ${pattern} ESCAPE '\\'`,
        sql`lower(coalesce(${translationHistory.context}, '')) LIKE ${pattern} ESCAPE '\\'`,
        sql`lower(coalesce(${translationHistory.personaName}, '')) LIKE ${pattern} ESCAPE '\\'`,
        sql`lower(coalesce(json_extract(${translationHistory.resultJson}, '$.data.text'), '')) LIKE ${pattern} ESCAPE '\\'`,
        sql`lower(coalesce(json_extract(${translationHistory.resultJson}, '$.data.word'), '')) LIKE ${pattern} ESCAPE '\\'`,
        sql`lower(coalesce(json_extract(${translationHistory.resultJson}, '$.data.context_sense'), '')) LIKE ${pattern} ESCAPE '\\'`,
        sql`EXISTS (
          SELECT 1
          FROM json_each(coalesce(json_extract(${translationHistory.resultJson}, '$.data.senses'), '[]'))
          WHERE lower(coalesce(json_extract(json_each.value, '$.def'), '')) LIKE ${pattern} ESCAPE '\\'
             OR lower(coalesce(json_extract(json_each.value, '$.example'), '')) LIKE ${pattern} ESCAPE '\\'
        )`,
      )!,
    );
  }

  return conditions;
}

export class TranslationHistoryRepository {
  constructor(private readonly database: NodeSQLiteDatabase = defaultDb) {}

  addRecord(item: TranslationHistoryItem, maxItems = HISTORY_MAX_ITEMS): TranslationHistoryItem {
    if (!item.text || item.text.trim().length === 0) {
      throw new Error('Translation history text must not be empty');
    }

    const status = item.status ?? 'completed';
    const abortReason = status === 'aborted' ? (item.abortReason ?? null) : null;
    if (status === 'aborted' && !abortReason) {
      throw new Error('Aborted translation history record requires an abort reason');
    }

    const limit = Math.max(1, maxItems);
    const id = item.id.trim() || crypto.randomUUID();
    const createdAt = item.createdAt ?? new Date(item.timestamp).toISOString();
    const context = item.context ?? null;
    const personaId = item.personaId ?? null;
    const personaName = item.personaName ?? null;

    return this.database.transaction(
      (tx) => {
        // 同 ID 重写时先删后插，刷新 rowid 顺位并原子更新时间戳
        tx.delete(translationHistory).where(eq(translationHistory.id, id)).run();

        const rows = tx
          .insert(translationHistory)
          .values({
            id,
            source: item.source,
            mode: item.mode,
            text: item.text,
            context,
            personaId,
            personaName,
            resultJson: item.result,
            status,
            abortReason,
            createdAt,
          })
          .returning()
          .all();

        const countRows = tx
          .select({ count: sql<number>`count(*)` })
          .from(translationHistory)
          .all();
        const total = Number(countRows[0]?.count ?? 0);

        if (total > limit) {
          const excess = total - limit;
          tx.delete(translationHistory)
            .where(
              sql`rowid IN (SELECT rowid FROM translation_history ORDER BY created_at ASC, rowid ASC LIMIT ${excess})`,
            )
            .run();
        }

        return mapHistoryRow(rows[0]);
      },
      { behavior: 'immediate' },
    );
  }

  getRecords(options?: ListHistoryInput): TranslationHistoryItem[] {
    const limit = Math.max(1, Math.min(HISTORY_MAX_ITEMS, options?.limit ?? HISTORY_MAX_ITEMS));
    const offset = Math.max(0, options?.offset ?? 0);
    const conditions = buildHistoryWhereConditions(options);

    const query = this.database.select().from(translationHistory);
    const filtered = conditions.length > 0 ? query.where(and(...conditions)) : query;

    const rows = filtered
      .orderBy(desc(translationHistory.createdAt), sql`rowid DESC`)
      .limit(limit)
      .offset(offset)
      .all();

    return rows.map(mapHistoryRow);
  }

  /** 按单条 id 精确取（#99 主窗口交接幂等回填的读取入口） */
  getRecordById(id: string): TranslationHistoryItem | null {
    const trimmedId = id.trim();
    if (!trimmedId) {
      return null;
    }
    return this.getRecords({ id: trimmedId, limit: 1 })[0] ?? null;
  }

  countRecords(
    options?: Pick<ListHistoryInput, 'id' | 'search' | 'mode' | 'source' | 'personaId'>,
  ): number {
    const conditions = buildHistoryWhereConditions(options);
    const query = this.database.select({ count: sql<number>`count(*)` }).from(translationHistory);
    const filtered = conditions.length > 0 ? query.where(and(...conditions)) : query;
    const rows = filtered.all();
    return Number(rows[0]?.count ?? 0);
  }

  deleteRecord(id: string): boolean {
    const trimmedId = id.trim();
    if (!trimmedId) {
      return false;
    }
    const res = this.database
      .delete(translationHistory)
      .where(eq(translationHistory.id, trimmedId))
      .run();
    return ((res as { changes?: number }).changes ?? 0) > 0;
  }

  clearRecords(): number {
    const res = this.database.delete(translationHistory).run();
    return (res as { changes?: number }).changes ?? 0;
  }
}

export type PageTranslationHistoryStatus =
  'running' | 'ok' | 'partial' | 'aborted' | 'limit-reached';

export interface TranslationCacheRecord {
  id: string;
  cacheKey: string;
  model: string;
  contextVersion: string;
  sourceText: string;
  resultText: string;
  createdAt: string;
  lastUsedAt: string;
  hitCount: number;
}

export interface UpsertTranslationCacheInput {
  sourceText: string;
  model: string;
  contextVersion: string;
  resultText: string;
  now?: Date;
}

export interface PageTranslationHistoryRecord {
  recordId: string;
  url: string;
  title: string;
  chars: number;
  segments: number;
  estimatedTokens: number;
  cacheHits: number;
  status: PageTranslationHistoryStatus;
  triggerCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertPageTranslationHistoryInput {
  recordId: string;
  url: string;
  title: string;
  chars: number;
  segments: number;
  estimatedTokens: number;
  cacheHits: number;
  status: PageTranslationHistoryStatus;
  /** 新记录首次写入时的触发次数；缺省 1。窗口合并路径恒按现有值 +1。 */
  triggerCount?: number;
  now?: Date;
}

export interface PageTranslationHistoryListOptions {
  limit?: number;
  offset?: number;
}

export function buildTranslationCacheKey(sourceText: string, model: string): string {
  return crypto.createHash('sha256').update(`${sourceText}\u0000${model}`).digest('hex');
}

function mapTranslationCacheRow(row: typeof translationCache.$inferSelect): TranslationCacheRecord {
  return {
    id: row.id,
    cacheKey: row.cacheKey,
    model: row.model,
    contextVersion: row.contextVersion,
    sourceText: row.sourceText,
    resultText: row.resultText,
    createdAt: row.createdAt,
    lastUsedAt: row.lastUsedAt,
    hitCount: row.hitCount,
  };
}

function mapPageTranslationHistoryRow(
  row: typeof pageTranslationHistory.$inferSelect,
): PageTranslationHistoryRecord {
  return {
    recordId: row.recordId,
    url: row.url,
    title: row.title,
    chars: row.chars,
    segments: row.segments,
    estimatedTokens: row.estimatedTokens,
    cacheHits: row.cacheHits,
    status: row.status as PageTranslationHistoryStatus,
    triggerCount: row.triggerCount,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * 网页翻译译文缓存仓储（B-03 §4.6b）。
 * key 仅「原文 + 模型」两维；context_version 世代校验由调用方传入当前值强制比对。
 */
export class TranslationCacheRepository {
  constructor(
    private readonly database: NodeSQLiteDatabase = defaultDb,
    private readonly now: () => Date = () => new Date(),
  ) {}

  lookup(
    sourceText: string,
    model: string,
    contextVersion: string,
    now: Date = this.now(),
  ): TranslationCacheRecord | null {
    const cacheKey = buildTranslationCacheKey(sourceText, model);
    const rows = this.database
      .select()
      .from(translationCache)
      .where(eq(translationCache.cacheKey, cacheKey))
      .limit(1)
      .all();
    const row = rows[0];
    if (!row) return null;
    // 世代失配视为未命中，不刷新最近使用时间与命中计数
    if (row.contextVersion !== contextVersion) return null;

    const lastUsedAt = now.toISOString();
    const updated = this.database
      .update(translationCache)
      .set({
        lastUsedAt,
        hitCount: sql`${translationCache.hitCount} + 1`,
      })
      .where(eq(translationCache.id, row.id))
      .returning()
      .all();

    return updated[0]
      ? mapTranslationCacheRow(updated[0])
      : mapTranslationCacheRow({ ...row, lastUsedAt, hitCount: row.hitCount + 1 });
  }

  upsert(input: UpsertTranslationCacheInput): TranslationCacheRecord {
    if (
      typeof input.sourceText !== 'string' ||
      input.sourceText.length < 1 ||
      input.sourceText.length > 1500
    ) {
      throw new Error('Translation cache source_text length must be between 1 and 1500');
    }
    if (typeof input.resultText !== 'string' || input.resultText.trim().length === 0) {
      throw new Error('Translation cache result_text must not be empty');
    }
    if (typeof input.contextVersion !== 'string' || input.contextVersion.trim().length === 0) {
      throw new Error('Translation cache context_version must not be empty');
    }
    if (typeof input.model !== 'string') {
      throw new Error('Translation cache model must be a string');
    }

    const now = input.now ?? this.now();
    const nowIso = now.toISOString();
    const cacheKey = buildTranslationCacheKey(input.sourceText, input.model);

    const rows = this.database
      .insert(translationCache)
      .values({
        id: crypto.randomUUID(),
        cacheKey,
        model: input.model,
        contextVersion: input.contextVersion,
        sourceText: input.sourceText,
        resultText: input.resultText,
        createdAt: nowIso,
        lastUsedAt: nowIso,
        hitCount: 0,
      })
      .onConflictDoUpdate({
        target: translationCache.cacheKey,
        set: {
          model: sql`excluded.model`,
          contextVersion: sql`excluded.context_version`,
          sourceText: sql`excluded.source_text`,
          resultText: sql`excluded.result_text`,
          lastUsedAt: sql`excluded.last_used_at`,
        },
      })
      .returning()
      .all();

    return mapTranslationCacheRow(rows[0]);
  }

  getByCacheKey(cacheKey: string): TranslationCacheRecord | null {
    const rows = this.database
      .select()
      .from(translationCache)
      .where(eq(translationCache.cacheKey, cacheKey))
      .limit(1)
      .all();
    return rows[0] ? mapTranslationCacheRow(rows[0]) : null;
  }

  count(): number {
    const rows = this.database
      .select({ count: sql<number>`count(*)` })
      .from(translationCache)
      .all();
    return Number(rows[0]?.count ?? 0);
  }

  /** 启动一次性清理：TTL 过期项 + 超容量 FIFO 淘汰（B-03 §4.6b）。 */
  cleanup(options: { now?: Date; ttlMs?: number; maxItems?: number } = {}): {
    expired: number;
    evicted: number;
  } {
    const now = options.now ?? this.now();
    const ttlMs = options.ttlMs ?? TRANSLATION_CACHE_TTL_MS;
    const maxItems = Math.max(1, options.maxItems ?? TRANSLATION_CACHE_MAX_ENTRIES);
    const cutoffIso = new Date(now.getTime() - ttlMs).toISOString();

    return this.database.transaction(
      (tx) => {
        const expiredRes = tx
          .delete(translationCache)
          .where(lt(translationCache.lastUsedAt, cutoffIso))
          .run();
        const expired = (expiredRes as { changes?: number }).changes ?? 0;

        const countRows = tx.select({ count: sql<number>`count(*)` }).from(translationCache).all();
        const total = Number(countRows[0]?.count ?? 0);
        let evicted = 0;
        if (total > maxItems) {
          const excess = total - maxItems;
          const evictRes = tx
            .delete(translationCache)
            .where(
              sql`rowid IN (SELECT rowid FROM translation_cache ORDER BY last_used_at ASC, rowid ASC LIMIT ${excess})`,
            )
            .run();
          evicted = (evictRes as { changes?: number }).changes ?? 0;
        }

        return { expired, evicted };
      },
      { behavior: 'immediate' },
    );
  }

  getLatestTermUpdatedAt(): string | null {
    const rows = this.database
      .select({ maxUpdatedAt: sql<string | null>`max(${term.updatedAt})` })
      .from(term)
      .all();
    return rows[0]?.maxUpdatedAt ?? null;
  }

  getLatestPersonaUpdatedAt(): string | null {
    const rows = this.database
      .select({ maxUpdatedAt: sql<string | null>`max(${personas.updatedAt})` })
      .from(personas)
      .all();
    return rows[0]?.maxUpdatedAt ?? null;
  }
}

interface AliasContribution {
  targetRecordId: string;
  chars: number;
  segments: number;
  estimatedTokens: number;
  cacheHits: number;
}

/**
 * 网页翻译记录仓储（B-03 §4.6c / B-13 §7.6）。
 *
 * - record_id 存在：两步 upsert 覆盖终态字段（不重复累加 trigger_count）
 * - record_id 不存在但同 url 在 30 分钟窗口内已有记录：合并累加并登记内存别名，
 *   该轮收尾提交按别名提交的累计值对目标行做增量替换，避免重复累加
 * - 500 条 FIFO 淘汰（同事务按 updated_at ASC, rowid ASC）
 */
export class PageTranslationHistoryRepository {
  private readonly aliases = new Map<string, AliasContribution>();

  constructor(
    private readonly database: NodeSQLiteDatabase = defaultDb,
    private readonly now: () => Date = () => new Date(),
  ) {}

  upsertRecord(
    input: UpsertPageTranslationHistoryInput,
    options: { maxItems?: number; mergeWindowMs?: number } = {},
  ): PageTranslationHistoryRecord {
    if (!input.recordId || input.recordId.trim().length === 0) {
      throw new Error('Page translation history recordId must not be empty');
    }
    if (input.url.length < 1 || input.url.length > 2048) {
      throw new Error('Page translation history url length must be between 1 and 2048');
    }
    const title = input.title.slice(0, 200);
    const stats = {
      chars: input.chars,
      segments: input.segments,
      estimatedTokens: input.estimatedTokens,
      cacheHits: input.cacheHits,
    };
    for (const [name, value] of Object.entries(stats)) {
      if (!Number.isInteger(value) || value < 0) {
        throw new Error(`Page translation history ${name} must be a non-negative integer`);
      }
    }
    const triggerCountInput = input.triggerCount ?? 1;
    if (!Number.isInteger(triggerCountInput) || triggerCountInput < 1) {
      throw new Error('Page translation history triggerCount must be a positive integer');
    }

    const now = input.now ?? this.now();
    const nowIso = now.toISOString();
    const maxItems = Math.max(1, options.maxItems ?? PAGE_TRANSLATION_HISTORY_MAX_ITEMS);
    const mergeWindowMs = options.mergeWindowMs ?? PAGE_TRANSLATION_HISTORY_MERGE_WINDOW_MS;
    const cutoffIso = new Date(now.getTime() - mergeWindowMs).toISOString();
    const aliases = this.aliases;

    const result = this.database.transaction(
      (tx) => {
        const pruneFifo = (): void => {
          const countRows = tx
            .select({ count: sql<number>`count(*)` })
            .from(pageTranslationHistory)
            .all();
          const total = Number(countRows[0]?.count ?? 0);
          if (total > maxItems) {
            const excess = total - maxItems;
            tx.delete(pageTranslationHistory)
              .where(
                sql`rowid IN (SELECT rowid FROM page_translation_history ORDER BY updated_at ASC, rowid ASC LIMIT ${excess})`,
              )
              .run();
          }
        };

        const alias = aliases.get(input.recordId);
        if (alias) {
          const targetRows = tx
            .select()
            .from(pageTranslationHistory)
            .where(eq(pageTranslationHistory.recordId, alias.targetRecordId))
            .limit(1)
            .all();
          const target = targetRows[0];
          if (target) {
            const updatedRows = tx
              .update(pageTranslationHistory)
              .set({
                title,
                chars: Math.max(0, target.chars + (stats.chars - alias.chars)),
                segments: Math.max(0, target.segments + (stats.segments - alias.segments)),
                estimatedTokens: Math.max(
                  0,
                  target.estimatedTokens + (stats.estimatedTokens - alias.estimatedTokens),
                ),
                cacheHits: Math.max(0, target.cacheHits + (stats.cacheHits - alias.cacheHits)),
                status: input.status,
                updatedAt: nowIso,
              })
              .where(eq(pageTranslationHistory.recordId, target.recordId))
              .returning()
              .all();
            pruneFifo();
            return {
              record: mapPageTranslationHistoryRow(updatedRows[0]),
              aliasUpdate: {
                recordId: input.recordId,
                alias: { targetRecordId: target.recordId, ...stats },
              },
            };
          }
        }

        const existingRows = tx
          .select()
          .from(pageTranslationHistory)
          .where(eq(pageTranslationHistory.recordId, input.recordId))
          .limit(1)
          .all();
        const existing = existingRows[0];
        if (existing) {
          const updatedRows = tx
            .update(pageTranslationHistory)
            .set({
              title,
              chars: stats.chars,
              segments: stats.segments,
              estimatedTokens: stats.estimatedTokens,
              cacheHits: stats.cacheHits,
              status: input.status,
              updatedAt: nowIso,
            })
            .where(eq(pageTranslationHistory.recordId, input.recordId))
            .returning()
            .all();
          pruneFifo();
          return {
            record: mapPageTranslationHistoryRow(updatedRows[0]),
            aliasUpdate: null,
          };
        }

        const windowRows = tx
          .select()
          .from(pageTranslationHistory)
          .where(
            and(
              eq(pageTranslationHistory.url, input.url),
              gte(pageTranslationHistory.updatedAt, cutoffIso),
            ),
          )
          .orderBy(desc(pageTranslationHistory.updatedAt), sql`rowid DESC`)
          .limit(1)
          .all();
        const windowTarget = windowRows[0];
        if (windowTarget) {
          const updatedRows = tx
            .update(pageTranslationHistory)
            .set({
              title,
              chars: windowTarget.chars + stats.chars,
              segments: windowTarget.segments + stats.segments,
              estimatedTokens: windowTarget.estimatedTokens + stats.estimatedTokens,
              cacheHits: windowTarget.cacheHits + stats.cacheHits,
              triggerCount: windowTarget.triggerCount + 1,
              status: input.status,
              updatedAt: nowIso,
            })
            .where(eq(pageTranslationHistory.recordId, windowTarget.recordId))
            .returning()
            .all();
          pruneFifo();
          return {
            record: mapPageTranslationHistoryRow(updatedRows[0]),
            aliasUpdate: {
              recordId: input.recordId,
              alias: { targetRecordId: windowTarget.recordId, ...stats },
            },
          };
        }

        const insertedRows = tx
          .insert(pageTranslationHistory)
          .values({
            recordId: input.recordId,
            url: input.url,
            title,
            chars: stats.chars,
            segments: stats.segments,
            estimatedTokens: stats.estimatedTokens,
            cacheHits: stats.cacheHits,
            status: input.status,
            triggerCount: triggerCountInput,
            createdAt: nowIso,
            updatedAt: nowIso,
          })
          .returning()
          .all();
        pruneFifo();
        return {
          record: mapPageTranslationHistoryRow(insertedRows[0]),
          aliasUpdate: null,
        };
      },
      { behavior: 'immediate' },
    );

    if (result.aliasUpdate) {
      this.aliases.set(result.aliasUpdate.recordId, result.aliasUpdate.alias);
    } else {
      this.aliases.delete(input.recordId);
    }
    return result.record;
  }

  getRecord(recordId: string): PageTranslationHistoryRecord | null {
    const rows = this.database
      .select()
      .from(pageTranslationHistory)
      .where(eq(pageTranslationHistory.recordId, recordId))
      .limit(1)
      .all();
    return rows[0] ? mapPageTranslationHistoryRow(rows[0]) : null;
  }

  listRecords(options: PageTranslationHistoryListOptions = {}): PageTranslationHistoryRecord[] {
    const limit = Math.max(
      1,
      Math.min(
        PAGE_TRANSLATION_HISTORY_MAX_ITEMS,
        options.limit ?? PAGE_TRANSLATION_HISTORY_MAX_ITEMS,
      ),
    );
    const offset = Math.max(0, options.offset ?? 0);
    const rows = this.database
      .select()
      .from(pageTranslationHistory)
      .orderBy(desc(pageTranslationHistory.updatedAt), sql`rowid DESC`)
      .limit(limit)
      .offset(offset)
      .all();
    return rows.map(mapPageTranslationHistoryRow);
  }

  countRecords(): number {
    const rows = this.database
      .select({ count: sql<number>`count(*)` })
      .from(pageTranslationHistory)
      .all();
    return Number(rows[0]?.count ?? 0);
  }
}
