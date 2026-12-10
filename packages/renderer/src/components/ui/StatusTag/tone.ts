/**
 * 语义状态胶囊的 tone → 令牌映射（DESIGN.md §3.4 / §7）。
 *
 * 五档语义严格对应 success / warning / danger / info / neutral，
 * 每档固定「柔彩浅底 + 浅边 + 深阶文字 + 可选圆点」，业务侧不得自带颜色类。
 */
export type StatusTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

export interface StatusToneTokens {
  /** 柔彩浅底 */
  bg: string;
  /** 浅边 */
  border: string;
  /** 深阶文字（浅底上对比度 >= 4.5:1） */
  text: string;
  /** 纯状态圆点（按需可选） */
  dot: string;
}

export const STATUS_TONE_TOKENS: Readonly<Record<StatusTone, StatusToneTokens>> = Object.freeze({
  success: {
    bg: 'bg-success-soft',
    border: 'border-success-border',
    text: 'text-success-text',
    dot: 'bg-success-icon',
  },
  warning: {
    bg: 'bg-warning-soft',
    border: 'border-warning-border',
    text: 'text-warning-text',
    dot: 'bg-warning-icon',
  },
  danger: {
    bg: 'bg-danger-soft',
    border: 'border-danger-border',
    text: 'text-danger-text',
    dot: 'bg-danger',
  },
  info: {
    bg: 'bg-info-soft',
    border: 'border-info-border',
    text: 'text-info-text',
    dot: 'bg-primary',
  },
  neutral: {
    bg: 'bg-background-sunken',
    border: 'border-border-accent',
    text: 'text-foreground-secondary',
    dot: 'bg-foreground-muted',
  },
});

/**
 * 胶囊基类：全圆角 + 零隐性外边距（不继承 antd Tag 的 `margin-inline-end`），
 * 间距交给父级 `gap`，这样状态标签在任何 flex 行里都不会多出 8px 鬼影间隙。
 */
export const STATUS_TAG_BASE_CLASS =
  'm-0 inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium leading-none whitespace-nowrap';

/** 组合胶囊最终类名：基类 + 当前档位三件套 */
export function statusTagClass(tone: StatusTone): string {
  const tokens = STATUS_TONE_TOKENS[tone];
  return [STATUS_TAG_BASE_CLASS, tokens.bg, tokens.border, tokens.text].join(' ');
}

/** 状态圆点按需可选：默认不带，显式传入 `dot` 才渲染 */
export function shouldRenderDot(dot?: boolean): boolean {
  return dot === true;
}
