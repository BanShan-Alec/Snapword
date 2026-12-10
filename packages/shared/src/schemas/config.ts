import { z } from 'zod';
import {
  CLIPBOARD_FALLBACK_MODES,
  DEFAULT_CLIPBOARD_FALLBACK_MODE,
  DEFAULT_LANGUAGE,
  DEFAULT_PERSONA_ID,
  DEFAULT_THEME_MODE,
  DEFAULT_WORD_LOOKUP_MODE,
  LANGUAGE_MODES,
  THEME_MODES,
  WORD_LOOKUP_MODES,
} from '../constants/preferences';
import { modelProviderDtoSchema, modelRefSchema } from './model-providers';

/**
 * 场景指派容错解析：旧版平铺配置中 `judgeModel` / `primaryModel` 位曾存放字符串（如
 * 'jev-latest'），与新结构（ModelRef 对象）同名不同型。为满足 ADR-0013「旧字段静默忽略、
 * 不写迁移分支」，非对象旧形态统一降级为 null（未指派），合法对象形态仍走严格校验。
 */
const legacyTolerantModelRef = z.preprocess(
  (val) =>
    // 旧配置合法值仅为字符串；数组等异常对象形态（手动编辑或异常同步）也降级为 null，
    // 避免 safeParse 失败触发整配置重置
    val !== null && (typeof val !== 'object' || Array.isArray(val)) ? null : val,
  modelRefSchema.nullable(),
);

/**
 * 应用配置（ADR-0013 服务商池 + 场景指派结构）：
 * - `providers`：模型服务商池（每条附带脱敏 apiKeyStatus，永不含明文/密文）；
 * - `primaryModel`：主翻译模型指派（null = 未选择，触发远端翻译时引导配置）；
 * - `judgeModel`：阶段 2 语境决策模型指派（null = 跟随主翻译模型，默认）。
 * 旧版平铺字段（apiBaseUrl / apiModel / apiTemperature / apiTimeoutMs / judgeProvider /
 * judgeBaseUrl / judgeModel / apiKeyStatus / judgeKeyStatus）已彻底移除：
 * 旧配置文件残留的平铺字段由 Zod 默认 strip 静默忽略，不写历史迁移（ADR-0013 §4）。
 */
export const configBaseSchema = z.object({
  theme: z.enum(THEME_MODES),
  minimizeToTray: z.boolean(),
  closeBehaviorConfirmed: z.boolean(),
  language: z.enum(LANGUAGE_MODES),
  autoCheckUpdate: z.boolean(),
  wordLookupMode: z.enum(WORD_LOOKUP_MODES),
  providers: z.array(modelProviderDtoSchema),
  primaryModel: legacyTolerantModelRef,
  judgeModel: legacyTolerantModelRef,
  defaultPersonaId: z.string().min(1).max(64),
  serverCounter: z.number().int(),
  autoLaunch: z.boolean(),
  // 圆点外观（仅本机保存）：圆点内显示 Logo / 反色模式，默认关闭
  dotShowLogo: z.boolean(),
  dotInverted: z.boolean(),
  // 全局划词热键（accelerator 字符串，如 "Alt+W"）
  hotkey: z.string(),
  // 划词失效时的剪贴板兜底策略（预览确认 / 自动开译），仅本机保存
  clipboardFallbackMode: z.enum(CLIPBOARD_FALLBACK_MODES),
});

export const configSchema = z.object({
  theme: z.enum(THEME_MODES).default(DEFAULT_THEME_MODE),
  minimizeToTray: z.boolean().default(true),
  closeBehaviorConfirmed: z.boolean().default(false),
  language: z.enum(LANGUAGE_MODES).default(DEFAULT_LANGUAGE),
  autoCheckUpdate: z.boolean().default(true),
  wordLookupMode: z.enum(WORD_LOOKUP_MODES).default(DEFAULT_WORD_LOOKUP_MODE),
  providers: z.array(modelProviderDtoSchema).default([]),
  primaryModel: legacyTolerantModelRef.default(null),
  judgeModel: legacyTolerantModelRef.default(null),
  defaultPersonaId: z.string().min(1).max(64).default(DEFAULT_PERSONA_ID),
  serverCounter: z.number().int().default(0),
  autoLaunch: z.boolean().default(false),
  dotShowLogo: z.boolean().default(false),
  dotInverted: z.boolean().default(false),
  hotkey: z.string().default('Alt+W'),
  clipboardFallbackMode: z.enum(CLIPBOARD_FALLBACK_MODES).default(DEFAULT_CLIPBOARD_FALLBACK_MODE),
});

export type AppConfig = z.infer<typeof configSchema>;

export const updateConfigInputSchema = configBaseSchema
  .omit({ providers: true, primaryModel: true, judgeModel: true })
  .partial();
export type UpdateConfigInput = z.infer<typeof updateConfigInputSchema>;

/**
 * 连通性测试结果：
 * ok + 延迟毫秒数 + 友好错误信息 + 实际解析出的模型 ID。
 */
export interface TestConnectionResult {
  ok: boolean;
  latencyMs: number;
  message: string;
  resolvedModel?: string;
}

// 默认值单一来源：由 configSchema 各字段的 .default() 派生，勿在此手写字面量。
export const DEFAULT_CONFIG: AppConfig = configSchema.parse({});
