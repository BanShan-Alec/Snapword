import crypto from 'node:crypto';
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
import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, or, type SQL, sql } from 'drizzle-orm';
import type { NodeSQLiteDatabase } from 'drizzle-orm/node-sqlite';
import { db as defaultDb } from './client.ts';
import {
  type JsonValue,
  personas,
  type Sense,
  setting,
  term,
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
    const isNew = row.createdAt === now;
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
