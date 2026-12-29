import { SETTINGS_SECTION_IDS, type SettingsSectionId } from '@app/shared/constants/settings';

/**
 * 设置分组深链协议（跨域层单一来源）。
 *
 * 为什么在 `src/lib/`：设置锚点同时被**设置页自身**（消费锚点）与**命令面板**
 * （`components/layout/CommandPalette` 写入锚点并派发事件）使用。命令面板属跨域层，
 * 不允许 import feature，所以「存储键 + 事件名 + 别名归一化」落在跨域层，
 * 而 7 个分组 ID 白名单单一事实源已提升至 `@app/shared/constants/settings`（工单 155）。
 *
 * 改动约定：新增分组先改 `@app/shared/constants/settings` 的 `SETTINGS_SECTION_IDS`
 * 与本文件 `SECTION_ALIASES`，再同步 `features/settings/lib/settings-groups.ts`。
 */

export { SETTINGS_SECTION_IDS, type SettingsSectionId };

export const SETTINGS_SECTION_STORAGE_KEY = 'snapword:settings-section';
export const SETTINGS_SECTION_NAVIGATE_EVENT = 'snapword:navigate-settings-section';

const SECTION_ALIASES: Readonly<Record<string, SettingsSectionId>> = {
  general: 'general',
  capture: 'capture',
  model: 'models',
  models: 'models',
  personas: 'personas',
  persona: 'personas',
  glossary: 'glossary',
  backup: 'backup',
  diagnostics: 'diagnostics',
  updates: 'diagnostics',
  updater: 'diagnostics',
};

/**
 * 将外部传入的设置分组标识归一化为 7 个规范锚点之一。
 */
export function resolveSettingsSectionId(raw?: string | null): SettingsSectionId | null {
  if (!raw) return null;
  const normalized = raw.trim().toLowerCase();
  return SECTION_ALIASES[normalized] ?? null;
}

/**
 * 一次性读取并清除跨页跳转写入的设置分组锚点。
 */
export function consumePendingSettingsSection(
  storage: Pick<Storage, 'getItem' | 'removeItem'> | null = typeof window !== 'undefined'
    ? window.sessionStorage
    : null,
): SettingsSectionId | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(SETTINGS_SECTION_STORAGE_KEY);
    if (!raw) return null;
    storage.removeItem(SETTINGS_SECTION_STORAGE_KEY);
    return resolveSettingsSectionId(raw);
  } catch {
    return null;
  }
}
