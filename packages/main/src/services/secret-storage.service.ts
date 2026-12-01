import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ErrorCode } from '@app/shared/constants/error-codes';
import { app, safeStorage } from 'electron';
import Store from 'electron-store';
import { AppError } from '../errors/AppError';

export interface SafeStorageAdapter {
  isEncryptionAvailable: () => boolean;
  encryptString: (plainText: string) => Buffer;
  decryptString: (encrypted: Buffer) => string;
}

export interface LocalSecretsPayload {
  deviceId: string;
  apiKeyEncrypted: string;
  judgeKeyEncrypted: string;
  settingMigrated: boolean;
}

const DEFAULT_SECRETS: LocalSecretsPayload = {
  deviceId: '',
  apiKeyEncrypted: '',
  judgeKeyEncrypted: '',
  settingMigrated: false,
};

const defaultSafeStorageAdapter: SafeStorageAdapter = {
  isEncryptionAvailable: () =>
    typeof safeStorage !== 'undefined' &&
    typeof safeStorage.isEncryptionAvailable === 'function' &&
    safeStorage.isEncryptionAvailable(),
  encryptString: (plainText: string) => safeStorage.encryptString(plainText),
  decryptString: (encrypted: Buffer) => safeStorage.decryptString(encrypted),
};

/**
 * 脱敏展示密钥预览（永不向渲染进程暴露完整明文）
 */
export function maskSecretValue(plainText: string): string {
  const trimmed = plainText.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) {
    return `${trimmed.slice(0, 2)}••••`;
  }
  const prefixLen = trimmed.startsWith('apikey_') ? 7 : trimmed.startsWith('sk-') ? 3 : 4;
  return `${trimmed.slice(0, prefixLen)}••••${trimmed.slice(-4)}`;
}

/**
 * 本地安全凭据与设备标识存储服务：
 * - 密钥经 Electron safeStorage（Windows DPAPI）加密后存入独立 secrets.json
 * - safeStorage 不可用时严格拒绝明文落盘
 */
export class SecretStorageService {
  private readonly adapter: SafeStorageAdapter;
  private readonly customDir?: string;
  private store: Store<LocalSecretsPayload> | null = null;
  private memoryState: LocalSecretsPayload = { ...DEFAULT_SECRETS };
  private initialized = false;

  constructor(options?: { adapter?: SafeStorageAdapter; customDir?: string }) {
    this.adapter = options?.adapter ?? defaultSafeStorageAdapter;
    this.customDir = options?.customDir;
  }

  private ensureStore(): void {
    if (this.initialized) return;
    this.initialized = true;

    try {
      this.store = new Store<LocalSecretsPayload>({
        name: 'secrets',
        cwd: this.customDir,
        defaults: { ...DEFAULT_SECRETS },
      });
      this.memoryState = {
        deviceId: this.store.get('deviceId') || '',
        apiKeyEncrypted: this.store.get('apiKeyEncrypted') || '',
        judgeKeyEncrypted: this.store.get('judgeKeyEncrypted') || '',
        settingMigrated: Boolean(this.store.get('settingMigrated')),
      };
    } catch {
      this.store = null;
    }

    if (!this.memoryState.deviceId) {
      this.memoryState.deviceId = crypto.randomUUID();
      this.persist();
    }
  }

  private persist(): void {
    if (!this.store) return;
    try {
      this.store.store = { ...this.memoryState };
    } catch {
      // 磁盘不可写时保持内存态，避免崩溃
    }
  }

  getDeviceId(): string {
    this.ensureStore();
    return this.memoryState.deviceId;
  }

  isSettingMigrated(): boolean {
    this.ensureStore();
    return this.memoryState.settingMigrated;
  }

  markSettingMigrated(): void {
    this.ensureStore();
    if (!this.memoryState.settingMigrated) {
      this.memoryState.settingMigrated = true;
      this.persist();
    }
  }

  isEncryptionAvailable(): boolean {
    return this.adapter.isEncryptionAvailable();
  }

  getSecretsFilePath(): string | null {
    if (this.store?.path) return this.store.path;
    const dir = this.customDir ?? (app ? app.getPath('userData') : undefined);
    return dir ? path.join(dir, 'secrets.json') : null;
  }

  backupSecretsFile(timestampTag: string): string | undefined {
    const filePath = this.getSecretsFilePath();
    if (!filePath || !fs.existsSync(filePath)) return undefined;
    const bakPath = `${filePath}.bak-${timestampTag}`;
    fs.copyFileSync(filePath, bakPath);
    return bakPath;
  }

  setSecret(slot: 'api' | 'judge', plainText: string): void {
    this.ensureStore();
    const trimmed = plainText.trim();
    const field = slot === 'api' ? 'apiKeyEncrypted' : 'judgeKeyEncrypted';

    if (!trimmed) {
      this.memoryState[field] = '';
      this.persist();
      return;
    }

    if (!this.adapter.isEncryptionAvailable()) {
      throw new AppError(
        '系统安全存储不可用，无法保存密钥（请改用环境变量注入）',
        ErrorCode.SECURE_STORAGE_UNAVAILABLE,
      );
    }

    const encrypted = this.adapter.encryptString(trimmed).toString('base64');
    this.memoryState[field] = encrypted;
    this.persist();
  }

  getSecret(slot: 'api' | 'judge'): string {
    this.ensureStore();
    const field = slot === 'api' ? 'apiKeyEncrypted' : 'judgeKeyEncrypted';
    const encrypted = this.memoryState[field];
    if (!encrypted) return '';
    if (!this.adapter.isEncryptionAvailable()) return '';

    try {
      return this.adapter.decryptString(Buffer.from(encrypted, 'base64')).trim();
    } catch {
      return '';
    }
  }

  clearAllSecrets(): void {
    this.ensureStore();
    this.memoryState.apiKeyEncrypted = '';
    this.memoryState.judgeKeyEncrypted = '';
    this.persist();
  }
}

export const secretStorageService = new SecretStorageService();
