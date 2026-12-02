/**
 * 应用偏好契约（主题 / 语言枚举与默认值单一事实源）
 *
 * 同时服务：Zod 配置 schema、主进程 ConfigStore 默认值、渲染进程 store、
 * 设置界面选项与 i18n 引导。新增语言/主题只改这里。
 */

export const THEME_MODES = ['system', 'light', 'dark'] as const;
export type ThemeMode = (typeof THEME_MODES)[number];
export const DEFAULT_THEME_MODE: ThemeMode = 'system';

/** 解析 'system' 时使用的 OS 明暗偏好媒体查询 */
export const LIGHT_COLOR_SCHEME_QUERY = '(prefers-color-scheme: light)';

/** 实际拥有 catalog 的语种 */
export const SUPPORTED_LOCALES = ['zh-CN', 'en-US'] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

/** 界面语言偏好：'system' 跟随操作系统，其余为具体语种 */
export const LANGUAGE_MODES = ['system', ...SUPPORTED_LOCALES] as const;
export type LanguageMode = (typeof LANGUAGE_MODES)[number];

/** 默认语言偏好（中文优先；选 'system' 才跟随 OS） */
export const DEFAULT_LANGUAGE: LanguageMode = 'zh-CN';

/** 单词查词链路模式：两阶段本地词典+决策模型 / 传统纯大模型 */
export const WORD_LOOKUP_MODES = ['two-phase', 'legacy-llm'] as const;
export type WordLookupMode = (typeof WORD_LOOKUP_MODES)[number];
export const DEFAULT_WORD_LOOKUP_MODE: WordLookupMode = 'two-phase';

/** 阶段 2 语境决策模型提供方 */
export const JUDGE_PROVIDERS = ['typesafe', 'openai'] as const;
export type JudgeProviderMode = (typeof JUDGE_PROVIDERS)[number];
export const DEFAULT_JUDGE_PROVIDER: JudgeProviderMode = 'typesafe';

/** 系统内置保底角色（不可删除） */
export const DEFAULT_PERSONA_ID = 'sys-default';
export const DEFAULT_PERSONA_NAME = '通用技术';
export const DEFAULT_PERSONA_PROMPT = '精通计算机科学与主流软硬件开发的技术专家';

/** 可同步设置键（落盘于 vocab.db 的 setting 表） */
export const SYNCABLE_SETTING_KEYS = {
  UI_THEME: 'ui.theme',
  UI_LANGUAGE: 'ui.language',
  LOOKUP_MODE: 'lookup.mode',
  API_MODEL: 'api.model',
  API_TEMPERATURE: 'api.temperature',
  API_TIMEOUT_MS: 'api.timeoutMs',
  JUDGE_PROVIDER: 'judge.provider',
  JUDGE_MODEL: 'judge.model',
  PERSONA_DEFAULT_ID: 'persona.defaultId',
} as const;

/**
 * 把语言偏好解析成实际加载的 catalog 语种。
 * 只保留中英两套词条：中文系（zh-*）落到 zh-CN，其余系统语言落到 en-US；
 * 拿不到系统语言时回落默认值，避免设置页与主进程出现空态。
 */
export function resolveLocale(mode: LanguageMode, systemLocale: string): SupportedLocale {
  if (mode !== 'system') {
    return mode;
  }
  const normalized = systemLocale.toLowerCase();
  if (!normalized) {
    return 'zh-CN';
  }
  return normalized.startsWith('zh') ? 'zh-CN' : 'en-US';
}
