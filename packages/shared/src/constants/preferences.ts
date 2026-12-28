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

/**
 * 单次可翻译文本硬上限（字符）的**单一真源**。
 *
 * 共用方：`selectionPayloadSchema.text` / `translationInputSchema.text` 的 Zod `.max()`、
 * `captureConfigSchema.maxTextChars` 默认值、主进程剪贴板兜底评估
 * （`resolveSelectionDispatch` / `evaluateClipboardFallback`）、渲染层字数上限判定与提示文案。
 * 任何地方都**禁止**再手写 `20000` 字面量。
 */
export const MAX_TRANSLATABLE_CHARS = 20000;

/** 上述上限的千分位展示串（`20,000`）：仅用于面向用户的告警文案与日志，不参与数值判定 */
export const MAX_TRANSLATABLE_CHARS_LABEL = MAX_TRANSLATABLE_CHARS.toLocaleString('en-US');

/**
 * 划词失效（Alt+W 取词失败且非密码框）时的剪贴板兜底策略：
 * - `preview`：单次读取剪贴板并展示摘要，由用户确认后再翻译（默认）；
 * - `auto`：剪贴板文本通过英文占比与长度校验时直接开译。
 * 存根于本机 config.json，不参与跨设备同步。
 */
export const CLIPBOARD_FALLBACK_MODES = ['preview', 'auto'] as const;
export type ClipboardFallbackMode = (typeof CLIPBOARD_FALLBACK_MODES)[number];
export const DEFAULT_CLIPBOARD_FALLBACK_MODE: ClipboardFallbackMode = 'preview';

/** 自动开译防呆上限（字符）：超出即回落预览确认，避免整篇日志/代码盲发消耗额度 */
export const CLIPBOARD_AUTO_TRANSLATE_MAX_CHARS = 2000;

/** 卡片内剪贴板摘要预览的截断展示上限（字符） */
export const CLIPBOARD_PREVIEW_MAX_CHARS = 160;

/** 全局热键连按/长按节流窗口（毫秒），防止重复 UIA 探针与卡片刷新 */
export const HOTKEY_DEDUPE_WINDOW_MS = 300;

/** 本次运行内存 LRU 翻译结果缓存容量上限（仅进程内存，退出即清空） */
export const TRANSLATION_CACHE_MAX_ITEMS = 200;

/** 环境变量语境决策协议覆盖（SNAPWORD_JUDGE_PROVIDER）：typesafe / openai */
export const JUDGE_PROVIDERS = ['typesafe', 'openai'] as const;
export type JudgeProviderMode = (typeof JUDGE_PROVIDERS)[number];

/** 系统内置保底角色（不可删除） */
export const DEFAULT_PERSONA_ID = 'sys-default';
export const DEFAULT_PERSONA_NAME = '通用技术';
export const DEFAULT_PERSONA_PROMPT = '精通计算机科学与主流软硬件开发的技术专家';

/**
 * 可同步设置键（落盘于 vocab.db 的 setting 表）。
 * ADR-0013：模型服务商池与场景指派（providers/primaryModel/judgeModel）单归口本机
 * config.json，模型与高级参数键已全部移出同步白名单。
 */
export const SYNCABLE_SETTING_KEYS = {
  UI_THEME: 'ui.theme',
  UI_LANGUAGE: 'ui.language',
  LOOKUP_MODE: 'lookup.mode',
  PERSONA_DEFAULT_ID: 'persona.defaultId',
} as const;

/**
 * 把 URL query 等外部字符串收窄成合法的语言偏好；不合法值与缺省统一回落默认值。
 * 首帧语言引导（主进程写 query → 渲染层读 query）与配置读取共用同一枚举真源。
 */
export function parseLanguageMode(raw: string | null | undefined): LanguageMode {
  return (LANGUAGE_MODES as readonly string[]).includes(raw ?? '')
    ? (raw as LanguageMode)
    : DEFAULT_LANGUAGE;
}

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
