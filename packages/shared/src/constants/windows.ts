export const WINDOW_IDS = {
  /** 原主窗口（更名定义）：dashboard / architecture 两个 tab 的宿主 */
  HOME: 'home',
  /** 自动更新窗口：changelog + 进度 + 操作 */
  UPDATER: 'updater',
  /** 翻译卡片窗口：置顶轻量级 420px 翻译结果展示 */
  CARD: 'card',
} as const;

export type WindowId = (typeof WINDOW_IDS)[keyof typeof WINDOW_IDS];

/**
 * 首帧主题键：窗口创建链把解析结果（'light' | 'dark'）经 URL query 传给 renderer，
 * 入口内联脚本消费它预置 data-theme。见 window 模块的 resolveNativeTheme。
 */
export const STARTUP_THEME_QUERY_KEY = 'theme';

/**
 * 首帧语言键：窗口创建链把持久化的语言偏好（LanguageMode）经 URL query 传给 renderer，
 * 入口在 React 挂载前读它加载对应语言包，避免首帧回落 Source-as-Key（中文）造成闪烁。
 */
export const STARTUP_LANGUAGE_QUERY_KEY = 'language';
