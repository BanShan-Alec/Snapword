/**
 * 命令面板纸感视觉解析器（Issue #77）：
 * 把「行/胶囊/图标框」的类名收敛成可单测的纯函数，供历史、命令、生词三个作用域列表共用，
 * 避免三处各写一套三元表达式后视觉漂移。
 *
 * 度量来源：DESIGN.md §7 与原型 `.cmd-row` / `.cmd-subpill` / `.cmd-scope-tab`；
 * 颜色一律走语义令牌（accent-soft = `bg-primary-light`，surface-subtle = `bg-background-sunken`）。
 */

/** 列表行基线：温和圆角（9px）+ 发丝边占位 + 仅颜色过渡（DESIGN.md §5 禁止 transition-all） */
export const PALETTE_ROW_BASE_CLASS =
  'no-drag group flex items-center gap-2.5 rounded-row border px-2.5 py-2 transition-[background-color,border-color] duration-150';

/** 激活态：底色更实（accent-soft）+ 强边，视觉权重明显高于悬停态 */
export const PALETTE_ROW_ACTIVE_CLASS = 'border-border-accent bg-primary-light';

/** 静息/悬停态：透明边占位，悬停只浮出浅凹槽底与发丝边 */
export const PALETTE_ROW_REST_CLASS =
  'border-transparent hover:border-split hover:bg-background-sunken';

/** 行图标框：28×28 凹槽底、无边框（票据要求去掉行内图标小方框边框） */
export const PALETTE_ICON_BOX_CLASS =
  'flex h-7 w-7 shrink-0 items-center justify-center rounded-control bg-shell';

/** 列表滚动容器：底部 20px mask 渐隐（滚动内容不被半透层压暗），不占常驻滚动条空槽 */
export const PALETTE_LIST_CLASS =
  'no-drag flex-1 min-h-0 overflow-y-auto px-2.5 pt-2 pb-7 palette-scroll-mask';

/** 分组头：12px/600 弱墨，紧凑上下内边距 */
export const PALETTE_GROUP_TITLE_CLASS =
  'px-2.5 pb-1 pt-2 text-xs font-semibold text-foreground-muted';

/** 右侧区渲染模式：有动作时元信息与动作原地互换 */
export type PaletteRowRightMode = 'meta' | 'actions';

/** 有动作按钮的行才需要互换；无动作行永远展示元信息 */
export function resolveRowRightMode(hasActions: boolean): PaletteRowRightMode {
  return hasActions ? 'actions' : 'meta';
}
/** 行容器最终类名：激活叠加实底强调，禁用只降透明度并禁点击 */
export function paletteRowStateClass(params: { isActive: boolean; isDisabled?: boolean }): string {
  const { isActive, isDisabled = false } = params;
  return [
    PALETTE_ROW_BASE_CLASS,
    isActive ? PALETTE_ROW_ACTIVE_CLASS : PALETTE_ROW_REST_CLASS,
    isDisabled ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer',
  ].join(' ');
}

/** 行标题：激活转深棕 accent-hover 并加重 */
export function paletteRowTitleClass(isActive: boolean): string {
  return [
    'truncate text-13',
    isActive ? 'text-primary-hover font-semibold' : 'text-foreground font-medium',
  ].join(' ');
}

/** 行描述：静息 muted，激活回到二级墨阶 */
export function paletteRowDescriptionClass(isActive: boolean): string {
  return [
    'truncate text-xs',
    isActive ? 'text-foreground-secondary' : 'text-foreground-muted',
  ].join(' ');
}

/** 图标框语义色：激活时图标随标题转深棕 */
export function paletteIconBoxClass(isActive: boolean): string {
  return [
    PALETTE_ICON_BOX_CLASS,
    isActive ? 'text-primary-hover' : 'text-foreground-secondary',
  ].join(' ');
}

/**
 * 右侧区类名：元信息与动作区占用同一位置，悬停/激活原地互换（display 切换，无残留留白）。
 * 无动作时元信息常驻，不参与互换。
 */
export function paletteRightGroupClass(params: {
  mode: PaletteRowRightMode;
  isActive: boolean;
  hasActions: boolean;
}): string {
  const { mode, isActive, hasActions } = params;
  // 无动作行由 resolveRowRightMode 统一裁决为 meta（常驻），不参与互换
  const effectiveMode = hasActions ? mode : resolveRowRightMode(false);
  if (effectiveMode === 'meta') {
    if (!hasActions) return 'flex shrink-0 items-center gap-1.5';
    return isActive
      ? 'hidden shrink-0 items-center gap-1.5'
      : 'flex shrink-0 items-center gap-1.5 group-hover:hidden';
  }
  return isActive
    ? 'flex shrink-0 items-center gap-1'
    : 'hidden shrink-0 items-center gap-1 group-hover:flex';
}

/** 筛选胶囊：全圆角 + 统一 24px 高（同排控件等高），激活走 accent-soft 底 + 强边 + 深棕字 */
export function paletteSubPillClass(isActive: boolean): string {
  return [
    'no-drag inline-flex h-6 items-center rounded-pill border px-2.5 text-xs cursor-pointer',
    'transition-[background-color,border-color,color] duration-150',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring',
    isActive
      ? 'border-border-accent bg-primary-light text-primary-hover font-semibold'
      : 'border-split bg-canvas text-foreground-secondary hover:border-border hover:text-foreground font-medium',
  ].join(' ');
}

/** 作用域标签：全圆角胶囊，激活带轻投影与深棕字 */
export function paletteScopeTabClass(isActive: boolean): string {
  return [
    'no-drag inline-flex h-7 items-center gap-1.5 rounded-pill border px-2.5 text-xs cursor-pointer',
    'transition-[background-color,color,border-color] duration-150',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring',
    isActive
      ? 'border-border-accent bg-canvas text-primary-hover font-semibold shadow-canvas'
      : 'border-transparent text-foreground-secondary hover:bg-canvas/70 hover:text-foreground font-medium',
  ].join(' ');
}

/** 前缀徽标（`>` / `#`）：等宽胶囊，激活换 accent-soft 底 */
export function paletteScopePrefixClass(isActive: boolean): string {
  return [
    'rounded-chip px-1 py-0.5 font-mono text-xs font-semibold leading-none',
    isActive ? 'bg-primary-light text-primary-hover' : 'bg-background-hover text-foreground-muted',
  ].join(' ');
}

/** 计数胶囊：弱墨胶囊底，激活换 accent-soft */
export function paletteScopeCountClass(isActive: boolean): string {
  return [
    'rounded-pill px-1.5 py-0.5 font-mono text-xs font-semibold leading-none tabular-nums',
    isActive ? 'bg-primary-light text-primary-hover' : 'bg-background-sunken text-foreground-muted',
  ].join(' ');
}

/** 开关行状态文字：激活且开启时转深棕，保证「已开启/已关闭」可读 */
export function paletteToggleStateClass(isActive: boolean, on: boolean): string {
  return [
    'text-xs font-semibold',
    isActive && on ? 'text-primary-hover' : 'text-foreground-muted',
  ].join(' ');
}
