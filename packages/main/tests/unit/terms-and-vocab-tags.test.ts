import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ErrorCode } from '@app/shared/constants/error-codes';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDatabase, getDefaultMigrationsFolder, initDatabase } from '../../src/db/client';
import { TermRepository, VocabularyRepository } from '../../src/db/repository';
import { AppError } from '../../src/errors/app-error';
import { BackupService } from '../../src/services/backup.service';
import { TermService } from '../../src/services/term.service';
import { VocabularyService } from '../../src/services/vocabulary.service';

const migrationsFolder = getDefaultMigrationsFolder();

// @sentry/electron 在 Vitest node 环境下不可用（其 ESM 入口从 electron 取具名导出）：按外部协作方 mock。
vi.mock('@sentry/electron/main', () => ({
  captureException: vi.fn(),
  captureMessage: vi.fn(),
  init: vi.fn(),
}));

describe('TermService & VocabularyService updateTags (Issue #54)', () => {
  let tmpDir: string;
  let dbPath: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snapword-terms-test-'));
    dbPath = path.join(tmpDir, 'test.db');
  });

  afterEach(() => {
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('VocabularyService.updateTags 支持修改标签并清空为 []，且保留原释义与收藏时间', () => {
    const { db } = initDatabase({ dbPath, migrationsFolder });

    const repo = new VocabularyRepository(db);
    const service = new VocabularyService(repo);

    const saved = service.saveWord({
      word: 'Reconcile',
      contextSense: '协调（调和渲染树）',
      contextSnippet: 'React reconciles the fiber tree.',
      senses: [{ pos: 'v.', def: '协调；调解' }],
      tags: ['React', '架构'],
    });

    const updated = service.updateTags(saved.record.id, ['React', 'Fiber', 'React']);
    expect(updated.tags).toEqual(['React', 'Fiber']);
    expect(updated.createdAt).toBe(saved.record.createdAt);
    expect(updated.contextSense).toBe('协调（调和渲染树）');
    expect(updated.contextSnippet).toBe('React reconciles the fiber tree.');

    const cleared = service.updateTags(saved.record.id, []);
    expect(cleared.tags).toEqual([]);

    expect(() => service.updateTags(99999, ['test'])).toThrowError(AppError);
  });

  it('TermService 支持不译/固定译法新增、编辑、查重、正则校验、启用切换与 5 秒软删除撤销', () => {
    const { db } = initDatabase({ dbPath, migrationsFolder });

    const termRepo = new TermRepository(db);
    const termService = new TermService(termRepo, () => 'test-device');

    // 新增保持不译与固定译法
    const keepRule = termService.saveTerm({
      term: 'Scheduler',
      matchType: 'exact',
      action: 'keep',
    });
    expect(keepRule.action).toBe('keep');
    expect(keepRule.translation).toBeNull();
    expect(keepRule.enabled).toBe(true);

    const fixedRule = termService.saveTerm({
      term: 'hook',
      matchType: 'exact',
      action: 'translate',
      translation: '钩子',
    });
    expect(fixedRule.action).toBe('translate');
    expect(fixedRule.translation).toBe('钩子');

    // 重复词条 + 匹配方式拦截
    try {
      termService.saveTerm({
        term: 'scheduler',
        matchType: 'exact',
        action: 'keep',
      });
      throw new Error('should have thrown duplicate error');
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).code).toBe(ErrorCode.INVALID_OPERATION);
    }

    // 不同匹配方式允许共存
    const regexRule = termService.saveTerm({
      term: '^use[A-Z]\\w+$',
      matchType: 'regex',
      action: 'keep',
    });
    expect(regexRule.matchType).toBe('regex');

    // 非法正则拒绝
    expect(() =>
      termService.saveTerm({
        term: '[unclosed',
        matchType: 'regex',
        action: 'keep',
      }),
    ).toThrowError(AppError);

    // 切换启用/停用：listTerms 仍保留停用项，getLiveTerms 仅含启用项
    const disabled = termService.toggleEnabled(fixedRule.id, false);
    expect(disabled.enabled).toBe(false);
    expect(termService.listTerms()).toHaveLength(3);
    expect(termRepo.getLiveTerms()).toHaveLength(2);

    // 按 ID 编辑规则（保留 enabled 状态）
    const edited = termService.saveTerm({
      id: fixedRule.id,
      term: 'hook',
      matchType: 'contains',
      action: 'translate',
      translation: '挂钩',
    });
    expect(edited.id).toBe(fixedRule.id);
    expect(edited.matchType).toBe('contains');
    expect(edited.translation).toBe('挂钩');
    expect(edited.enabled).toBe(false);

    // 批量软删除与撤销恢复
    const del = termService.deleteTerm([keepRule.id, edited.id]);
    expect(del.affectedCount).toBe(2);
    expect(termService.listTerms()).toHaveLength(1);

    const undo = termService.undoDelete(del.batchId);
    expect(undo.restoredCount).toBe(2);
    const restoredAll = termService.listTerms();
    expect(restoredAll).toHaveLength(3);
    expect(restoredAll.find((item) => item.id === edited.id)?.enabled).toBe(false);
    expect(restoredAll.find((item) => item.id === edited.id)?.translation).toBe('挂钩');
  });

  it('TermService.getRevision() 在术语新增/编辑/启停/删除/撤销后严格递增，失败写入不递增', () => {
    const { db } = initDatabase({ dbPath, migrationsFolder });
    const termService = new TermService(new TermRepository(db), () => 'test-device');

    const start = termService.getRevision();
    expect(typeof start).toBe('number');

    const created = termService.saveTerm({ term: 'RPC', matchType: 'exact', action: 'keep' });
    expect(termService.getRevision()).toBe(start + 1);

    termService.saveTerm({
      id: created.id,
      term: 'RPC',
      matchType: 'exact',
      action: 'translate',
      translation: '远程调用',
    });
    expect(termService.getRevision()).toBe(start + 2);

    termService.toggleEnabled(created.id, false);
    expect(termService.getRevision()).toBe(start + 3);

    const del = termService.deleteTerm(created.id);
    expect(termService.getRevision()).toBe(start + 4);

    termService.undoDelete(del.batchId);
    expect(termService.getRevision()).toBe(start + 5);

    // 失败的写入不得推进版本号，避免无意义缓存失效
    expect(() => termService.toggleEnabled(99999, false)).toThrowError(AppError);
    expect(() =>
      termService.saveTerm({ term: '[unclosed', matchType: 'regex', action: 'keep' }),
    ).toThrowError(AppError);
    expect(termService.getRevision()).toBe(start + 5);
  });

  it('备份导入批量改写术语表时同样推进术语表版本号（同一进程内共享）', () => {
    const { db } = initDatabase({ dbPath, migrationsFolder });
    const termService = new TermService(new TermRepository(db), () => 'test-device');
    termService.saveTerm({ term: 'KEEP_ME', matchType: 'exact', action: 'keep' });

    const backupService = new BackupService({
      database: db,
      getDeviceId: () => 'device-b',
      createPreImportBackups: () => ({}),
      afterImportSync: vi.fn(),
    });

    const snapshot = backupService.buildBackupSnapshot();
    snapshot.terms.push({
      term: 'IMPORTED',
      termNorm: 'imported',
      matchType: 'exact',
      action: 'translate',
      translation: '导入术语',
      enabled: true,
      createdAt: '2026-12-10T00:00:00.000Z',
      updatedAt: '2026-12-10T00:00:00.000Z',
      rev: 1,
      deletedAt: null,
      originDevice: 'device-b',
    });

    const beforeImport = termService.getRevision();
    backupService.importBackupSnapshot(snapshot, { mode: 'merge' });
    expect(termService.getRevision()).toBeGreaterThan(beforeImport);
  });

  it('导入快照未实际改写术语表也无条件推进版本号（幂等且成本极低）', () => {
    const { db } = initDatabase({ dbPath, migrationsFolder });
    const termService = new TermService(new TermRepository(db), () => 'test-device');
    termService.saveTerm({ term: 'KEEP_ME', matchType: 'exact', action: 'keep' });

    const backupService = new BackupService({
      database: db,
      getDeviceId: () => 'device-b',
      createPreImportBackups: () => ({}),
      afterImportSync: vi.fn(),
    });

    // 同一份快照（术语均已存在，appliedTerms 为 0）再导一次：不得留下「写入了表但缓存未失效」的口子
    const snapshot = backupService.buildBackupSnapshot();
    const beforeImport = termService.getRevision();
    const result = backupService.importBackupSnapshot(snapshot, { mode: 'merge' });

    expect(result.applied.terms).toBe(0);
    expect(termService.getRevision()).toBeGreaterThan(beforeImport);
  });
});
