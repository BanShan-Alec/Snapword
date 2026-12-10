import { HOME_HEADER_HEIGHT } from '@app/shared/constants/window-geometry';
import { WINDOW_IDS, type WindowId } from '@app/shared/constants/windows';

/**
 * 浅色单主题窗口首帧底色与 Window Controls Overlay（WCO）配色真源（ADR-0010 / DESIGN.md §1.5 & §3.1）。
 *
 * 与 packages/renderer/src/styles/design-tokens.ts 的 PALETTE 严格同值（原生层读不到 CSS 变量，由单测双向守护）：
 * - home（主窗口）：统一外壳暖灰 `#F7F7F4`（`PALETTE.bgShell`），与顶栏、侧栏、底栏及 WCO 覆盖区无缝同色；
 * - card（翻译卡片）/ updater（更新与关于窗口）：内浮纸面 `#FCFCFA`（`PALETTE.bgCanvas`），消除启动白闪；
 * - WCO symbolColor：一级主墨 `#232221`（`PALETTE.textPrimary`）。
 *
 * 平台契约（Electron electron.d.ts）：
 * - 构造项 titleBarOverlay 的 color/symbolColor 标注 @platform win32,linux；
 *   macOS 传 boolean true，仅用于启用 WCO JS API 与 CSS env(titlebar-area-*)。
 */

const HOME_SHELL_BG = '#F7F7F4';
const PAPER_CANVAS_BG = '#FCFCFA';
const TITLEBAR_SYMBOL_COLOR = '#232221';

export const WINDOW_BACKGROUND_COLORS: Readonly<Record<WindowId, string>> = Object.freeze({
  [WINDOW_IDS.HOME]: HOME_SHELL_BG,
  [WINDOW_IDS.CARD]: PAPER_CANVAS_BG,
  [WINDOW_IDS.UPDATER]: PAPER_CANVAS_BG,
});

/**
 * 各窗口首帧底色（BrowserWindow.backgroundColor）：
 * - 主窗口对齐统一外壳暖灰 `#F7F7F4`
 * - 翻译卡片与更新/关于窗口对齐内浮纸面 `#FCFCFA`
 */
export function getWindowBackgroundColor(windowId: WindowId = WINDOW_IDS.HOME): string {
  return WINDOW_BACKGROUND_COLORS[windowId];
}

/**
 * Windows 原生标题栏覆盖区配色与高度：与主窗口 `46px` 统一外壳顶栏（`#F7F7F4`）及 `#232221` 一级主墨同值对齐。
 */
export function getTitleBarOverlayOptions(): {
  color: string;
  symbolColor: string;
  height: number;
} {
  return {
    color: HOME_SHELL_BG,
    symbolColor: TITLEBAR_SYMBOL_COLOR,
    height: HOME_HEADER_HEIGHT,
  };
}
