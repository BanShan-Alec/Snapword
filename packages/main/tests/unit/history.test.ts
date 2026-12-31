import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import { HISTORY_MAX_ITEMS, type TranslationHistoryItem } from '@app/shared/schemas/history';
import type { TranslationResult } from '@app/shared/types/translate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDatabase, getDefaultMigrationsFolder, initDatabase } from '../../src/db/client';
import {
  PersonaRepository,
  SettingRepository,
  TermRepository,
  TranslationHistoryRepository,
  VocabularyRepository,
} from '../../src/db/repository';
import * as windowRegistry from '../../src/modules/window/window-registry';
import { BackupService } from '../../src/services/backup.service';
import { TranslationHistoryService } from '../../src/services/history.service';

function makeWordResult(
  word: string,
  senseDef = '测试释义',
  example = 'Example sentence.',
): TranslationResult {
  return {
    mode: 'word',
    data: {
      word,
      phonetic_us: 'test',
      phonetic_uk: null,
      context_sense: `${word}的语境义`,
      context_snippet: `Sample context for ${word}`,
      senses: [{ pos: 'n.', def: senseDef, example }],
      source: 'local_dict',
    },
  };
}

function makeSentenceResult(translatedText: string): TranslationResult {
  return {
    mode: 'sentence',
    data: {
      text: translatedText,
    },
  };
}

// @sentry/electron 在 Vitest node 环境下不可用（其 ESM 入口从 electron 取具名导出）：按外部协作方 mock。
vi.mock('@sentry/electron/main', () => ({
  captureException: vi.fn(),
  captureMessage: vi.fn(),
  init: vi.fn(),
}));

describe('TranslationHistory SQLite 500 条 FIFO 持久化与备份隔离', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snapword-history-test-'));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('真实 Drizzle 迁移创建 translation_history 表、索引与 #6165 NOT NULL 主键守卫，且不破坏既有表', () => {
    const { client } = initDatabase({
      dbPath: ':memory:',
      migrationsFolder: getDefaultMigrationsFolder(),
    });

    const tables = client
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('vocabulary', 'term', 'setting', 'personas', 'translation_history') ORDER BY name",
      )
      .all() as Array<{ name: string }>;
    expect(tables.map((t) => t.name)).toEqual([
      'personas',
      'setting',
      'term',
      'translation_history',
      'vocabulary',
    ]);

    const indexes = client
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'translation_history' ORDER BY name",
      )
      .all() as Array<{ name: string }>;
    expect(indexes.map((i) => i.name)).toContain('ix_translation_history_created_at');
    expect(indexes.map((i) => i.name)).toContain('ix_translation_history_mode_source');

    const cols = client.prepare("PRAGMA table_info('translation_history')").all() as Array<{
      name: string;
      notnull: number;
      pk: number;
    }>;
    const idCol = cols.find((c) => c.name === 'id');
    expect(idCol?.pk).toBe(1);
    expect(idCol?.notnull).toBe(1);

    // CHECK 约束拦截非法枚举与空文本
    expect(() =>
      client
        .prepare(
          "INSERT INTO translation_history (id, source, mode, text, result_json, created_at) VALUES ('bad-src', 'unknown', 'word', 'hello', '{}', '2026-12-07T00:00:00.000Z')",
        )
        .run(),
    ).toThrow();
    expect(() =>
      client
        .prepare(
          "INSERT INTO translation_history (id, source, mode, text, result_json, created_at) VALUES ('bad-txt', 'home', 'word', '   ', '{}', '2026-12-07T00:00:00.000Z')",
        )
        .run(),
    ).toThrow();
    expect(() =>
      client
        .prepare(
          "INSERT INTO translation_history (id, source, mode, text, result_json, created_at) VALUES ('bad-json', 'home', 'word', 'hello', '[]', '2026-12-07T00:00:00.000Z')",
        )
        .run(),
    ).toThrow();
  });

  it('保留模式、来源与翻译角色元数据，并在关闭重开数据库后完整留存（模拟重启恢复）', () => {
    const dbPath = path.join(tmpDir, 'vocab.db');
    const migrationsFolder = getDefaultMigrationsFolder();

    const first = initDatabase({ dbPath, migrationsFolder });
    const firstService = new TranslationHistoryService({
      repository: new TranslationHistoryRepository(first.db),
    });

    firstService.addRecord({
      id: 'hist-word-1',
      timestamp: Date.parse('2026-12-07T08:00:00.000Z'),
      source: 'card',
      mode: 'word',
      text: 'thread',
      context: 'The worker thread is blocked on I/O.',
      personaId: 'persona-tech',
      personaName: '系统架构师',
      result: makeWordResult('thread', '线程；线索'),
    });

    firstService.addRecord({
      id: 'hist-sent-2',
      timestamp: Date.parse('2026-12-07T08:05:00.000Z'),
      source: 'home',
      mode: 'sentence',
      text: 'Zero-copy IPC keeps latency low.',
      personaId: 'sys-default',
      personaName: '通用技术',
      result: makeSentenceResult('零拷贝 IPC 使延迟保持在低水平。'),
    });

    closeDatabase();

    // 重新打开同一数据库文件，验证所有字段与元数据完整保留
    const second = initDatabase({ dbPath, migrationsFolder });
    const secondService = new TranslationHistoryService({
      repository: new TranslationHistoryRepository(second.db),
    });

    const restored = secondService.getRecords();
    expect(restored).toHaveLength(2);
    expect(restored[0]).toMatchObject({
      id: 'hist-sent-2',
      source: 'home',
      mode: 'sentence',
      text: 'Zero-copy IPC keeps latency low.',
      personaId: 'sys-default',
      personaName: '通用技术',
      createdAt: '2026-12-07T08:05:00.000Z',
    });
    expect(restored[1]).toMatchObject({
      id: 'hist-word-1',
      source: 'card',
      mode: 'word',
      text: 'thread',
      context: 'The worker thread is blocked on I/O.',
      personaId: 'persona-tech',
      personaName: '系统架构师',
      createdAt: '2026-12-07T08:00:00.000Z',
    });
  });

  it('默认上限 500 条，单事务 FIFO 淘汰顺序确定且可重复验证（含同毫秒平局）', () => {
    expect(HISTORY_MAX_ITEMS).toBe(500);

    const { db } = initDatabase({
      dbPath: ':memory:',
      migrationsFolder: getDefaultMigrationsFolder(),
    });
    const repo = new TranslationHistoryRepository(db);
    const service = new TranslationHistoryService({ repository: repo });

    // 插入 505 条：前 250 条不同时间戳，后 255 条使用完全相同的毫秒时间戳以测试 (created_at ASC, rowid ASC)
    const sameTs = Date.parse('2026-12-07T09:00:00.000Z');
    for (let i = 1; i <= 505; i++) {
      const ts = i <= 250 ? sameTs - (251 - i) : sameTs;
      service.addRecord({
        id: `rec-${i}`,
        timestamp: ts,
        source: i % 2 === 0 ? 'card' : 'home',
        mode: i % 3 === 0 ? 'sentence' : 'word',
        text: `term-${i}`,
        personaId: 'sys-default',
        personaName: '通用技术',
        result: makeSentenceResult(`译文-${i}`),
      });
    }

    const list = service.listRecords();
    expect(list.total).toBe(500);
    expect(list.maxItems).toBe(500);
    expect(list.items).toHaveLength(500);
    // 最新的在最前，最旧的 1..5 已被 FIFO 淘汰，留下 6..505
    expect(list.items[0].id).toBe('rec-505');
    expect(list.items[499].id).toBe('rec-6');
    expect(list.items.some((r) => r.id === 'rec-1' || r.id === 'rec-5')).toBe(false);

    // 再以全同时间戳追加 5 条，验证同时间戳下仍严格按 rowid 确定性淘汰 6..10
    for (let i = 506; i <= 510; i++) {
      service.addRecord({
        id: `rec-${i}`,
        timestamp: sameTs,
        source: 'home',
        mode: 'sentence',
        text: `term-${i}`,
        result: makeSentenceResult(`译文-${i}`),
      });
    }

    const afterBurst = service.listRecords();
    expect(afterBurst.total).toBe(500);
    expect(afterBurst.items[0].id).toBe('rec-510');
    expect(afterBurst.items[499].id).toBe('rec-11');

    // 事务原子性：尝试插入违反 CHECK 约束的空文本记录，必须回滚且不破坏现有 500 条记录
    expect(() =>
      service.addRecord({
        id: 'invalid-empty',
        timestamp: sameTs + 1000,
        source: 'home',
        mode: 'sentence',
        text: '   ',
        result: makeSentenceResult('bad'),
      }),
    ).toThrow();
    expect(service.listRecords().total).toBe(500);
    expect(service.getRecords()[0].id).toBe('rec-510');
  });

  it('支持关键词检索、类型/来源/角色筛选、单条删除、清空与同步事件广播', () => {
    const { db } = initDatabase({
      dbPath: ':memory:',
      migrationsFolder: getDefaultMigrationsFolder(),
    });
    const service = new TranslationHistoryService({
      repository: new TranslationHistoryRepository(db),
    });

    const broadcastSpy = vi.spyOn(windowRegistry, 'broadcast').mockImplementation(() => {});

    const items: TranslationHistoryItem[] = [
      {
        id: 'h-1',
        timestamp: 1000,
        source: 'card',
        mode: 'word',
        text: 'ephemeral',
        context: 'Fame is 100% ephemeral.',
        personaId: 'p-lit',
        personaName: '文学翻译',
        result: makeWordResult('ephemeral', '短暂的；朝生暮死的', 'Fame is short-lived.'),
      },
      {
        id: 'h-2',
        timestamp: 2000,
        source: 'home',
        mode: 'sentence',
        text: 'Use _underscore_ and %percent% carefully.',
        personaId: 'sys-default',
        personaName: '通用技术',
        result: makeSentenceResult('请谨慎使用下划线与百分号。'),
      },
      {
        id: 'h-3',
        timestamp: 3000,
        source: 'card',
        mode: 'sentence',
        text: 'Memory safety without garbage collection.',
        personaId: 'p-rust',
        personaName: 'Rust 专家',
        result: makeSentenceResult('无需垃圾回收的内存安全。'),
      },
    ];

    for (const item of items) {
      service.addRecord(item);
    }
    expect(broadcastSpy).toHaveBeenCalledTimes(3);
    expect(broadcastSpy).toHaveBeenLastCalledWith(
      IPC_CHANNELS.HISTORY_EVENT_CHANGED,
      expect.arrayContaining([expect.objectContaining({ id: 'h-3' })]),
    );

    // 条件筛选：mode / source / personaId
    expect(service.listRecords({ mode: 'word' }).items.map((i) => i.id)).toEqual(['h-1']);
    expect(service.listRecords({ source: 'card' }).items.map((i) => i.id)).toEqual(['h-3', 'h-1']);
    expect(
      service.listRecords({ source: 'home', mode: 'sentence' }).items.map((i) => i.id),
    ).toEqual(['h-2']);
    expect(service.listRecords({ personaId: 'p-rust' }).items.map((i) => i.id)).toEqual(['h-3']);

    // 关键词检索：译文 / 语境 / 角色名 / 释义 / 例句 / LIKE 通配符转义
    expect(service.listRecords({ search: '朝生暮死' }).items.map((i) => i.id)).toEqual(['h-1']);
    expect(service.listRecords({ search: 'short-lived' }).items.map((i) => i.id)).toEqual(['h-1']);
    expect(service.listRecords({ search: 'Rust 专家' }).items.map((i) => i.id)).toEqual(['h-3']);
    expect(service.listRecords({ search: '垃圾回收' }).items.map((i) => i.id)).toEqual(['h-3']);
    expect(service.listRecords({ search: '_underscore_' }).items.map((i) => i.id)).toEqual(['h-2']);
    expect(service.listRecords({ search: '100%' }).items.map((i) => i.id)).toEqual(['h-1']);

    // 搜索 JSON 键名（如 "senses" / "local_dict"）不应误匹配
    expect(service.listRecords({ search: 'local_dict' }).total).toBe(0);

    // 分页 limit / offset
    const page2 = service.listRecords({ limit: 1, offset: 1 });
    expect(page2.total).toBe(3);
    expect(page2.items.map((i) => i.id)).toEqual(['h-2']);

    // 删除不存在的 ID 不应广播
    expect(service.deleteRecord('non-existent')).toBe(false);
    expect(broadcastSpy).toHaveBeenCalledTimes(3);

    // 单条删除与广播
    expect(service.deleteRecord('h-2')).toBe(true);
    expect(broadcastSpy).toHaveBeenCalledTimes(4);
    expect(service.listRecords().items.map((i) => i.id)).toEqual(['h-3', 'h-1']);

    // 清空与广播
    service.clearRecords();
    expect(broadcastSpy).toHaveBeenCalledTimes(5);
    expect(broadcastSpy).toHaveBeenLastCalledWith(IPC_CHANNELS.HISTORY_EVENT_CHANGED, []);
    expect(service.listRecords().total).toBe(0);
  });

  it('单文件备份导出与导入（合并/覆盖模式）严格排除翻译历史，不污染备份包也不覆盖本地历史', () => {
    const { db } = initDatabase({
      dbPath: ':memory:',
      migrationsFolder: getDefaultMigrationsFolder(),
    });
    const vocabRepo = new VocabularyRepository(db);
    const termRepo = new TermRepository(db);
    const personaRepo = new PersonaRepository(db);
    const settingRepo = new SettingRepository(db);
    const historyService = new TranslationHistoryService({
      repository: new TranslationHistoryRepository(db),
    });

    personaRepo.ensureSystemDefault('device-a');
    vocabRepo.upsertWord({
      word: 'kernel',
      senses: [{ pos: 'n.', def: '内核', example: 'OS kernel' }],
      originDevice: 'device-a',
    });
    termRepo.upsertTerm({
      term: 'RPC',
      matchType: 'exact',
      action: 'keep',
      originDevice: 'device-a',
    });
    settingRepo.setSetting('ui.language', 'zh-CN', 'device-a');

    historyService.addRecord({
      id: 'local-hist-1',
      timestamp: Date.parse('2026-12-07T10:00:00.000Z'),
      source: 'card',
      mode: 'sentence',
      text: 'HIST_ONLY_SECRET_SOURCE_TEXT',
      personaId: 'sys-default',
      personaName: '通用技术',
      result: makeSentenceResult('HIST_ONLY_SECRET_TRANSLATION'),
    });

    const backupService = new BackupService({
      database: db,
      getDeviceId: () => 'device-a',
      createPreImportBackups: () => ({}),
      afterImportSync: vi.fn(),
    });

    const backupFile = path.join(tmpDir, 'backup.json');
    backupService.exportBackupToFile(backupFile);
    const rawBackup = fs.readFileSync(backupFile, 'utf8');
    const parsedBackup = JSON.parse(rawBackup) as Record<string, unknown>;

    // 导出包绝不包含翻译历史字段或历史内容
    expect('translationHistory' in parsedBackup).toBe(false);
    expect('history' in parsedBackup).toBe(false);
    expect(rawBackup).not.toContain('HIST_ONLY_SECRET_SOURCE_TEXT');
    expect(rawBackup).not.toContain('HIST_ONLY_SECRET_TRANSLATION');

    // 即使外部注入了伪造的历史字段，merge 与 overwrite 导入都必须忽略它且保留本地翻译历史
    const craftedRaw = JSON.stringify({
      ...parsedBackup,
      history: [{ id: 'injected', text: 'SHOULD_NOT_IMPORT' }],
      translationHistory: [{ id: 'injected-2', text: 'SHOULD_NOT_IMPORT_2' }],
    });
    const craftedSnapshot = backupService.parseBackupJson(craftedRaw);
    expect('history' in (craftedSnapshot as Record<string, unknown>)).toBe(false);
    expect('translationHistory' in (craftedSnapshot as Record<string, unknown>)).toBe(false);

    backupService.importBackupSnapshot(craftedSnapshot, {
      mode: 'merge',
    });
    expect(historyService.listRecords().total).toBe(1);
    expect(historyService.getRecords()[0].id).toBe('local-hist-1');

    backupService.importBackupSnapshot(craftedSnapshot, {
      mode: 'overwrite',
    });
    expect(historyService.listRecords().total).toBe(1);
    expect(historyService.getRecords()[0].id).toBe('local-hist-1');
  });

  it('translation_history 具备 status / abort_reason 列：默认值、可空性与 CHECK 约束与 data-model §4.6a 一致', () => {
    const { client } = initDatabase({
      dbPath: ':memory:',
      migrationsFolder: getDefaultMigrationsFolder(),
    });

    const cols = client.prepare("PRAGMA table_info('translation_history')").all() as Array<{
      name: string;
      notnull: number;
      dflt_value: string | null;
    }>;

    const statusCol = cols.find((c) => c.name === 'status');
    expect(statusCol).toBeDefined();
    expect(statusCol?.notnull).toBe(1);
    expect(statusCol?.dflt_value).toBe("'completed'");

    const abortReasonCol = cols.find((c) => c.name === 'abort_reason');
    expect(abortReasonCol).toBeDefined();
    expect(abortReasonCol?.notnull).toBe(0);

    // 缺省写入自动落 completed / NULL
    client
      .prepare(
        `INSERT INTO translation_history (id, source, mode, text, result_json, created_at)
         VALUES ('dflt-1', 'home', 'sentence', 'hi', '{"mode":"sentence","data":{"text":"你好"}}', '2026-12-10T00:00:00.000Z')`,
      )
      .run();
    expect(
      client
        .prepare("SELECT status, abort_reason FROM translation_history WHERE id = 'dflt-1'")
        .get(),
    ).toEqual({ status: 'completed', abort_reason: null });

    // 非法 status 被 CHECK 拒绝
    expect(() =>
      client
        .prepare(
          `INSERT INTO translation_history (id, source, mode, text, result_json, created_at, status)
           VALUES ('bad-status', 'card', 'word', 'x', '{"mode":"word","data":{}}', '2026-12-10T00:00:00.000Z', 'bogus')`,
        )
        .run(),
    ).toThrow(/CHECK constraint failed/i);

    // 非法 abort_reason 被 CHECK 拒绝
    expect(() =>
      client
        .prepare(
          `INSERT INTO translation_history (id, source, mode, text, result_json, created_at, status, abort_reason)
           VALUES ('bad-reason', 'card', 'word', 'x', '{"mode":"word","data":{}}', '2026-12-10T00:00:00.000Z', 'aborted', 'app_quit')`,
        )
        .run(),
    ).toThrow(/CHECK constraint failed/i);
  });

  it('旧版数据库（无 status / abort_reason 列）升级启动后平滑补列，既有记录自动 status=completed', () => {
    const dbPath = path.join(tmpDir, 'legacy.db');
    const legacyFolder = path.join(tmpDir, 'legacy-drizzle');
    fs.mkdirSync(legacyFolder, { recursive: true });

    // 只拷贝新迁移之前的目录，复现「旧版本客户端创建的库」
    const NEW_MIGRATION = '20261210110311_unique_network';
    for (const entry of fs.readdirSync(getDefaultMigrationsFolder(), { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === NEW_MIGRATION) {
        continue;
      }
      fs.cpSync(
        path.join(getDefaultMigrationsFolder(), entry.name),
        path.join(legacyFolder, entry.name),
        { recursive: true },
      );
    }

    const legacy = initDatabase({ dbPath, migrationsFolder: legacyFolder });
    const legacyCols = legacy.client
      .prepare("PRAGMA table_info('translation_history')")
      .all() as Array<{ name: string }>;
    expect(legacyCols.map((c) => c.name)).not.toContain('status');

    legacy.client
      .prepare(
        `INSERT INTO translation_history (id, source, mode, text, result_json, created_at)
         VALUES ('legacy-row-1', 'card', 'sentence', 'legacy text', '{"mode":"sentence","data":{"text":"旧译文"}}', '2026-12-01T00:00:00.000Z')`,
      )
      .run();
    closeDatabase();

    // 升级：用当前完整迁移目录重新打开同一个库
    const upgraded = initDatabase({ dbPath, migrationsFolder: getDefaultMigrationsFolder() });
    const cols = upgraded.client
      .prepare("PRAGMA table_info('translation_history')")
      .all() as Array<{
      name: string;
    }>;
    expect(cols.map((c) => c.name)).toContain('status');
    expect(cols.map((c) => c.name)).toContain('abort_reason');

    expect(
      upgraded.client
        .prepare(
          "SELECT text, status, abort_reason FROM translation_history WHERE id = 'legacy-row-1'",
        )
        .get(),
    ).toEqual({ text: 'legacy text', status: 'completed', abort_reason: null });

    // 重建路径必须仍然保留原有的 CHECK 约束
    expect(() =>
      upgraded.client
        .prepare(
          `INSERT INTO translation_history (id, source, mode, text, result_json, created_at)
           VALUES ('legacy-row-2', 'unknown', 'sentence', 'x', '{}', '2026-12-01T00:00:00.000Z')`,
        )
        .run(),
    ).toThrow(/CHECK constraint failed/i);
  });

  it('完整落库与回读 status / abortReason：缺省 completed，终止记录带原因，支持按单条 id 精确取', () => {
    const { db } = initDatabase({
      dbPath: ':memory:',
      migrationsFolder: getDefaultMigrationsFolder(),
    });
    const repo = new TranslationHistoryRepository(db);
    const service = new TranslationHistoryService({ repository: repo });

    const completed = service.addRecord({
      id: 'rec-completed',
      timestamp: Date.parse('2026-12-10T01:00:00.000Z'),
      source: 'home',
      mode: 'sentence',
      text: 'streaming done',
      result: makeSentenceResult('流式完成。'),
    });
    expect(completed.status).toBe('completed');
    expect(completed.abortReason).toBeNull();

    const aborted = service.addRecord({
      id: 'rec-aborted',
      timestamp: Date.parse('2026-12-10T02:00:00.000Z'),
      source: 'card',
      mode: 'sentence',
      text: 'superseded by a newer request',
      result: makeSentenceResult(''),
      status: 'aborted',
      abortReason: 'superseded',
    });
    expect(aborted.status).toBe('aborted');
    expect(aborted.abortReason).toBe('superseded');

    // 列表回读完整保留两列
    expect(service.getRecords()).toEqual([
      expect.objectContaining({ id: 'rec-aborted', status: 'aborted', abortReason: 'superseded' }),
      expect.objectContaining({ id: 'rec-completed', status: 'completed', abortReason: null }),
    ]);

    // 按单条 id 精确取（#99 交接幂等回填接口）
    expect(service.getRecordById('rec-aborted')).toMatchObject({
      id: 'rec-aborted',
      status: 'aborted',
      abortReason: 'superseded',
      result: { mode: 'sentence', data: { text: '' } },
    });
    expect(repo.getRecordById('rec-aborted')?.abortReason).toBe('superseded');
    expect(service.getRecordById('does-not-exist')).toBeNull();

    // 归一化：completed 记录不应携带终止原因（§4.6a 终止记录不变量 ①）
    const normalized = service.addRecord({
      id: 'rec-normalized',
      timestamp: Date.parse('2026-12-10T03:00:00.000Z'),
      source: 'home',
      mode: 'sentence',
      text: 'ok',
      result: makeSentenceResult('好'),
      abortReason: 'user_stopped',
    });
    expect(normalized.status).toBe('completed');
    expect(normalized.abortReason).toBeNull();

    // 非法数据守卫：aborted 必须带终止原因
    expect(() =>
      service.addRecord({
        id: 'rec-bad',
        timestamp: Date.parse('2026-12-10T04:00:00.000Z'),
        source: 'card',
        mode: 'sentence',
        text: 'bad',
        result: makeSentenceResult(''),
        status: 'aborted',
      }),
    ).toThrow(/abort reason/i);
  });

  it('终止的单词记录按规格字面落 `senses: []` 空骨架，回读不被 schema 拒绝（spec #93 §2）', () => {
    const { db } = initDatabase({
      dbPath: ':memory:',
      migrationsFolder: getDefaultMigrationsFolder(),
    });
    const repo = new TranslationHistoryRepository(db);
    const service = new TranslationHistoryService({ repository: repo });

    // 规格逐字要求：未收到本地词典时的终止骨架就是 `senses: []`；
    // `translation_history.result_json` 只校验 `json_valid + json_type='object'`，
    // 因此不存在「用 wordTranslationResultSchema（senses 至少 1 条）校验已落库结果」的运行期路径。
    const abortedWord: TranslationResult = {
      mode: 'word',
      data: {
        word: 'idempotent',
        phonetic_us: '',
        phonetic_uk: null,
        context_sense: null,
        context_snippet: null,
        senses: [],
        matched_index: null,
      },
    };

    service.addRecord({
      id: 'rec-aborted-word',
      timestamp: Date.parse('2026-12-10T05:00:00.000Z'),
      source: 'card',
      mode: 'word',
      text: 'idempotent',
      result: abortedWord,
      status: 'aborted',
      abortReason: 'user_stopped',
    });

    // 回读逐字保留空义项数组：渲染层按状态回退终止原因文案，不依赖占位义项
    expect(service.getRecordById('rec-aborted-word')).toMatchObject({
      id: 'rec-aborted-word',
      status: 'aborted',
      abortReason: 'user_stopped',
      result: abortedWord,
    });
  });
});
