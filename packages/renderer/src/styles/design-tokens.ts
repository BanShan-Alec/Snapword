/**
 * 全仓唯一色板与浅色单主题令牌真源（燕子编辑部 · 纸感版 v3，ADR-0010 / DESIGN.md §3）。
 *
 * 单向链路：
 * design-tokens.ts (PALETTE) → antd-theme.ts (ThemeConfig, cssVar.key='css-var-app')
 *   → index.css (:root 语义映射 --color-*) → Tailwind v4 (@theme inline)
 *
 * 工程纪律：
 * - 全仓仅本文件允许直接书写业务 hex 色值（verify-prebuild.ts 白名单）；
 * - 本期仅交付浅色单主题，不保留任何暗色槽位或主题切换垫片。
 */

/**
 * cssVar.key 会被 antd 原样用作类名（不是前缀）。
 * 类必须挂在 <html>：index.css 的 :root 语义别名要能解析 --ant-*。
 */
export const CSS_VAR_KEY = 'css-var-app';

/** 主字体：本地内置 Plus Jakarta Sans，中文回退系统无衬线字体 */
export const FONT_FAMILY_SANS =
  '"Plus Jakarta Sans", "Microsoft YaHei UI", "PingFang SC", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';

/** 功能等宽字体：本地内置 JetBrains Mono（仅用于 .code-token / .kbd / 版本号 / 耗时统计） */
export const FONT_FAMILY_MONO =
  '"JetBrains Mono", ui-monospace, SFMono-Regular, Consolas, monospace';

/** 离散标准字阶（px，守住 >= 12px 底线；DESIGN.md §2） */
export const FONT_SIZE_SCALE = Object.freeze({
  xs: 12,
  13: 13,
  sm: 14,
  base: 16,
  lg: 18,
  xl: 22,
  '2xl': 28,
} as const);

/**
 * 燕子编辑部 · 纸感版 v3 不可变浅色色板真源（DESIGN.md §3.1–§3.5）。
 */
export const PALETTE = Object.freeze({
  // 3.1 四阶纸感表面（外壳 → 内浮画布 → 纯白纸面）与中性化派生面
  bgStage: '#E7E5DF',
  bgShell: '#F7F7F4',
  bgCanvas: '#FCFCFA',
  bgPaper: '#FFFFFF',
  bgSunken: '#F3F2EE',
  bgHover: '#EDECE7',
  bgMark: '#ECEAE4',
  controlTrack: '#D6D3CD',
  split: 'rgba(20, 20, 19, 0.09)',
  border: 'rgba(20, 20, 19, 0.15)',
  borderAccent: '#E6E4DF',
  mask: 'rgba(20, 20, 19, 0.36)',

  // 3.2 三档暖墨 + 限用档位（一级主墨 2026-12-10 由 #141413 降一档至 #232221，字重不变）
  textPrimary: '#232221',
  textSecondary: '#57534E',
  textMuted: '#8A857E',
  textStrong: '#2A2927',
  textFaint: '#6F6A63',
  textOnPrimary: '#FFFFFF',

  // 3.3 品牌栗棕强调色与中性化派生
  primary: '#7D553B',
  primaryHover: '#66432D',
  primaryActive: '#583925',
  primaryBg: '#F3F2EE',
  primaryBorder: '#E6E4DF',
  /** 键盘焦点环：独立取值，不再复用一级主墨（对画布 >= 3:1） */
  focusRing: '#57534E',
  /** 纸面卡聚焦：边框加深 40%（2026-12-10 校准为 a2，原 32% 在实际界面里几乎看不出聚焦） */
  focusBorder: 'rgba(35, 34, 33, 0.4)',
  /** 纸面卡聚焦：3px 暖晕 12%（与 a2 边框配套） */
  focusHalo: 'rgba(35, 34, 33, 0.12)',

  // 3.4 四套校准语义辅助色（文字与浅底对比度均 >= 4.5:1）
  success: '#3E9B63',
  successText: '#236B42',
  successBg: '#ECF5EF',
  successBorder: '#C8E1D1',

  warning: '#C08A1E',
  warningText: '#855E12',
  warningBg: '#FAF1DC',
  warningBorder: '#E7D9AC',

  danger: '#AB2B3F',
  dangerHover: '#8F2436',
  dangerText: '#6B2A28',
  dangerBg: '#F5E6E3',
  dangerBgHover: '#EFDAD7',
  dangerBorder: '#E5C6C2',

  info: '#7D553B',
  infoText: '#66432D',
  infoBg: '#F3F2EE',
  infoBorder: '#E6E4DF',

  // 3.4 平台与微组件特例色
  sourceCaptureBg: '#EDF1F2',
  sourceCaptureText: '#3B5560',
  winCloseHover: '#D9453F',

  undoToastBg: '#141413',
  undoToastText: '#FFFFFF',
  undoToastCountdown: '#DDD5CA',
  undoToastBtnBg: 'rgba(125, 85, 59, 0.22)',

  dotStandardBg: '#F3E0BE',
  dotStandardBorder: 'rgba(125, 85, 59, 0.28)',
  dotInvertedBg: '#1F1E1C',
  dotInvertedBorder: 'rgba(255, 255, 255, 0.35)',
  dotDarkPreviewBg: '#181715',
  dotSolidBg: '#7D553B',

  // 2. 暖黑基准阴影（禁止冷绿/青黑阴影）
  shadowCanvas: '0 2px 10px rgba(20, 20, 19, 0.045)',
  shadowCard: '0 14px 36px rgba(20, 20, 19, 0.14), 0 2px 8px rgba(20, 20, 19, 0.07)',
  shadowPopover: '0 10px 28px rgba(20, 20, 19, 0.15), 0 2px 6px rgba(20, 20, 19, 0.06)',
  shadowModal: '0 22px 60px rgba(20, 20, 19, 0.13), 0 4px 16px rgba(20, 20, 19, 0.06)',
} as const);

/**
 * 同心圆角阶梯（px，DESIGN.md §2）：由外到内单调收窄，业务侧只允许使用这八档。
 * 与 index.css 的 @theme inline `--radius-*` 一一对应（chip/control/button/row/card/panel/window/pill）。
 */
export const RADIUS_SCALE = Object.freeze({
  chip: 5,
  control: 6,
  button: 8,
  row: 9,
  card: 10,
  panel: 12,
  window: 14,
  pill: 9999,
} as const);

/** 同排控件等高契约（px，DESIGN.md §2）：常规 MD 36 / 紧凑 SM 32，禁止同排混高 */
export const CONTROL_HEIGHTS = Object.freeze({
  regular: 36,
  compact: 32,
} as const);

/** 各窗口首帧底色契约（与主进程 titlebar-overlay.ts 同值，防止启动白闪） */
export const WINDOW_SURFACE_COLORS = Object.freeze({
  home: PALETTE.bgShell,
  card: PALETTE.bgCanvas,
  updater: PALETTE.bgCanvas,
} as const);

/**
 * 无法由 antd --ant-* 1:1 承接的纸感扩展变量，由本文件唯一色板真源在首帧挂载前直接注入 :root。
 */
export const SUPPLEMENTAL_CSS_VARS: Readonly<Record<string, string>> = Object.freeze({
  '--color-bg-stage': PALETTE.bgStage,
  '--color-bg-paper': PALETTE.bgPaper,
  '--color-bg-mark': PALETTE.bgMark,
  '--color-control-track': PALETTE.controlTrack,
  '--color-text-strong': PALETTE.textStrong,
  '--color-text-faint': PALETTE.textFaint,
  '--color-focus-ring': PALETTE.focusRing,
  '--color-focus-border': PALETTE.focusBorder,
  '--color-focus-halo': PALETTE.focusHalo,
  '--color-success-icon': PALETTE.success,
  '--color-warning-icon': PALETTE.warning,
  '--color-danger-text': PALETTE.dangerText,
  '--color-danger-soft-hover': PALETTE.dangerBgHover,
  '--color-source-capture-bg': PALETTE.sourceCaptureBg,
  '--color-source-capture-text': PALETTE.sourceCaptureText,
  '--color-win-close-hover': PALETTE.winCloseHover,
  '--color-undo-bg': PALETTE.undoToastBg,
  '--color-undo-text': PALETTE.undoToastText,
  '--color-undo-countdown': PALETTE.undoToastCountdown,
  '--color-undo-btn-bg': PALETTE.undoToastBtnBg,
  '--color-dot-standard-bg': PALETTE.dotStandardBg,
  '--color-dot-standard-border': PALETTE.dotStandardBorder,
  '--color-dot-inverted-bg': PALETTE.dotInvertedBg,
  '--color-dot-inverted-border': PALETTE.dotInvertedBorder,
  '--color-dot-dark-preview-bg': PALETTE.dotDarkPreviewBg,
  '--color-dot-solid-bg': PALETTE.dotSolidBg,
  '--shadow-card': PALETTE.shadowCard,
  '--shadow-modal': PALETTE.shadowModal,
});

/**
 * 挂载浅色单主题的 antd cssVar 作用域类与扩展语义变量（须早于 React 挂载执行）。
 */
export function applyLightTheme(): void {
  const root = document.documentElement;
  root.removeAttribute('data-theme');
  root.classList.add(CSS_VAR_KEY);
  for (const [name, value] of Object.entries(SUPPLEMENTAL_CSS_VARS)) {
    root.style.setProperty(name, value);
  }
}
