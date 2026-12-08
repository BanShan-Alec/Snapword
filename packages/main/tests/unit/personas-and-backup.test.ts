import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ErrorCode } from '@app/shared/constants/error-codes';
import { DEFAULT_PERSONA_ID, SYNCABLE_SETTING_KEYS } from '@app/shared/constants/preferences';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDatabase, initDatabase } from '../../src/db/client';
import {
  PersonaRepository,
  SettingRepository,
  TermRepository,
  VocabularyRepository,
} from '../../src/db/repository';
import {
  BACKUP_SCHEMA_VERSION,
  BackupService,
  compareLww,
  decryptCredentialsBlock,
  encryptCredentialsBlock,
} from '../../src/services/backup.service';
import { PersonasService } from '../../src/services/personas.service';
import {
  maskSecretValue,
  type SafeStorageAdapter,
  SecretStorageService,
} from '../../src/services/secret-storage.service';

describe('Phase A & Phase B: Personas、安全凭据与备份迁移集成测试', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snapword-phase-ab-'));
  });

  afterEach(() => {
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  describe('SecretStorageService (safeStorage 边界)', () => {
    it('支持按 providerId 加密持久化与脱敏预览，不暴露明文', () => {
      const mockAdapter: SafeStorageAdapter = {
        isEncryptionAvailable: () => true,
        encryptString: (text) => Buffer.from(`enc:${text}`, 'utf8'),
        decryptString: (buf) => buf.toString('utf8').replace(/^enc:/, ''),
      };

      const svc = new SecretStorageService({ adapter: mockAdapter, customDir: tmpDir });
      svc.setProviderKey('provider-a', 'sk-live-secret-9876');
      svc.setProviderKey('provider-b', 'apikey_abcdef1234567890');

      expect(svc.getProviderKey('provider-a')).toBe('sk-live-secret-9876');
      expect(svc.getProviderKey('provider-b')).toBe('apikey_abcdef1234567890');
      expect(svc.getProviderKey('provider-missing')).toBe('');
      expect(maskSecretValue('sk-live-secret-9876')).toBe('sk-••••9876');
      expect(maskSecretValue('apikey_abcdef1234567890')).toBe('apikey_••••7890');

      // 磁盘 secrets.json 不得出现明文 Key，密文以 providerId 索引落盘
      const rawFile = fs.readFileSync(path.join(tmpDir, 'secrets.json'), 'utf8');
      expect(rawFile).not.toContain('sk-live-secret-9876');
      expect(rawFile).not.toContain('apikey_abcdef1234567890');
      expect(rawFile).toContain('providerKeysEncrypted');

      // 清除单个服务商密钥（null 语义）
      svc.setProviderKey('provider-a', null);
      expect(svc.getProviderKey('provider-a')).toBe('');
      expect(svc.getProviderKey('provider-b')).toBe('apikey_abcdef1234567890');
    });

    it('safeStorage 不可用时严格拒绝保存密钥，绝不明文落盘', () => {
      const unavailableAdapter: SafeStorageAdapter = {
        isEncryptionAvailable: () => false,
        encryptString: () => Buffer.alloc(0),
        decryptString: () => '',
      };

      const svc = new SecretStorageService({ adapter: unavailableAdapter, customDir: tmpDir });
      expect(() => svc.setProviderKey('provider-a', 'sk-should-not-write')).toThrowError();
      try {
        svc.setProviderKey('provider-a', 'sk-should-not-write');
      } catch (err) {
        expect(err).toMatchObject({ code: ErrorCode.SECURE_STORAGE_UNAVAILABLE });
      }
      expect(svc.getProviderKey('provider-a')).toBe('');
    });

    it('clearAllSecrets 清空全部密文但保留 deviceId（恢复默认设置语义）', () => {
      const mockAdapter: SafeStorageAdapter = {
        isEncryptionAvailable: () => true,
        encryptString: (text) => Buffer.from(`enc:${text}`, 'utf8'),
        decryptString: (buf) => buf.toString('utf8').replace(/^enc:/, ''),
      };

      const svc = new SecretStorageService({ adapter: mockAdapter, customDir: tmpDir });
      const deviceId = svc.getDeviceId();
      svc.setProviderKey('provider-a', 'sk-live-secret-9876');
      svc.clearAllSecrets();

      expect(svc.getProviderKey('provider-a')).toBe('');
      expect(svc.getDeviceId()).toBe(deviceId);

      const rawFile = fs.readFileSync(path.join(tmpDir, 'secrets.json'), 'utf8');
      expect(rawFile).not.toContain('sk-live-secret-9876');
      expect(rawFile).toContain(deviceId);
    });
  });

  describe('PersonasService 与 Drizzle personas 表迁移', () => {
    it('迁移建表满足 #6165 NOT NULL 守卫，支持角色 CRUD、禁删内置角色与默认角色回退', () => {
      const { db, client } = initDatabase({ dbPath: ':memory:' });

      // 校验 personas.id 主键具备显式 NOT NULL（#6165 防御）
      const cols = client.prepare("PRAGMA table_info('personas')").all() as Array<{
        name: string;
        notnull: number;
        pk: number;
      }>;
      const idCol = cols.find((c) => c.name === 'id');
      expect(idCol?.pk).toBe(1);
      expect(idCol?.notnull).toBe(1);

      const personaRepo = new PersonaRepository(db);
      const settingRepo = new SettingRepository(db);
      const svc = new PersonasService(personaRepo, settingRepo, () => 'device-a');

      const initial = svc.listPersonas();
      expect(initial).toHaveLength(1);
      expect(initial[0].id).toBe(DEFAULT_PERSONA_ID);
      expect(initial[0].isSystem).toBe(true);
      expect(initial[0].isDefault).toBe(true);

      // 新增自定义角色并设为默认
      const created = svc.savePersona({
        name: '前端架构师',
        prompt: '精通 React、TypeScript 与浏览器内核原理',
      });
      expect(created.name).toBe('前端架构师');
      expect(created.rev).toBe(1);

      svc.setDefaultPersona(created.id);
      expect(svc.getActiveDefaultPersona().id).toBe(created.id);
      expect(settingRepo.getSetting(SYNCABLE_SETTING_KEYS.PERSONA_DEFAULT_ID)?.value).toBe(
        created.id,
      );

      // 禁止删除内置保底角色
      expect(() => svc.deletePersona(DEFAULT_PERSONA_ID)).toThrowError();
      try {
        svc.deletePersona(DEFAULT_PERSONA_ID);
      } catch (err) {
        expect(err).toMatchObject({ code: ErrorCode.INVALID_OPERATION });
      }

      // 删除当前默认自定义角色后自动回退至 sys-default
      const delRes = svc.deletePersona(created.id);
      expect(delRes.deleted).toBe(true);
      expect(delRes.fallbackDefaultId).toBe(DEFAULT_PERSONA_ID);
      expect(svc.getActiveDefaultPersona().id).toBe(DEFAULT_PERSONA_ID);
    });
  });

  describe('BackupService 加密导出与 LWW 合并/覆盖导入', () => {
    it('凭据区块支持 scrypt + AES-256-GCM 往返加解密，错误口令抛出 BACKUP_WRONG_PASSPHRASE', () => {
      const payload = {
        providerKeys: {
          '11111111-1111-1111-1111-111111111111': 'sk-test-secret-1234',
          '22222222-2222-2222-2222-222222222222': 'apikey_test_5678',
        },
      };

      const encrypted = encryptCredentialsBlock(payload, 'my-strong-pass');
      expect(encrypted.cipher).toBe('aes-256-gcm');
      expect(encrypted.ciphertext).not.toContain('sk-test-secret-1234');

      const decrypted = decryptCredentialsBlock(encrypted, 'my-strong-pass');
      expect(decrypted).toEqual(payload);

      expect(() => decryptCredentialsBlock(encrypted, 'wrong-pass')).toThrowError();
      try {
        decryptCredentialsBlock(encrypted, 'wrong-pass');
      } catch (err) {
        expect(err).toMatchObject({ code: ErrorCode.BACKUP_WRONG_PASSPHRASE });
      }
    });

    it('LWW 比较器严格遵循 (updatedAt, rev, originDevice) 全序规则', () => {
      expect(
        compareLww(
          { updatedAt: '2026-11-26T02:00:00.000Z', rev: 1, originDevice: 'a' },
          { updatedAt: '2026-11-26T01:00:00.000Z', rev: 9, originDevice: 'z' },
        ),
      ).toBeGreaterThan(0);

      expect(
        compareLww(
          { updatedAt: '2026-11-26T01:00:00.000Z', rev: 3, originDevice: 'a' },
          { updatedAt: '2026-11-26T01:00:00.000Z', rev: 2, originDevice: 'z' },
        ),
      ).toBeGreaterThan(0);

      expect(
        compareLww(
          { updatedAt: '2026-11-26T01:00:00.000Z', rev: 2, originDevice: 'dev-b' },
          { updatedAt: '2026-11-26T01:00:00.000Z', rev: 2, originDevice: 'dev-a' },
        ),
      ).toBeGreaterThan(0);
    });

    it('导出与智能合并（LWW）：保留较新本地记录、合入远端新词、还原加密凭据并触发导入前备份', () => {
      const { db } = initDatabase({ dbPath: ':memory:' });
      const vocabRepo = new VocabularyRepository(db);
      const termRepo = new TermRepository(db);
      const personaRepo = new PersonaRepository(db);
      const settingRepo = new SettingRepository(db);

      personaRepo.ensureSystemDefault('device-a');
      vocabRepo.upsertWord({
        word: 'thread',
        phoneticUs: 'θred',
        contextSense: '本地较旧释义',
        senses: [{ pos: 'n.', def: '线程', example: 'Worker thread.' }],
        originDevice: 'device-a',
      });
      vocabRepo.upsertWord({
        word: 'localonly',
        phoneticUs: '',
        contextSense: '仅本机独有',
        senses: [{ pos: 'n.', def: '本地独有词', example: '' }],
        originDevice: 'device-a',
      });
      termRepo.upsertTerm({
        term: 'hook',
        matchType: 'exact',
        action: 'translate',
        translation: '钩子',
        originDevice: 'device-a',
      });
      settingRepo.setSetting(SYNCABLE_SETTING_KEYS.LOOKUP_MODE, 'two-phase', 'device-a');

      const restoredCreds = vi.fn();
      const preBackupHook = vi.fn().mockReturnValue({
        dbBackupPath: '/tmp/vocab.db.bak',
        configBackupPath: '/tmp/config.json.bak',
      });

      const service = new BackupService({
        database: db,
        getDeviceId: () => 'device-a',
        getCredentialsForExport: () => ({
          providerKeys: {
            '11111111-1111-1111-1111-111111111111': 'sk-exported-key',
            '22222222-2222-2222-2222-222222222222': 'apikey_exported_judge',
          },
        }),
        applyImportedCredentials: restoredCreds,
        createPreImportBackups: preBackupHook,
        afterImportSync: vi.fn(),
      });

      // 1. 导出含加密凭据的备份文件
      const backupFile = path.join(tmpDir, 'snapword-test-backup.json');
      const exportCounts = service.exportBackupToFile(backupFile, {
        includeCredentials: true,
        passphrase: 'migrate-password',
      });
      expect(exportCounts.vocabulary).toBe(2);
      expect(exportCounts.includesCredentials).toBe(true);

      const rawJson = fs.readFileSync(backupFile, 'utf8');
      expect(rawJson).not.toContain('sk-exported-key');
      expect(rawJson).not.toContain('apikey_exported_judge');

      // 2. 校验预览接口
      const preview = service.inspectBackupFile(backupFile);
      expect(preview.schemaVersion).toBe(BACKUP_SCHEMA_VERSION);
      expect(preview.vocabularyCount).toBe(2);
      expect(preview.termCount).toBe(1);
      expect(preview.personaCount).toBe(1);
      expect(preview.hasEncryptedCredentials).toBe(true);

      // 3. 构造来自另一台设备的更新备份并执行 LWW merge 导入
      const remoteSnapshot = service.parseBackupJson(rawJson);
      remoteSnapshot.vocabulary = [
        {
          word: 'thread',
          wordNorm: 'thread',
          phoneticUs: 'θred',
          phoneticUk: null,
          contextSense: '远端更新后的线程释义',
          contextSnippet: null,
          senses: [{ pos: '[计]', def: '线程', example: '' }],
          sourceTitle: null,
          sourceDomain: null,
          tags: [],
          createdAt: '2026-11-25T00:00:00.000Z',
          updatedAt: '2099-01-01T00:00:00.000Z',
          rev: 5,
          deletedAt: null,
          originDevice: 'device-b',
        },
        {
          word: 'closure',
          wordNorm: 'closure',
          phoneticUs: 'ˈkloʊʒər',
          phoneticUk: null,
          contextSense: '闭包',
          contextSnippet: null,
          senses: [{ pos: 'n.', def: '闭包', example: '' }],
          sourceTitle: null,
          sourceDomain: null,
          tags: [],
          createdAt: '2026-11-26T00:00:00.000Z',
          updatedAt: '2026-11-26T00:00:00.000Z',
          rev: 1,
          deletedAt: null,
          originDevice: 'device-b',
        },
      ];

      // 错误口令必须直接失败且不触碰数据库
      expect(() =>
        service.importBackupSnapshot(remoteSnapshot, {
          mode: 'merge',
          passphrase: 'bad-password',
        }),
      ).toThrowError();
      expect(vocabRepo.getWordByNorm('closure')).toBeNull();

      // 正确口令执行智能合并
      const importRes = service.importBackupSnapshot(remoteSnapshot, {
        mode: 'merge',
        passphrase: 'migrate-password',
      });

      expect(preBackupHook).toHaveBeenCalledOnce();
      expect(importRes.applied.credentialsRestored).toBe(true);
      expect(restoredCreds).toHaveBeenCalledWith({
        providerKeys: {
          '11111111-1111-1111-1111-111111111111': 'sk-exported-key',
          '22222222-2222-2222-2222-222222222222': 'apikey_exported_judge',
        },
      });

      // thread 已被远端更新版本覆盖，closure 已新增，localonly 保持存活未被误删
      expect(vocabRepo.getWordByNorm('thread')?.contextSense).toBe('远端更新后的线程释义');
      expect(vocabRepo.getWordByNorm('closure')?.contextSense).toBe('闭包');
      expect(vocabRepo.getWordByNorm('localonly')?.contextSense).toBe('仅本机独有');

      // 4. 覆盖模式：localonly 应被清除，仅保留快照内容
      const overwriteRes = service.importBackupSnapshot(remoteSnapshot, {
        mode: 'overwrite',
        skipCredentials: true,
      });
      expect(overwriteRes.applied.credentialsRestored).toBe(false);
      expect(vocabRepo.getWordByNorm('localonly')).toBeNull();
      expect(vocabRepo.getWordByNorm('closure')).not.toBeNull();
    });

    it('拒绝高于当前版本的备份 schemaVersion', () => {
      const { db } = initDatabase({ dbPath: ':memory:' });
      const service = new BackupService({ database: db });
      const futureJson = JSON.stringify({
        schemaVersion: BACKUP_SCHEMA_VERSION + 1,
        exportedAt: new Date().toISOString(),
        deviceId: 'future-dev',
      });

      expect(() => service.parseBackupJson(futureJson)).toThrowError();
      try {
        service.parseBackupJson(futureJson);
      } catch (err) {
        expect(err).toMatchObject({ code: ErrorCode.BACKUP_INVALID_FORMAT });
      }
    });
  });
});
