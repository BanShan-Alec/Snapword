import {
  PAGE_TRANSLATION_HISTORY_MAX_ITEMS,
  PAGE_TRANSLATION_HISTORY_MERGE_WINDOW_MS,
  TRANSLATION_CACHE_MAX_ENTRIES,
  TRANSLATION_CACHE_TTL_MS,
} from '@app/shared/constants/extension-persistence';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDatabase, getDefaultMigrationsFolder, initDatabase } from '../../src/db/client';
import {
  buildTranslationCacheKey,
  PageTranslationHistoryRepository,
  PersonaRepository,
  TermRepository,
  TranslationCacheRepository,
} from '../../src/db/repository';
import { BackupService } from '../../src/services/backup.service';
import { PageTranslationHistoryService } from '../../src/services/page-translation-history.service';
import { TranslationCacheService } from '../../src/services/translation-cache.service';

const T0 = new Date('2026-12-15T00:00:00.000Z');

function at(minutes: number): Date {
  return new Date(T0.getTime() + minutes * 60_000);
}

// @sentry/electron 在 Vitest node 环境下不可用（其 ESM 入口从 electron 取具名导出）：按外部协作方 mock。
vi.mock('@sentry/electron/main', () => ({
  captureException: vi.fn(),
  captureMessage: vi.fn(),
  init: vi.fn(),
}));

describe('B-03 v2.5 翻译缓存与网页翻译记录迁移（真实 node:sqlite）', () => {
  let client: ReturnType<typeof initDatabase>['client'];
  let db: ReturnType<typeof initDatabase>['db'];

  beforeEach(() => {
    const initialized = initDatabase({
      dbPath: ':memory:',
      migrationsFolder: getDefaultMigrationsFolder(),
    });
    client = initialized.client;
    db = initialized.db;
  });

  afterEach(() => {
    closeDatabase();
  });

  it('创建两张新表、索引与 TEXT PRIMARY KEY NOT NULL，且不破坏既有表', () => {
    const tables = client
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != '__drizzle_migrations' ORDER BY name",
      )
      .all() as Array<{ name: string }>;
    expect(tables.map((t) => t.name)).toEqual([
      'page_translation_history',
      'personas',
      'setting',
      'term',
      'translation_cache',
      'translation_history',
      'vocabulary',
    ]);

    const cacheIndexes = client
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'translation_cache' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all() as Array<{ name: string }>;
    expect(cacheIndexes.map((i) => i.name)).toEqual([
      'ix_translation_cache_last_used_at',
      'ux_translation_cache_key',
    ]);

    const pageIndexes = client
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'page_translation_history' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all() as Array<{ name: string }>;
    expect(pageIndexes.map((i) => i.name)).toEqual([
      'ix_page_translation_history_updated_at',
      'ix_page_translation_history_url_updated_at',
    ]);

    const cacheCols = client.prepare("PRAGMA table_info('translation_cache')").all() as Array<{
      name: string;
      notnull: number;
      pk: number;
    }>;
    const cacheId = cacheCols.find((c) => c.name === 'id');
    expect(cacheId?.pk).toBe(1);
    expect(cacheId?.notnull).toBe(1);

    const pageCols = client
      .prepare("PRAGMA table_info('page_translation_history')")
      .all() as Array<{ name: string; notnull: number; pk: number }>;
    const recordId = pageCols.find((c) => c.name === 'record_id');
    expect(recordId?.pk).toBe(1);
    expect(recordId?.notnull).toBe(1);
  });

  it('CHECK 约束拦截非法缓存与网页翻译记录', () => {
    const now = at(0).toISOString();
    expect(() =>
      client
        .prepare(
          "INSERT INTO translation_cache (id, cache_key, model, context_version, source_text, result_text, created_at, last_used_at) VALUES ('c1', 'bad-key', 'm', 'v', 'hello', '你好', ?, ?)",
        )
        .run(now, now),
    ).toThrow();
    expect(() =>
      client
        .prepare(
          'INSERT INTO translation_cache (id, cache_key, model, context_version, source_text, result_text, created_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run('c2', buildTranslationCacheKey('hello', 'm'), 'm', 'v', 'hello', '   ', now, now),
    ).toThrow();
    expect(() =>
      client
        .prepare(
          'INSERT INTO translation_cache (id, cache_key, model, context_version, source_text, result_text, created_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run(
          'c3',
          buildTranslationCacheKey('x'.repeat(1501), 'm'),
          'm',
          'v',
          'x'.repeat(1501),
          '译文',
          now,
          now,
        ),
    ).toThrow();
    expect(() =>
      client
        .prepare(
          "INSERT INTO page_translation_history (record_id, url, title, chars, segments, estimated_tokens, cache_hits, status, trigger_count, created_at, updated_at) VALUES ('r1', 'https://x', 't', 1, 1, 1, 0, 'unknown', 1, ?, ?)",
        )
        .run(now, now),
    ).toThrow();
    expect(() =>
      client
        .prepare(
          "INSERT INTO page_translation_history (record_id, url, title, chars, segments, estimated_tokens, cache_hits, status, trigger_count, created_at, updated_at) VALUES ('r2', 'https://x', 't', 1, 1, 1, 0, 'ok', 0, ?, ?)",
        )
        .run(now, now),
    ).toThrow();
    expect(() =>
      client
        .prepare(
          "INSERT INTO page_translation_history (record_id, url, title, chars, segments, estimated_tokens, cache_hits, status, trigger_count, created_at, updated_at) VALUES ('r3', 'https://x', 't', -1, 1, 1, 0, 'ok', 1, ?, ?)",
        )
        .run(now, now),
    ).toThrow();
  });

  it('常量与契约一致（TTL 7 天 / 缓存 5000 / 记录 500 / 合并窗口 30 分钟）', () => {
    expect(TRANSLATION_CACHE_TTL_MS).toBe(7 * 24 * 60 * 60 * 1000);
    expect(TRANSLATION_CACHE_MAX_ENTRIES).toBe(5000);
    expect(PAGE_TRANSLATION_HISTORY_MAX_ITEMS).toBe(500);
    expect(PAGE_TRANSLATION_HISTORY_MERGE_WINDOW_MS).toBe(30 * 60 * 1000);
  });

  it('译文缓存命中更新命中计数与最近使用时间，世代失配视为未命中并允许覆写', () => {
    const repo = new TranslationCacheRepository(db, () => at(0));
    const cache = new TranslationCacheService({ repository: repo, now: () => at(0) });

    expect(cache.lookup('Hello world.', 'model-a')).toBeNull();
    cache.store({ sourceText: 'Hello world.', model: 'model-a', resultText: '你好，世界。' });

    const hit = repo.lookup('Hello world.', 'model-a', cache.resolveContextVersion(), at(5));
    expect(hit?.resultText).toBe('你好，世界。');
    expect(hit?.hitCount).toBe(1);
    expect(hit?.lastUsedAt).toBe(at(5).toISOString());
    expect(cache.lookup('Hello world.', 'model-a', at(6))).toBe('你好，世界。');

    const before = repo.getByCacheKey(buildTranslationCacheKey('Hello world.', 'model-a'));
    expect(before?.hitCount).toBe(2);

    // 术语表变更 → context_version 改变 → 旧缓存视为未命中
    const versionBefore = cache.resolveContextVersion();
    new TermRepository(db).upsertTerm({
      term: 'Snapword',
      matchType: 'exact',
      action: 'keep',
      originDevice: 'device-a',
    });
    const nextVersion = cache.resolveContextVersion();
    expect(nextVersion).not.toBe(versionBefore);
    expect(cache.lookup('Hello world.', 'model-a', at(7))).toBeNull();
    expect(repo.getByCacheKey(buildTranslationCacheKey('Hello world.', 'model-a'))?.hitCount).toBe(
      2,
    );

    // 失配后按新世代覆写
    cache.store({
      sourceText: 'Hello world.',
      model: 'model-a',
      contextVersion: nextVersion,
      resultText: '你好，世界！（新术语）',
      now: at(8),
    });
    expect(cache.lookup('Hello world.', 'model-a', at(9))).toBe('你好，世界！（新术语）');
    expect(repo.count()).toBe(1);
  });

  it('翻译角色更新同样令 context_version 失效，且提示词契约版本参与哈希', async () => {
    const repo = new TranslationCacheRepository(db);
    const cache = new TranslationCacheService({ repository: repo });
    const v1 = cache.resolveContextVersion();
    const personaRepo = new PersonaRepository(db);
    personaRepo.ensureSystemDefault('device-a');
    const v2 = cache.resolveContextVersion();
    expect(v2).not.toBe(v1);
    await new Promise((resolve) => setTimeout(resolve, 5));
    personaRepo.savePersona({
      name: '新角色',
      prompt: '更简洁的翻译风格',
      originDevice: 'device-a',
    });
    const v3 = cache.resolveContextVersion();
    expect(v3).not.toBe(v2);

    const otherPrompt = new TranslationCacheService({
      repository: repo,
      promptContractVersion: 'sentence-v2',
    });
    expect(otherPrompt.resolveContextVersion()).not.toBe(v3);
  });

  it('启动清理按 TTL 过期并执行超容量 FIFO 淘汰（按 last_used_at ASC', () => {
    const repo = new TranslationCacheRepository(db);
    const service = new TranslationCacheService({
      repository: repo,
      ttlMs: TRANSLATION_CACHE_TTL_MS,
      maxItems: 2,
    });

    // 过期项：last_used_at 距 now 超过 7 天
    repo.upsert({
      sourceText: 'old',
      model: 'm',
      contextVersion: 'v',
      resultText: '旧译文',
      now: at(-8 * 24 * 60),
    });
    // 未过期项 3 条，last_used_at 递增
    repo.upsert({
      sourceText: 'keep-1',
      model: 'm',
      contextVersion: 'v',
      resultText: '保留1',
      now: at(-3),
    });
    repo.upsert({
      sourceText: 'keep-2',
      model: 'm',
      contextVersion: 'v',
      resultText: '保留2',
      now: at(-2),
    });
    repo.upsert({
      sourceText: 'keep-3',
      model: 'm',
      contextVersion: 'v',
      resultText: '保留3',
      now: at(-1),
    });
    // 额外注满后按容量 2 淘汰最旧
    const result = service.cleanupOnStartup(at(0));
    expect(result.expired).toBe(1);
    expect(result.evicted).toBe(1);
    expect(repo.count()).toBe(2);
    expect(repo.getByCacheKey(buildTranslationCacheKey('keep-1', 'm'))).toBeNull();
    expect(repo.getByCacheKey(buildTranslationCacheKey('keep-2', 'm'))).not.toBeNull();
    expect(repo.getByCacheKey(buildTranslationCacheKey('keep-3', 'm'))).not.toBeNull();
  });

  it('译文缓存写入前校验原文长度、译文非空与上下文世代非空', () => {
    const repo = new TranslationCacheRepository(db);
    expect(() =>
      repo.upsert({ sourceText: '', model: 'm', contextVersion: 'v', resultText: 'x' }),
    ).toThrow();
    expect(() =>
      repo.upsert({
        sourceText: 'a'.repeat(1501),
        model: 'm',
        contextVersion: 'v',
        resultText: 'x',
      }),
    ).toThrow();
    expect(() =>
      repo.upsert({ sourceText: 'a', model: 'm', contextVersion: 'v', resultText: '  ' }),
    ).toThrow();
    expect(() =>
      repo.upsert({ sourceText: 'a', model: 'm', contextVersion: ' ', resultText: 'x' }),
    ).toThrow();
  });
});

describe('B-03 §4.6c 网页翻译记录两步 upsert、窗口合并与 FIFO（真实 node:sqlite）', () => {
  let db: ReturnType<typeof initDatabase>['db'];

  beforeEach(() => {
    db = initDatabase({
      dbPath: ':memory:',
      migrationsFolder: getDefaultMigrationsFolder(),
    }).db;
  });

  afterEach(() => {
    closeDatabase();
  });

  it('同 recordId 两步 upsert：running → 终态覆盖字段且不重复累加触发次数', () => {
    const repo = new PageTranslationHistoryRepository(db);
    const service = new PageTranslationHistoryService({ repository: repo, now: () => at(0) });

    const running = service.upsertRecord({
      recordId: 'rec-1',
      url: 'https://example.com/a',
      title: 'Example',
      chars: 1200,
      segments: 2,
      estimatedTokens: 300,
      cacheHits: 0,
      status: 'running',
      triggerCount: 1,
    });
    expect(running.status).toBe('running');
    expect(running.triggerCount).toBe(1);

    const done = service.upsertRecord({
      recordId: 'rec-1',
      url: 'https://example.com/a',
      title: 'Example Updated',
      chars: 1800,
      segments: 3,
      estimatedTokens: 450,
      cacheHits: 1,
      status: 'ok',
      triggerCount: 1,
      now: at(1),
    });
    expect(done.recordId).toBe('rec-1');
    expect(done.title).toBe('Example Updated');
    expect(done.chars).toBe(1800);
    expect(done.segments).toBe(3);
    expect(done.estimatedTokens).toBe(450);
    expect(done.cacheHits).toBe(1);
    expect(done.status).toBe('ok');
    expect(done.triggerCount).toBe(1);
    expect(done.createdAt).toBe(at(0).toISOString());
    expect(done.updatedAt).toBe(at(1).toISOString());
    expect(service.listRecords().total).toBe(1);
  });

  it('不同 recordId 同 URL 在 30 分钟窗口内合并累加，该轮收尾提交不重复累加', () => {
    const repo = new PageTranslationHistoryRepository(db);
    const service = new PageTranslationHistoryService({ repository: repo, now: () => at(0) });

    service.upsertRecord({
      recordId: 'rec-a',
      url: 'https://example.com/article',
      title: 'Article',
      chars: 1000,
      segments: 2,
      estimatedTokens: 250,
      cacheHits: 0,
      status: 'ok',
      triggerCount: 1,
      now: at(0),
    });

    const merged = service.upsertRecord({
      recordId: 'rec-b',
      url: 'https://example.com/article',
      title: 'Article',
      chars: 400,
      segments: 1,
      estimatedTokens: 100,
      cacheHits: 0,
      status: 'running',
      triggerCount: 1,
      now: at(10),
    });
    expect(merged.recordId).toBe('rec-a');
    expect(merged.chars).toBe(1400);
    expect(merged.segments).toBe(3);
    expect(merged.estimatedTokens).toBe(350);
    expect(merged.triggerCount).toBe(2);
    expect(merged.status).toBe('running');
    expect(service.listRecords().total).toBe(1);

    const finalized = service.upsertRecord({
      recordId: 'rec-b',
      url: 'https://example.com/article',
      title: 'Article Final',
      chars: 600,
      segments: 2,
      estimatedTokens: 150,
      cacheHits: 1,
      status: 'ok',
      triggerCount: 1,
      now: at(12),
    });
    expect(finalized.recordId).toBe('rec-a');
    expect(finalized.chars).toBe(1600);
    expect(finalized.segments).toBe(4);
    expect(finalized.estimatedTokens).toBe(400);
    expect(finalized.cacheHits).toBe(1);
    expect(finalized.triggerCount).toBe(2);
    expect(finalized.status).toBe('ok');
    expect(finalized.title).toBe('Article Final');
    expect(service.listRecords().total).toBe(1);
  });

  it('超过 30 分钟窗口的同 URL 不合并，插入新记录；长标题截断 200 字符', () => {
    const repo = new PageTranslationHistoryRepository(db);
    const service = new PageTranslationHistoryService({ repository: repo, now: () => at(0) });

    service.upsertRecord({
      recordId: 'rec-old',
      url: 'https://example.com/article',
      title: 't'.repeat(250),
      chars: 100,
      segments: 1,
      estimatedTokens: 25,
      cacheHits: 0,
      status: 'ok',
      triggerCount: 1,
      now: at(0),
    });

    const fresh = service.upsertRecord({
      recordId: 'rec-new',
      url: 'https://example.com/article',
      title: 'New',
      chars: 200,
      segments: 1,
      estimatedTokens: 50,
      cacheHits: 0,
      status: 'ok',
      triggerCount: 1,
      now: at(31),
    });
    expect(fresh.recordId).toBe('rec-new');
    expect(fresh.triggerCount).toBe(1);
    expect(fresh.title).toBe('New');
    expect(service.listRecords().total).toBe(2);
    expect(service.getRecord('rec-old')?.title).toHaveLength(200);
  });

  it('按最近更新时间倒序分页返回，且 FIFO 超容量淘汰最旧记录', () => {
    const repo = new PageTranslationHistoryRepository(db);
    const service = new PageTranslationHistoryService({
      repository: repo,
      now: () => at(0),
      maxItems: 3,
      mergeWindowMs: 0,
    });

    for (let i = 1; i <= 4; i += 1) {
      service.upsertRecord({
        recordId: `rec-${i}`,
        url: `https://example.com/${i}`,
        title: `Page ${i}`,
        chars: 100 * i,
        segments: 1,
        estimatedTokens: 25 * i,
        cacheHits: 0,
        status: i === 4 ? 'running' : 'ok',
        triggerCount: 1,
        now: at(i),
      });
    }

    const all = service.listRecords();
    expect(all.total).toBe(3);
    expect(all.items.map((item) => item.recordId)).toEqual(['rec-4', 'rec-3', 'rec-2']);
    // running 记录不做过期自动清理
    expect(all.items[0].status).toBe('running');

    const paged = service.listRecords({ limit: 1, offset: 1 });
    expect(paged.items.map((item) => item.recordId)).toEqual(['rec-3']);
    expect(paged.total).toBe(3);
  });

  it('备份快照显式排除两张新表，overwrite 导入也不改动它们', () => {
    const cacheRepo = new TranslationCacheRepository(db);
    cacheRepo.upsert({
      sourceText: 'Private webpage sentence.',
      model: 'm',
      contextVersion: 'v',
      resultText: '私密网页译文',
    });
    const pageRepo = new PageTranslationHistoryRepository(db);
    pageRepo.upsertRecord({
      recordId: 'rec-secret',
      url: 'https://secret.example/page',
      title: 'Secret',
      chars: 10,
      segments: 1,
      estimatedTokens: 3,
      cacheHits: 0,
      status: 'ok',
      triggerCount: 1,
    });

    const backup = new BackupService({
      database: db,
      getDeviceId: () => 'device-a',
      createPreImportBackups: () => ({}),
      afterImportSync: () => {},
    });
    const snapshot = backup.buildBackupSnapshot();
    const json = JSON.stringify(snapshot);
    expect(json).not.toContain('Private webpage sentence.');
    expect(json).not.toContain('https://secret.example/page');
    expect(json).not.toContain('translation_cache');
    expect(json).not.toContain('page_translation_history');
    expect(Object.keys(snapshot).sort()).toEqual([
      'deviceId',
      'exportedAt',
      'personas',
      'schemaVersion',
      'settings',
      'terms',
      'vocabulary',
    ]);

    backup.importBackupSnapshot(
      {
        schemaVersion: 1,
        exportedAt: at(0).toISOString(),
        deviceId: 'device-b',
        vocabulary: [],
        terms: [],
        personas: [],
        settings: [],
      },
      { mode: 'overwrite' },
    );
    expect(cacheRepo.count()).toBe(1);
    expect(pageRepo.countRecords()).toBe(1);
  });
});
