/**
 * 设置分组白名单 ID 单一事实源（跨端共用：主进程深链路由校验 + 渲染层设置页/命令面板）。
 */
export const SETTINGS_SECTION_IDS = [
  'general',
  'capture',
  'models',
  'personas',
  'glossary',
  'backup',
  'diagnostics',
] as const;

export type SettingsSectionId = (typeof SETTINGS_SECTION_IDS)[number];
