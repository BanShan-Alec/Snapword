import { t } from '@lingui/core/macro';
import { resolveSettingsSectionId, type SettingsSectionId } from '@/lib/settings-sections';

/**
 * 设置中心分组注册表的纯数据层（Issue #80 / spec #74 §5）。
 *
 * 这里是 7 个分组的**顺序与文案单一事实源**：左侧目录、页面标题、页面描述全部读它。
 * 后续票据（#81/#82/#83）只在本文件补充分组文案、在
 * `components/SettingsGroupRegistry` 挂载分组正文，不另立顺序/名称数组。
 */
export const SETTINGS_GROUP_IDS: readonly SettingsSectionId[] = [
  'general',
  'capture',
  'models',
  'personas',
  'glossary',
  'backup',
  'diagnostics',
];

/** 当前分组记忆键：与一次性深链键 `snapword:settings-section` 严格分离 */
export const SETTINGS_ACTIVE_GROUP_STORAGE_KEY = 'snapword:settings-active-group';

type SettingsGroupCopy = () => string;

/** 分组标题：渲染期求值 Lingui 宏，随界面语言切换重算 */
const SETTINGS_GROUP_TITLES: Readonly<Record<SettingsSectionId, SettingsGroupCopy>> = {
  general: () => t`通用与语言`,
  capture: () => t`取词与圆点`,
  models: () => t`模型与接口`,
  personas: () => t`翻译角色`,
  glossary: () => t`术语表`,
  backup: () => t`备份与迁移`,
  diagnostics: () => t`软件更新与自检诊断`,
};

/** 分组描述：页头一句话说明该页能改什么，只讲用户价值不讲实现 */
const SETTINGS_GROUP_DESCRIPTIONS: Readonly<Record<SettingsSectionId, SettingsGroupCopy>> = {
  general: () => t`选择界面语言，决定关闭主窗口后是否留在托盘，以及登录系统后是否自动启动。`,
  capture: () => t`调整划词圆点样式、单词查词链路与全局划词热键。`,
  models: () => t`维护模型服务商与密钥，并把主翻译与语境决策指派到具体模型。`,
  personas: () => t`为不同写作场景定义翻译语气与背景，翻译时可随时切换。`,
  glossary: () => t`维护术语保护规则：哪些词保持不译，哪些词固定译法。`,
  backup: () => t`导出单文件快照，或在新设备上恢复配置、角色、术语与生词本。`,
  diagnostics: () => t`查看当前版本、检查更新，并运行自检诊断定位问题。`,
};

/** 分组标题（渲染期求值，调用方需处于 React 渲染中才能随语言切换刷新） */
export function settingsGroupTitle(id: SettingsSectionId): string {
  return SETTINGS_GROUP_TITLES[id]();
}

/** 分组描述（同上，渲染期求值） */
export function settingsGroupDescription(id: SettingsSectionId): string {
  return SETTINGS_GROUP_DESCRIPTIONS[id]();
}

/** 分组在目录中的序号，越界时收敛为 0（保底落到首组而不是渲染空页） */
export function resolveSettingsGroupIndex(id: SettingsSectionId): number {
  return Math.max(SETTINGS_GROUP_IDS.indexOf(id), 0);
}

export interface SettingsGroupTestIds {
  /** 左侧目录项 */
  nav: string;
  /** 右侧单页容器（同一时刻只存在一个） */
  page: string;
  /** 页头标题（`aria-labelledby` 指向它） */
  heading: string;
}

/**
 * 设置中心 `data-testid` 命名约定（后续票据必须沿用，e2e 依赖它定位单页）：
 * `settings-nav-<id>` / `settings-group-<id>` / `settings-group-heading-<id>`。
 */
export function settingsGroupTestIds(id: SettingsSectionId): SettingsGroupTestIds {
  return {
    nav: `settings-nav-${id}`,
    page: `settings-group-${id}`,
    heading: `settings-group-heading-${id}`,
  };
}

export interface SettingsGroupTransition {
  activeGroup: SettingsSectionId;
  /** 换到另一分组时内容区回到顶部；重复点击当前分组保持滚动位置 */
  shouldResetScroll: boolean;
}

/** 单页模式下「切分组」的唯一状态迁移规则（入口组件据此决定是否滚动归零） */
export function resolveSettingsGroupTransition(
  current: SettingsSectionId,
  next: SettingsSectionId,
): SettingsGroupTransition {
  return { activeGroup: next, shouldResetScroll: current !== next };
}

export type SettingsGroupStorage = Pick<Storage, 'getItem'> & Partial<Pick<Storage, 'setItem'>>;

function defaultGroupStorage(): SettingsGroupStorage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** 读取上次停留的分组；无记忆或记忆损坏时回落「通用与语言」 */
export function readActiveSettingsGroup(
  storage: SettingsGroupStorage | null = defaultGroupStorage(),
): SettingsSectionId {
  if (!storage) return 'general';
  try {
    return (
      resolveSettingsSectionId(storage.getItem(SETTINGS_ACTIVE_GROUP_STORAGE_KEY)) ?? 'general'
    );
  } catch {
    return 'general';
  }
}

/** 记住当前分组；隐私模式 / 配额异常时静默放弃，不阻断设置页交互 */
export function writeActiveSettingsGroup(
  id: SettingsSectionId,
  storage: SettingsGroupStorage | null = defaultGroupStorage(),
): void {
  try {
    storage?.setItem?.(SETTINGS_ACTIVE_GROUP_STORAGE_KEY, id);
  } catch {
    // 记忆失败不影响本次会话内的分组切换
  }
}

/** 首次挂载的分组：跨页深链优先，其次沿用上次停留的分组 */
export function resolveInitialSettingsGroup(
  pending: SettingsSectionId | null,
  storage: SettingsGroupStorage | null = defaultGroupStorage(),
): SettingsSectionId {
  return pending ?? readActiveSettingsGroup(storage);
}
