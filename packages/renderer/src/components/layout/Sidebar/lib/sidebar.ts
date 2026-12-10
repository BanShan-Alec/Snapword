/**
 * 主窗口统一外壳与可折叠语境侧栏的纯逻辑契约（零 React / AntD / DOM 强依赖，便于单测）。
 */

export type PrimaryNavKey = 'translation' | 'vocabulary' | 'settings';

export const PRIMARY_NAV_ORDER: readonly PrimaryNavKey[] = [
  'translation',
  'vocabulary',
  'settings',
] as const;

export const PRIMARY_NAV_ROUTES: Readonly<Record<PrimaryNavKey, string>> = Object.freeze({
  translation: '/',
  vocabulary: '/vocabulary',
  settings: '/settings',
});

/** 侧栏折叠状态持久化键（跨会话保留） */
export const SIDEBAR_STORAGE_KEY = 'snapword:sidebar-collapsed';

/** 侧栏展开态与图标轨宽度（px，DESIGN.md §2 & §4.1） */
export const SIDEBAR_EXPANDED_WIDTH = 244;
export const SIDEBAR_COLLAPSED_WIDTH = 56;

/** 折叠态图标轨按钮边长（px）：56 − 左右各 8px 内边距 = 40，正方形而非 36×40 */
export const SIDEBAR_RAIL_BUTTON_SIZE = SIDEBAR_COLLAPSED_WIDTH - 16;

export type NavBadgeLayout = 'none' | 'rail' | 'pill';

/**
 * 生词本收藏数角标布局裁决：
 * - `none`：零计数不渲染；
 * - `rail`：折叠态用绝对定位描边圆点角标，绝不撑开 56px 图标轨；
 * - `pill`：展开态用行内计数胶囊。
 */
export function resolveNavBadgeLayout(collapsed: boolean, count: number): NavBadgeLayout {
  if (count <= 0) return 'none';
  return collapsed ? 'rail' : 'pill';
}

export type ShellShortcutAction =
  | 'open-palette'
  | 'toggle-sidebar'
  | 'new-translation'
  | 'nav-translation'
  | 'nav-vocabulary'
  | 'nav-settings';

export interface ShellShortcutEventLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  isComposing?: boolean;
}

/**
 * 将当前路由映射为三项主导航之一。
 * 旧版独立历史页 `/history` 与任何未知路径统一收敛到 `translation`。
 */
export function resolvePrimaryNav(location: string): PrimaryNavKey {
  if (location === '/vocabulary') return 'vocabulary';
  if (location === '/settings') return 'settings';
  return 'translation';
}

/** 判定是否为已废弃的旧版独立历史页路由 */
export function isLegacyHistoryRoute(location: string): boolean {
  return location === '/history' || location.startsWith('/history/');
}

/** 读取跨会话持久化的侧栏折叠态；存储不可用或未写入时默认展开（false） */
export function readSidebarCollapsed(
  storage: Pick<Storage, 'getItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null,
): boolean {
  if (!storage) return false;
  try {
    const raw = storage.getItem(SIDEBAR_STORAGE_KEY);
    return raw === '1' || raw === 'true';
  } catch {
    return false;
  }
}

/** 持久化侧栏折叠态 */
export function writeSidebarCollapsed(
  collapsed: boolean,
  storage: Pick<Storage, 'setItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null,
): void {
  if (!storage) return;
  try {
    storage.setItem(SIDEBAR_STORAGE_KEY, collapsed ? '1' : '0');
  } catch {
    // 忽略沙盒或只读存储写入失败
  }
}

/**
 * 主窗口全局壳层快捷键裁决（ADR-0010 / DESIGN.md §4.1）：
 * - Ctrl/Cmd + P（及隐藏别名 Ctrl/Cmd + Shift + P）：打开/切换统一历史检索与命令面板
 * - Ctrl/Cmd + B：切换左侧语境侧栏（244px ↔ 56px）
 * - Ctrl/Cmd + N：新建翻译（切回翻译工作台并重置会话）
 * - Ctrl/Cmd + 1 / 2 / 3：切换主导航（翻译 / 生词本 / 设置）
 * - 明确不拦截 Ctrl/Cmd + K 与 Ctrl/Cmd + H（彻底移除旧命令面板与历史抽屉热键）
 */
export function resolveShellShortcutAction(
  event: ShellShortcutEventLike,
): ShellShortcutAction | null {
  if (event.isComposing || event.altKey) return null;
  if (!event.ctrlKey && !event.metaKey) return null;

  const key = event.key.toLowerCase();

  if (key === 'p') {
    return 'open-palette';
  }

  if (event.shiftKey) return null;

  switch (key) {
    case 'b':
      return 'toggle-sidebar';
    case 'n':
      return 'new-translation';
    case '1':
      return 'nav-translation';
    case '2':
      return 'nav-vocabulary';
    case '3':
      return 'nav-settings';
    default:
      return null;
  }
}
