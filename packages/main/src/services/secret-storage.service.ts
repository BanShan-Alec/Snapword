import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ErrorCode } from '@app/shared/constants/error-codes';
import { app, safeStorage } from 'electron';
import Store from 'electron-store';
import { AppError } from '../errors/app-error';

export interface SafeStorageAdapter {
  isEncryptionAvailable: () => boolean;
  encryptString: (plainText: string) => Buffer;
  decryptString: (encrypted: Buffer) => string;
}

/**
 * secrets.json 落盘形态（ADR-0013 服务商池）：
 * - `providerKeysEncrypted`：providerId → base64 DPAPI 密文映射（单一密钥槽，
 *   不再区分 api/judge 双槽；旧版 apiKeyEncrypted/judgeKeyEncrypted 字段由
 *   Zod/electron-store 读取时静默忽略，首次写入后自然覆写淘汰，不写迁移分支）；
 * - `deviceId` 恢复默认设置（clearAllSecrets）时必须保留，避免设备标识漂移。
 */
export interface LocalSecretsPayload {
  deviceId: string;
  providerKeysEncrypted: Record<string, string>;
  settingMigrated: boolean;
}

const DEFAULT_SECRETS: LocalSecretsPayload = {
  deviceId: '',
  providerKeysEncrypted: {},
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
 * - 密钥经 Electron safeStorage（Windows DPAPI）加密后按 providerId 存入独立 secrets.json；
 * - safeStorage 不可用时严格拒绝明文落盘；
 * - 单向写入语义：密文永不导出给渲染层，仅主进程解密自用。
 */
export class SecretStorageService {
  private readonly adapter: SafeStorageAdapter;
  private readonly customDir?: string;
  private store: Store<LocalSecretsPayload> | null = null;
  private memoryState: LocalSecretsPayload = structuredClone(DEFAULT_SECRETS);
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
        defaults: { ...DEFAULT_SECRETS, providerKeysEncrypted: {} },
      });
      const storedKeys = this.store.get('providerKeysEncrypted');
      this.memoryState = {
        deviceId: this.store.get('deviceId') || '',
        providerKeysEncrypted:
          storedKeys && typeof storedKeys === 'object' && !Array.isArray(storedKeys)
            ? { ...storedKeys }
            : {},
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
      this.store.store = structuredClone(this.memoryState);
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

  /**
   * 按 providerId 单向写入 API Key（ADR-0013）：
   * 传入 null（或空串）表示清除该服务商密文。
   */
  setProviderKey(providerId: string, plainText: string | null): void {
    const id = providerId.trim();
    if (!id) {
      throw new AppError('providerId 不能为空', ErrorCode.INVALID_ARGUMENT);
    }
    this.ensureStore();

    const trimmed = plainText?.trim() ?? '';
    if (!trimmed) {
      this.clearProviderKey(id);
      return;
    }

    if (!this.adapter.isEncryptionAvailable()) {
      throw new AppError(
        '系统安全存储不可用，无法保存密钥（请改用环境变量注入）',
        ErrorCode.SECURE_STORAGE_UNAVAILABLE,
      );
    }

    const encrypted = this.adapter.encryptString(trimmed).toString('base64');
    this.memoryState.providerKeysEncrypted[id] = encrypted;
    this.persist();
  }

  /**
   * 读取指定服务商密钥明文（仅主进程内部使用；解密失败/无密文返回空串）。
   */
  getProviderKey(providerId: string): string {
    const id = providerId.trim();
    if (!id) return '';
    this.ensureStore();
    const encrypted = this.memoryState.providerKeysEncrypted[id];
    if (!encrypted) return '';
    if (!this.adapter.isEncryptionAvailable()) return '';

    try {
      return this.adapter.decryptString(Buffer.from(encrypted, 'base64')).trim();
    } catch {
      return '';
    }
  }

  /**
   * 判断指定服务商是否已保存密钥（无需解密，仅查密文存在性）。
   */
  hasProviderKey(providerId: string): boolean {
    const id = providerId.trim();
    if (!id) return false;
    this.ensureStore();
    return Boolean(this.memoryState.providerKeysEncrypted[id]);
  }

  clearProviderKey(providerId: string): void {
    const id = providerId.trim();
    if (!id) return;
    this.ensureStore();
    if (!(id in this.memoryState.providerKeysEncrypted)) return;
    delete this.memoryState.providerKeysEncrypted[id];
    this.persist();
  }

  /**
   * 清空全部密文但保留 deviceId 与 settingMigrated（「恢复默认设置」语义，
   * 设备标识用于备份/LWW 设备身份，恢复默认不得漂移）。
   */
  clearAllSecrets(): void {
    this.ensureStore();
    this.memoryState.providerKeysEncrypted = {};
    this.persist();
  }
}

export const secretStorageService = new SecretStorageService();
