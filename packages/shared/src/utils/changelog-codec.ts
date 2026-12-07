import { changelogSchema } from '../schemas/updater';
import type { Changelog } from '../types/updater';

/**
 * 发布期嵌入的结构化 changelog 线格式：release 正文以 HTML 注释携带 base64(JSON)，
 * 随 electron-updater 的 releaseNotes 事件直达运行端，免去运行时抓取与解析。
 * 编解码收敛在此（契约单一事实源）：发布脚本写入、主进程读取，两端不各自定义格式。
 * 用 btoa/atob + TextEncoder 而非 Buffer：本模块同时被 preload 沙箱加载，不得引入 Node API。
 */
export const EMBEDDED_CHANGELOG_MARKER = 'app-changelog';
const EMBEDDED_CHANGELOG_PATTERN = /<!--app-changelog:([A-Za-z0-9+/=]+)-->/;

/** 把已归一化的 Changelog 编码为可嵌入 release 正文的 HTML 注释行 */
export function encodeEmbeddedChangelog(changelog: Changelog): string {
  const json = JSON.stringify(changelog);
  let binary = '';
  for (const byte of new TextEncoder().encode(json)) {
    binary += String.fromCharCode(byte);
  }
  return `<!--${EMBEDDED_CHANGELOG_MARKER}:${btoa(binary)}-->`;
}

/** 从 release 正文中提取并校验内嵌 changelog；无注释或载荷非法时返回 null（调用方自行回落） */
export function decodeEmbeddedChangelog(releaseNotes: string): Changelog | null {
  const match = EMBEDDED_CHANGELOG_PATTERN.exec(releaseNotes);
  if (!match) {
    return null;
  }
  try {
    const binary = atob(match[1]);
    const json = new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
    const parsed = changelogSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
