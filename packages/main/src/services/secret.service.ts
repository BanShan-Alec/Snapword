import { safeStorage } from 'electron';
import { getLogManager } from '../modules/log.module';

/**
 * 机密存储服务：用 Electron safeStorage（Windows 下即 DPAPI，按当前 OS 用户加密）加解密敏感字符串。
 * 明文永不落盘：调用方拿到 base64 密文后自行持久化；渲染进程仅能拿到密文，无法解密。
 */
export class SecretService {
  private readonly logger = getLogManager().scoped('SecretService');

  public isAvailable(): boolean {
    try {
      return safeStorage.isEncryptionAvailable();
    } catch {
      return false;
    }
  }

  /** 加密明文 → base64 密文；不可用时返回 null（调用方应拒绝持久化，不退化明文） */
  public encrypt(plain: string): string | null {
    if (!plain) return '';
    if (!this.isAvailable()) {
      this.logger.warn('safeStorage 不可用，拒绝加密存储凭据');
      return null;
    }
    try {
      return safeStorage.encryptString(plain).toString('base64');
    } catch (err) {
      this.logger.error('safeStorage 加密失败:', err);
      return null;
    }
  }

  /** 解密 base64 密文 → 明文；失败/为空返回空串 */
  public decrypt(cipherBase64: string): string {
    if (!cipherBase64) return '';
    try {
      return safeStorage.decryptString(Buffer.from(cipherBase64, 'base64'));
    } catch (err) {
      this.logger.warn('safeStorage 解密失败（可能换了机器/用户）:', err);
      return '';
    }
  }
}

export const secretService = new SecretService();
