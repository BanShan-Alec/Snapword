import {
  EXTENSION_BRIDGE_EXTENSION_ID,
  EXTENSION_BRIDGE_MANIFEST_PUBLIC_KEY,
} from '@app/shared/constants/extension-bridge';
import { describe, expect, it } from 'vitest';
import manifest from '../../src/manifest.json';

/** 按 Chromium 规则由公钥派生扩展 ID：SHA-256 前 16 字节的每个 nibble 映射到 a–p。 */
async function deriveExtensionId(base64PublicKey: string): Promise<string> {
  const der = Uint8Array.from(atob(base64PublicKey), (char) => char.charCodeAt(0));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', der));
  const alphabet = 'abcdefghijklmnop';
  let id = '';
  for (let index = 0; index < 16; index += 1) {
    const byte = digest[index] ?? 0;
    id += alphabet[byte >> 4];
    id += alphabet[byte & 0x0f];
  }
  return id;
}

describe('MV3 manifest 身份与入口', () => {
  it('manifest.key 与 @app/shared 的宿主公钥是同一份（单一真源）', () => {
    expect(manifest.key).toBe(EXTENSION_BRIDGE_MANIFEST_PUBLIC_KEY);
  });

  it('由 manifest.key 派生的扩展 ID 与桌面端 allowed_origins 绑定的 ID 一致', async () => {
    await expect(deriveExtensionId(manifest.key)).resolves.toBe(EXTENSION_BRIDGE_EXTENSION_ID);
  });

  it('声明 MV3、Native Messaging 权限与 service worker 入口', () => {
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.permissions).toContain('nativeMessaging');
    expect(manifest.background?.service_worker).toBe('src/background/service-worker.ts');
    expect(manifest.action?.default_popup).toBe('src/popup/popup.html');
  });

  it('权限集合恰为 nativeMessaging + storage，宿主权限仅 <all_urls>', () => {
    // 权限最小集：不得为页面常驻 UI 或埋点追加权限；<all_urls> 用于读取 tab.url / tab.title
    // 供 B-13 §7.6 历史记账，以及 content script 注入
    expect([...manifest.permissions].sort()).toEqual(['nativeMessaging', 'storage']);
    expect(manifest.host_permissions).toEqual(['<all_urls>']);
  });

  it('只提供 popup 与三条快捷键入口，不注入任何页面常驻 UI', () => {
    expect(Object.keys(manifest.commands ?? {}).sort()).toEqual([
      'close-translation',
      'stop-translation',
      'translate-page',
    ]);
    for (const command of Object.values(manifest.commands ?? {})) {
      expect(command.suggested_key?.default).toBeTruthy();
      expect(command.description).toBeTruthy();
    }
    expect(manifest.content_scripts?.[0]?.all_frames).toBe(true);
  });
});
