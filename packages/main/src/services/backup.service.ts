import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ErrorCode } from '@app/shared/constants/error-codes';
import { DEFAULT_PERSONA_ID } from '@app/shared/constants/preferences';
import type {
  BackupImportMode,
  BackupPreview,
  ImportBackupResult,
} from '@app/shared/schemas/backup';
import { and, eq } from 'drizzle-orm';
import type { NodeSQLiteDatabase } from 'drizzle-orm/node-sqlite';
import { app } from 'electron';
import { z } from 'zod';
import { db as defaultDb, getDefaultDbPath, getRawClient } from '../db/client';
import {
  PersonaRepository,
  SettingRepository,
  TermRepository,
  VocabularyRepository,
} from '../db/repository';
import { type JsonValue, personas, type Sense, setting, term, vocabulary } from '../db/schema';
import { AppError } from '../errors/AppError';
import { configService } from './config.service';
import { personasService } from './personas.service';
import { secretStorageService } from './secret-storage.service';

export const BACKUP_SCHEMA_VERSION = 1;

export interface CredentialsPlaintextPayload {
  /** providerId → 明文 API Key（仅含被场景指派引用的服务商；导入侧按 id 回写） */
  providerKeys: Record<string, string>;
}

export interface EncryptedCredentialsBlock {
  kdf: 'scrypt';
  cipher: 'aes-256-gcm';
  salt: string;
  iv: string;
  tag: string;
  ciphertext: string;
}

const encryptedCredentialsSchema = z.object({
  kdf: z.literal('scrypt'),
  cipher: z.literal('aes-256-gcm'),
  salt: z.string().min(1),
  iv: z.string().min(1),
  tag: z.string().min(1),
  ciphertext: z.string().min(1),
});

const backupSenseSchema = z.object({
  pos: z.string(),
  def: z.string(),
  example: z.string().optional().default(''),
});

const backupVocabularyItemSchema = z.object({
  word: z.string().min(1).max(120),
  wordNorm: z.string().min(1).max(120),
  phoneticUs: z.string().max(120).default(''),
  phoneticUk: z.string().max(120).nullable().optional().default(null),
  contextSense: z.string().max(1000).nullable().optional().default(null),
  contextSnippet: z.string().max(300).nullable().optional().default(null),
  senses: z.array(backupSenseSchema).max(5).default([]),
  sourceTitle: z.string().max(300).nullable().optional().default(null),
  sourceDomain: z.string().max(255).nullable().optional().default(null),
  tags: z.array(z.string().max(32)).max(5).default([]),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  rev: z.number().int().min(0).default(0),
  deletedAt: z.string().nullable().optional().default(null),
  originDevice: z.string().min(1).default('imported-device'),
});

const backupTermItemSchema = z.object({
  term: z.string().min(1).max(200),
  termNorm: z.string().min(1).max(200),
  matchType: z.enum(['exact', 'contains', 'regex']),
  action: z.enum(['keep', 'translate']),
  translation: z.string().max(500).nullable().optional().default(null),
  enabled: z.boolean().default(true),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  rev: z.number().int().min(0).default(0),
  deletedAt: z.string().nullable().optional().default(null),
  originDevice: z.string().min(1).default('imported-device'),
});

const backupPersonaItemSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(12),
  prompt: z.string().min(1).max(300),
  isSystem: z.boolean().default(false),
  sortOrder: z.number().int().default(0),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  rev: z.number().int().min(0).default(0),
  deletedAt: z.string().nullable().optional().default(null),
  originDevice: z.string().min(1).default('imported-device'),
});

const backupSettingItemSchema = z.object({
  key: z.string().min(1).max(120),
  value: z.unknown(),
  updatedAt: z.string().min(1),
  rev: z.number().int().min(0).default(0),
  originDevice: z.string().min(1).default('imported-device'),
});

export const backupSnapshotSchema = z.object({
  schemaVersion: z.number().int().min(1),
  exportedAt: z.string().min(1),
  deviceId: z.string().min(1),
  vocabulary: z.array(backupVocabularyItemSchema).default([]),
  terms: z.array(backupTermItemSchema).default([]),
  personas: z.array(backupPersonaItemSchema).default([]),
  settings: z.array(backupSettingItemSchema).default([]),
  encryptedCredentials: encryptedCredentialsSchema.optional(),
});

export type BackupSnapshot = z.infer<typeof backupSnapshotSchema>;

interface LwwVersion {
  updatedAt: string;
  rev: number;
  originDevice: string;
}

/**
 * 复用 data-model.md §9.4 的确定性 LWW 比较函数：
 * 按 (updatedAt, rev, originDevice) 字典序比较，返回值 > 0 表示 incoming 胜出
 */
export function compareLww(incoming: LwwVersion, local: LwwVersion): number {
  if (incoming.updatedAt !== local.updatedAt) {
    return incoming.updatedAt > local.updatedAt ? 1 : -1;
  }
  if (incoming.rev !== local.rev) {
    return incoming.rev > local.rev ? 1 : -1;
  }
  if (incoming.originDevice !== local.originDevice) {
    return incoming.originDevice > local.originDevice ? 1 : -1;
  }
  return 0;
}

/**
 * 使用用户口令对敏感凭据区块执行 scrypt + AES-256-GCM 认证加密
 */
export function encryptCredentialsBlock(
  credentials: CredentialsPlaintextPayload,
  passphrase: string,
): EncryptedCredentialsBlock {
  const trimmedPass = passphrase.trim();
  if (!trimmedPass) {
    throw new AppError('包含敏感凭据时必须提供迁移口令', ErrorCode.VALIDATION_ERROR);
  }

  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(trimmedPass, salt, 32, { N: 16384, r: 8, p: 1 });
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(credentials), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();

  return {
    kdf: 'scrypt',
    cipher: 'aes-256-gcm',
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
  };
}

/**
 * 使用迁移口令解密凭据区块，口令错误或密文篡改抛出 BACKUP_WRONG_PASSPHRASE
 */
export function decryptCredentialsBlock(
  block: EncryptedCredentialsBlock,
  passphrase: string,
): CredentialsPlaintextPayload {
  const trimmedPass = passphrase.trim();
  if (!trimmedPass) {
    throw new AppError('请输入迁移口令以解密敏感凭据', ErrorCode.BACKUP_WRONG_PASSPHRASE);
  }

  try {
    const salt = Buffer.from(block.salt, 'base64');
    const iv = Buffer.from(block.iv, 'base64');
    const tag = Buffer.from(block.tag, 'base64');
    const ciphertext = Buffer.from(block.ciphertext, 'base64');
    const key = crypto.scryptSync(trimmedPass, salt, 32, { N: 16384, r: 8, p: 1 });
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString(
      'utf8',
    );
    const parsed = JSON.parse(decrypted) as Partial<CredentialsPlaintextPayload>;
    const providerKeys: Record<string, string> = {};
    if (parsed.providerKeys && typeof parsed.providerKeys === 'object') {
      for (const [providerId, apiKey] of Object.entries(parsed.providerKeys)) {
        if (typeof apiKey === 'string' && apiKey) {
          providerKeys[providerId] = apiKey;
        }
      }
    }
    // 旧版平铺凭据（apiBaseUrl/apiKey/judge*）已随双槽密钥存储废弃，导入时静默忽略
    return { providerKeys };
  } catch {
    throw new AppError('迁移口令错误或凭据区块已损坏', ErrorCode.BACKUP_WRONG_PASSPHRASE);
  }
}

export interface BackupServiceDependencies {
  database?: NodeSQLiteDatabase;
  getDeviceId?: () => string;
  getCredentialsForExport?: () => CredentialsPlaintextPayload;
  applyImportedCredentials?: (creds: CredentialsPlaintextPayload) => void;
  createPreImportBackups?: () => { dbBackupPath?: string; configBackupPath?: string };
  afterImportSync?: () => void;
}

export class BackupService {
  private readonly database: NodeSQLiteDatabase;
  private readonly vocabRepo: VocabularyRepository;
  private readonly termRepo: TermRepository;
  private readonly personaRepo: PersonaRepository;
  private readonly settingRepo: SettingRepository;
  private readonly getDeviceId: () => string;
  private readonly getCredentialsForExport: () => CredentialsPlaintextPayload;
  private readonly applyImportedCredentials: (creds: CredentialsPlaintextPayload) => void;
  private readonly createPreImportBackups: () => {
    dbBackupPath?: string;
    configBackupPath?: string;
  };
  private readonly afterImportSync: () => void;

  constructor(deps: BackupServiceDependencies = {}) {
    this.database = deps.database ?? defaultDb;
    this.vocabRepo = new VocabularyRepository(this.database);
    this.termRepo = new TermRepository(this.database);
    this.personaRepo = new PersonaRepository(this.database);
    this.settingRepo = new SettingRepository(this.database);
    this.getDeviceId = deps.getDeviceId ?? (() => secretStorageService.getDeviceId());
    this.getCredentialsForExport =
      deps.getCredentialsForExport ??
      (() => {
        // 导出「被场景指派引用」的服务商明文密钥（主/决策；决策 null 跟随主模型）
        const cfg = configService.getConfig();
        const referenced = new Set<string>();
        if (cfg.primaryModel) referenced.add(cfg.primaryModel.providerId);
        const judgeRef = cfg.judgeModel ?? cfg.primaryModel;
        if (judgeRef) referenced.add(judgeRef.providerId);
        const providerKeys: Record<string, string> = {};
        for (const providerId of referenced) {
          const key = secretStorageService.getProviderKey(providerId);
          if (key) providerKeys[providerId] = key;
        }
        return { providerKeys };
      });
    this.applyImportedCredentials =
      deps.applyImportedCredentials ??
      ((creds) => {
        // 按 providerId 回写明文密钥（DPAPI 重新加密）；服务商本体与指派随 config.json 导入
        for (const [providerId, apiKey] of Object.entries(creds.providerKeys)) {
          if (providerId && apiKey) {
            secretStorageService.setProviderKey(providerId, apiKey);
          }
        }
      });
    this.createPreImportBackups =
      deps.createPreImportBackups ?? (() => this.defaultCreatePreImportBackups());
    this.afterImportSync =
      deps.afterImportSync ??
      (() => {
        personasService.ensureInitialized();
        configService.syncFromDatabase();
      });
  }

  private defaultCreatePreImportBackups(): { dbBackupPath?: string; configBackupPath?: string } {
    const tag = new Date().toISOString().replace(/[:.]/g, '-');
    let dbBackupPath: string | undefined;
    let configBackupPath: string | undefined;

    try {
      const dbPath = getDefaultDbPath();
      if (dbPath !== ':memory:' && fs.existsSync(dbPath)) {
        try {
          getRawClient().exec('PRAGMA wal_checkpoint(TRUNCATE);');
        } catch {
          // 忽略 checkpoint 异常
        }
        dbBackupPath = `${dbPath}.bak-${tag}`;
        fs.copyFileSync(dbPath, dbBackupPath);
      }
    } catch {
      // 单测或非文件库静默跳过
    }

    try {
      const userDataDir = app?.getPath?.('userData');
      if (userDataDir) {
        const cfgPath = path.join(userDataDir, 'config.json');
        if (fs.existsSync(cfgPath)) {
          configBackupPath = `${cfgPath}.bak-${tag}`;
          fs.copyFileSync(cfgPath, configBackupPath);
        }
      }
      secretStorageService.backupSecretsFile(tag);
    } catch {
      // 忽略
    }

    return { dbBackupPath, configBackupPath };
  }

  /**
   * 构造确定性、可 diff 的全量备份快照对象
   */
  buildBackupSnapshot(options: {
    includeCredentials: boolean;
    passphrase?: string;
  }): BackupSnapshot {
    const deviceId = this.getDeviceId();
    const vocabRows = this.vocabRepo.getAllWordsForBackup();
    const termRows = this.termRepo.getAllTermsForBackup();
    const personaRows = this.personaRepo.getAllPersonasForBackup();
    const settingRows = this.settingRepo.getAllSettings();

    const snapshot: BackupSnapshot = {
      schemaVersion: BACKUP_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      deviceId,
      vocabulary: vocabRows.map((row) =>
        row.deletedAt
          ? {
              // 墓碑仅保留元数据，不含被删内容（data-model.md §9.3）
              word: row.word,
              wordNorm: row.wordNorm,
              phoneticUs: '',
              phoneticUk: null,
              contextSense: null,
              contextSnippet: null,
              senses: [],
              sourceTitle: null,
              sourceDomain: null,
              tags: [],
              createdAt: row.createdAt,
              updatedAt: row.updatedAt,
              rev: row.rev,
              deletedAt: row.deletedAt,
              originDevice: row.originDevice,
            }
          : {
              word: row.word,
              wordNorm: row.wordNorm,
              phoneticUs: row.phoneticUs,
              phoneticUk: row.phoneticUk,
              contextSense: row.contextSense,
              contextSnippet: row.contextSnippet,
              senses: row.senses.map((s) => ({
                pos: s.pos,
                def: s.def,
                example: s.example ?? '',
              })),
              sourceTitle: row.sourceTitle,
              sourceDomain: row.sourceDomain,
              tags: row.tags,
              createdAt: row.createdAt,
              updatedAt: row.updatedAt,
              rev: row.rev,
              deletedAt: null,
              originDevice: row.originDevice,
            },
      ),
      terms: termRows.map((row) => ({
        term: row.term,
        termNorm: row.termNorm,
        matchType: row.matchType,
        action: row.action,
        translation: row.deletedAt ? null : row.translation,
        enabled: row.enabled,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        rev: row.rev,
        deletedAt: row.deletedAt,
        originDevice: row.originDevice,
      })),
      personas: personaRows.map((row) => ({
        id: row.id,
        name: row.name,
        prompt: row.prompt,
        isSystem: row.isSystem,
        sortOrder: row.sortOrder,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        rev: row.rev,
        deletedAt: row.deletedAt,
        originDevice: row.originDevice,
      })),
      settings: settingRows.map((row) => ({
        key: row.key,
        value: row.value,
        updatedAt: row.updatedAt,
        rev: row.rev,
        originDevice: row.originDevice,
      })),
    };

    if (options.includeCredentials) {
      const creds = this.getCredentialsForExport();
      snapshot.encryptedCredentials = encryptCredentialsBlock(creds, options.passphrase ?? '');
    }

    return snapshot;
  }

  /**
   * 原子写入备份文件（临时文件 + rename）
   */
  exportBackupToFile(
    filePath: string,
    options: { includeCredentials: boolean; passphrase?: string },
  ): {
    vocabulary: number;
    terms: number;
    personas: number;
    settings: number;
    includesCredentials: boolean;
  } {
    const snapshot = this.buildBackupSnapshot(options);
    const json = `${JSON.stringify(snapshot, null, 2)}\n`;
    const tmpPath = `${filePath}.tmp-${Date.now()}`;
    fs.writeFileSync(tmpPath, json, 'utf8');
    fs.renameSync(tmpPath, filePath);

    return {
      vocabulary: snapshot.vocabulary.filter((v) => !v.deletedAt).length,
      terms: snapshot.terms.filter((t) => !t.deletedAt).length,
      personas: snapshot.personas.filter((p) => !p.deletedAt).length,
      settings: snapshot.settings.length,
      includesCredentials: Boolean(snapshot.encryptedCredentials),
    };
  }

  parseBackupJson(rawText: string): BackupSnapshot {
    let raw: unknown;
    try {
      raw = JSON.parse(rawText);
    } catch {
      throw new AppError('备份文件不是有效的 JSON 格式', ErrorCode.BACKUP_INVALID_FORMAT);
    }

    const parsed = backupSnapshotSchema.safeParse(raw);
    if (!parsed.success) {
      throw new AppError(
        `备份文件格式不符合规范：${parsed.error.issues[0]?.message ?? '结构异常'}`,
        ErrorCode.BACKUP_INVALID_FORMAT,
      );
    }

    if (parsed.data.schemaVersion > BACKUP_SCHEMA_VERSION) {
      throw new AppError(
        `备份文件版本（v${parsed.data.schemaVersion}）高于当前应用支持版本（v${BACKUP_SCHEMA_VERSION}），请先更新应用`,
        ErrorCode.BACKUP_INVALID_FORMAT,
      );
    }

    return parsed.data;
  }

  inspectBackupFile(filePath: string): BackupPreview {
    if (!fs.existsSync(filePath)) {
      throw new AppError('找不到指定的备份文件', ErrorCode.NOT_FOUND);
    }
    const raw = fs.readFileSync(filePath, 'utf8');
    const snapshot = this.parseBackupJson(raw);

    return {
      schemaVersion: snapshot.schemaVersion,
      exportedAt: snapshot.exportedAt,
      deviceId: snapshot.deviceId,
      vocabularyCount: snapshot.vocabulary.filter((v) => !v.deletedAt).length,
      termCount: snapshot.terms.filter((t) => !t.deletedAt).length,
      personaCount: snapshot.personas.filter((p) => !p.deletedAt).length,
      settingCount: snapshot.settings.length,
      hasEncryptedCredentials: Boolean(snapshot.encryptedCredentials),
    };
  }

  importBackupSnapshot(
    snapshot: BackupSnapshot,
    options: {
      mode: BackupImportMode;
      passphrase?: string;
      skipCredentials?: boolean;
    },
  ): ImportBackupResult {
    // 1. 若需还原凭据，先在写库前解密校验口令，口令错误立刻中止零污染
    let decryptedCredentials: CredentialsPlaintextPayload | null = null;
    if (snapshot.encryptedCredentials && !options.skipCredentials) {
      decryptedCredentials = decryptCredentialsBlock(
        snapshot.encryptedCredentials,
        options.passphrase ?? '',
      );
    }

    // 2. 导入前强制自动备份当前本机数据
    const backupFiles = this.createPreImportBackups();

    let appliedVocab = 0;
    let appliedTerms = 0;
    let appliedPersonas = 0;
    let appliedSettings = 0;

    // 3. 单同步事务内执行合并或覆盖（node:sqlite 事务回调必须严格同步）
    try {
      this.database.transaction(
        (tx) => {
          if (options.mode === 'overwrite') {
            tx.delete(vocabulary).run();
            tx.delete(term).run();
            tx.delete(personas).run();
            tx.delete(setting).run();

            for (const item of snapshot.vocabulary) {
              tx.insert(vocabulary)
                .values({
                  word: item.word,
                  wordNorm: item.wordNorm,
                  phoneticUs: item.deletedAt ? '' : item.phoneticUs,
                  phoneticUk: item.deletedAt ? null : item.phoneticUk,
                  contextSense: item.deletedAt ? null : item.contextSense,
                  contextSnippet: item.deletedAt ? null : item.contextSnippet,
                  sensesJson: (item.deletedAt ? [] : item.senses) as Sense[],
                  sourceTitle: item.deletedAt ? null : item.sourceTitle,
                  sourceDomain: item.deletedAt ? null : item.sourceDomain,
                  tagsJson: item.deletedAt ? [] : item.tags,
                  createdAt: item.createdAt,
                  updatedAt: item.updatedAt,
                  rev: item.rev,
                  deletedAt: item.deletedAt,
                  deletedBatch: null,
                  originDevice: item.originDevice,
                })
                .run();
              appliedVocab++;
            }

            for (const item of snapshot.terms) {
              tx.insert(term)
                .values({
                  term: item.term,
                  termNorm: item.termNorm,
                  matchType: item.matchType,
                  action: item.action,
                  translation: item.deletedAt ? null : item.translation,
                  enabled: item.enabled,
                  createdAt: item.createdAt,
                  updatedAt: item.updatedAt,
                  rev: item.rev,
                  deletedAt: item.deletedAt,
                  deletedBatch: null,
                  originDevice: item.originDevice,
                })
                .run();
              appliedTerms++;
            }

            for (const item of snapshot.personas) {
              const isSystem = item.isSystem || item.id === DEFAULT_PERSONA_ID;
              tx.insert(personas)
                .values({
                  id: item.id,
                  name: item.name,
                  prompt: item.prompt,
                  isSystem,
                  sortOrder: item.sortOrder,
                  createdAt: item.createdAt,
                  updatedAt: item.updatedAt,
                  rev: item.rev,
                  deletedAt: isSystem ? null : item.deletedAt,
                  originDevice: item.originDevice,
                })
                .run();
              appliedPersonas++;
            }

            for (const item of snapshot.settings) {
              tx.insert(setting)
                .values({
                  key: item.key,
                  valueJson: item.value as JsonValue,
                  updatedAt: item.updatedAt,
                  rev: item.rev,
                  originDevice: item.originDevice,
                })
                .run();
              appliedSettings++;
            }
          } else {
            // 智能合并模式：按 data-model.md §9.4 LWW 规则合并
            for (const item of snapshot.vocabulary) {
              const localRows = tx
                .select()
                .from(vocabulary)
                .where(eq(vocabulary.wordNorm, item.wordNorm))
                .limit(1)
                .all();
              const local = localRows[0];

              if (!local) {
                tx.insert(vocabulary)
                  .values({
                    word: item.word,
                    wordNorm: item.wordNorm,
                    phoneticUs: item.deletedAt ? '' : item.phoneticUs,
                    phoneticUk: item.deletedAt ? null : item.phoneticUk,
                    contextSense: item.deletedAt ? null : item.contextSense,
                    contextSnippet: item.deletedAt ? null : item.contextSnippet,
                    sensesJson: (item.deletedAt ? [] : item.senses) as Sense[],
                    sourceTitle: item.deletedAt ? null : item.sourceTitle,
                    sourceDomain: item.deletedAt ? null : item.sourceDomain,
                    tagsJson: item.deletedAt ? [] : item.tags,
                    createdAt: item.createdAt,
                    updatedAt: item.updatedAt,
                    rev: item.rev,
                    deletedAt: item.deletedAt,
                    deletedBatch: null,
                    originDevice: item.originDevice,
                  })
                  .run();
                appliedVocab++;
              } else if (compareLww(item, local) > 0) {
                tx.update(vocabulary)
                  .set({
                    word: item.word,
                    phoneticUs: item.deletedAt ? '' : item.phoneticUs,
                    phoneticUk: item.deletedAt ? null : item.phoneticUk,
                    contextSense: item.deletedAt ? null : item.contextSense,
                    contextSnippet: item.deletedAt ? null : item.contextSnippet,
                    sensesJson: (item.deletedAt ? [] : item.senses) as Sense[],
                    sourceTitle: item.deletedAt ? null : item.sourceTitle,
                    sourceDomain: item.deletedAt ? null : item.sourceDomain,
                    tagsJson: item.deletedAt ? [] : item.tags,
                    updatedAt: item.updatedAt,
                    rev: item.rev,
                    deletedAt: item.deletedAt,
                    deletedBatch: null,
                    originDevice: item.originDevice,
                  })
                  .where(eq(vocabulary.id, local.id))
                  .run();
                appliedVocab++;
              }
            }

            for (const item of snapshot.terms) {
              const localRows = tx
                .select()
                .from(term)
                .where(and(eq(term.termNorm, item.termNorm), eq(term.matchType, item.matchType)))
                .limit(1)
                .all();
              const local = localRows[0];

              if (!local) {
                tx.insert(term)
                  .values({
                    term: item.term,
                    termNorm: item.termNorm,
                    matchType: item.matchType,
                    action: item.action,
                    translation: item.deletedAt ? null : item.translation,
                    enabled: item.enabled,
                    createdAt: item.createdAt,
                    updatedAt: item.updatedAt,
                    rev: item.rev,
                    deletedAt: item.deletedAt,
                    deletedBatch: null,
                    originDevice: item.originDevice,
                  })
                  .run();
                appliedTerms++;
              } else if (compareLww(item, local) > 0) {
                tx.update(term)
                  .set({
                    term: item.term,
                    action: item.action,
                    translation: item.deletedAt ? null : item.translation,
                    enabled: item.enabled,
                    updatedAt: item.updatedAt,
                    rev: item.rev,
                    deletedAt: item.deletedAt,
                    deletedBatch: null,
                    originDevice: item.originDevice,
                  })
                  .where(eq(term.id, local.id))
                  .run();
                appliedTerms++;
              }
            }

            for (const item of snapshot.personas) {
              const isSystem = item.isSystem || item.id === DEFAULT_PERSONA_ID;
              const localRows = tx
                .select()
                .from(personas)
                .where(eq(personas.id, item.id))
                .limit(1)
                .all();
              const local = localRows[0];

              if (!local) {
                tx.insert(personas)
                  .values({
                    id: item.id,
                    name: item.name,
                    prompt: item.prompt,
                    isSystem,
                    sortOrder: item.sortOrder,
                    createdAt: item.createdAt,
                    updatedAt: item.updatedAt,
                    rev: item.rev,
                    deletedAt: isSystem ? null : item.deletedAt,
                    originDevice: item.originDevice,
                  })
                  .run();
                appliedPersonas++;
              } else if (compareLww(item, local) > 0) {
                tx.update(personas)
                  .set({
                    name: item.name,
                    prompt: item.prompt,
                    sortOrder: item.sortOrder,
                    updatedAt: item.updatedAt,
                    rev: item.rev,
                    deletedAt: isSystem ? null : item.deletedAt,
                    originDevice: item.originDevice,
                  })
                  .where(eq(personas.id, local.id))
                  .run();
                appliedPersonas++;
              }
            }

            for (const item of snapshot.settings) {
              const localRows = tx
                .select()
                .from(setting)
                .where(eq(setting.key, item.key))
                .limit(1)
                .all();
              const local = localRows[0];

              if (!local) {
                tx.insert(setting)
                  .values({
                    key: item.key,
                    valueJson: item.value as JsonValue,
                    updatedAt: item.updatedAt,
                    rev: item.rev,
                    originDevice: item.originDevice,
                  })
                  .run();
                appliedSettings++;
              } else if (compareLww(item, local) > 0) {
                tx.update(setting)
                  .set({
                    valueJson: item.value as JsonValue,
                    updatedAt: item.updatedAt,
                    rev: item.rev,
                    originDevice: item.originDevice,
                  })
                  .where(eq(setting.key, local.key))
                  .run();
                appliedSettings++;
              }
            }
          }
        },
        { behavior: 'immediate' },
      );
    } catch (err) {
      if (err instanceof AppError) {
        throw err;
      }
      throw new AppError(
        `导入备份失败，已自动回滚：${err instanceof Error ? err.message : String(err)}`,
        ErrorCode.BACKUP_IMPORT_FAILED,
      );
    }

    // 4. 数据库事务提交后再还原凭据与回填 ConfigStore
    let credentialsRestored = false;
    if (decryptedCredentials) {
      this.applyImportedCredentials(decryptedCredentials);
      credentialsRestored = true;
    }

    this.afterImportSync();

    return {
      mode: options.mode,
      applied: {
        vocabulary: appliedVocab,
        terms: appliedTerms,
        personas: appliedPersonas,
        settings: appliedSettings,
        credentialsRestored,
      },
      backupFiles,
    };
  }

  importBackupFromFile(
    filePath: string,
    options: {
      mode: BackupImportMode;
      passphrase?: string;
      skipCredentials?: boolean;
    },
  ): ImportBackupResult {
    if (!fs.existsSync(filePath)) {
      throw new AppError('找不到指定的备份文件', ErrorCode.NOT_FOUND);
    }
    const raw = fs.readFileSync(filePath, 'utf8');
    const snapshot = this.parseBackupJson(raw);
    return this.importBackupSnapshot(snapshot, options);
  }
}

export const backupService = new BackupService();
