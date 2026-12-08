import { z } from 'zod';
import {
  DEFAULT_LANGUAGE,
  DEFAULT_PERSONA_ID,
  DEFAULT_THEME_MODE,
  DEFAULT_WORD_LOOKUP_MODE,
  JUDGE_PROVIDERS,
  LANGUAGE_MODES,
  THEME_MODES,
  WORD_LOOKUP_MODES,
} from '../constants/preferences';
import { modelProviderDtoSchema, modelRefSchema } from './model-providers';
import type { SecretKeyStatus } from './secret-key-status';

/** @deprecated 类型兼容垫片：从 v2 起请改由 `schemas/secret-key-status` 导入（#63/#64 迁移后移除）。 */
export type { SecretKeySource, SecretKeyStatus } from './secret-key-status';

/**
 * 场景指派容错解析：旧版平铺配置中 `judgeModel` / `primaryModel` 位曾存放字符串（如
 * 'jev-latest'），与新结构（ModelRef 对象）同名不同型。为满足 ADR-0011「旧字段静默忽略、
 * 不写迁移分支」，非对象旧形态统一降级为 null（未指派），合法对象形态仍走严格校验。
 */
const legacyTolerantModelRef = z.preprocess(
  (val) => (val !== null && typeof val !== 'object' ? null : val),
  modelRefSchema.nullable(),
);

/**
 * 应用配置（ADR-0011 服务商池 + 场景指派结构）：
 * - `providers`：模型服务商池（每条附带脱敏 apiKeyStatus，永不含明文/密文）；
 * - `primaryModel`：主翻译模型指派（null = 未选择，触发远端翻译时引导配置）；
 * - `judgeModel`：阶段 2 语境决策模型指派（null = 跟随主翻译模型，默认）。
 * 旧版平铺字段（apiBaseUrl / apiModel / apiTemperature / apiTimeoutMs / judgeProvider /
 * judgeBaseUrl / judgeModel / apiKeyStatus / judgeKeyStatus）已彻底移除：
 * 旧配置文件残留的平铺字段由 Zod 默认 strip 静默忽略，不写历史迁移（ADR-0011 §4）。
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
});

/**
 * ⚠️ 过渡期类型兼容视图（deprecated，仅服务于 #62 → #63/#64 两阶段迁移）：
 * 运行时层面旧平铺字段已被 configSchema 彻底剥离（parse 产物不含下列键，
 * DEFAULT_CONFIG 与落盘 config.json 均为新结构）；本接口仅以类型交叉的方式让
 * 尚未迁移的主进程 / 渲染层旧消费方（main/config.service、renderer/ModelConfigCard 等）
 * 在本 PR 后保持可编译，待 #63/#64 迁移完成后整体删除。
 * 迁移期间旧消费方读到的是 undefined，属预期中间态（功能迁移由后续工单完成）。
 */
export interface LegacyFlatConfigView {
  /** @deprecated 已由 providers[].baseUrl 取代 */
  apiBaseUrl: string;
  /** @deprecated 已由 primaryModel.modelId 取代 */
  apiModel: string;
  /** @deprecated ADR-0011 零高级调参：温度恒为 0 */
  apiTemperature: number;
  /** @deprecated ADR-0011 零高级调参：主翻译 30s / 决策 10s */
  apiTimeoutMs: number;
  /** @deprecated 已由 judgeModel.protocol 取代 */
  judgeProvider: (typeof JUDGE_PROVIDERS)[number];
  /** @deprecated 已由 providers[].baseUrl 取代 */
  judgeBaseUrl: string;
  /** @deprecated 已由 judgeModel: ModelRef | null 取代 */
  judgeModel: string;
  /** @deprecated 已由 providers[].apiKeyStatus 取代 */
  apiKeyStatus: SecretKeyStatus;
  /** @deprecated 已由 providers[].apiKeyStatus 取代 */
  judgeKeyStatus: SecretKeyStatus;
}

export type AppConfig = z.infer<typeof configSchema> & LegacyFlatConfigView;

/**
 * ⚠️ 过渡期类型兼容视图（deprecated）：旧平铺更新字段 + 双槽密钥单向写入字段。
 * 运行时 updateConfigInputSchema 已不再解析这些键（传入即被 Zod strip 静默丢弃，
 * apiKey/judgeApiKey 的密钥写入改走 config:provider:set-api-key 专用通道），
 * 此处仅保留类型形状供未迁移消费方编译，#63/#64 迁移后删除。
 */
export interface LegacyFlatUpdateInputView {
  /** @deprecated */
  apiBaseUrl?: string;
  /** @deprecated */
  apiModel?: string;
  /** @deprecated */
  apiTemperature?: number;
  /** @deprecated */
  apiTimeoutMs?: number;
  /** @deprecated */
  judgeProvider?: (typeof JUDGE_PROVIDERS)[number];
  /** @deprecated */
  judgeBaseUrl?: string;
  /** @deprecated */
  judgeModel?: string;
  /** @deprecated 密钥写入改走 config:provider:set-api-key 通道 */
  apiKey?: string;
  /** @deprecated 密钥写入改走 config:provider:set-api-key 通道 */
  judgeApiKey?: string;
}

/**
 * 配置更新入参（普通偏好字段部分更新）：
 * 服务商池维护（增/改/删、apiKey 单向写入/清除）与场景指派更新（primaryModel /
 * judgeModel）均走专用 IPC 通道，各自持有专用入参 Schema（见 schemas/model-providers.ts），
 * 不允许经本通道旁路更新，避免渲染层绕开级联回退与密钥联动逻辑。
 */
export const updateConfigInputSchema = configBaseSchema
  .omit({ providers: true, primaryModel: true, judgeModel: true })
  .partial();
export type UpdateConfigInput = z.infer<typeof updateConfigInputSchema> & LegacyFlatUpdateInputView;

/**
 * @deprecated 旧版双槽连通性测试入参（#63 迁移至 schemas/model-providers.ts 的
 * providerConnectivityTestInputSchema：面向 providerId 或草稿）。保留仅为让既有
 * 消费方（main/diagnostics、translation 服务与渲染层 useDiagnostics）在迁移期可编译。
 */
export const testConnectionInputSchema = z.object({
  target: z.enum(['primary', 'judge']),
  baseUrl: z.string().max(500).optional(),
  apiKey: z.string().max(512).optional(),
  model: z.string().max(200).optional(),
  judgeProvider: z.enum(JUDGE_PROVIDERS).optional(),
});
export type TestConnectionInput = z.infer<typeof testConnectionInputSchema>;

/**
 * 连通性测试结果（新 / 旧通道共用返回形态）：
 * ok + 延迟毫秒数 + 友好错误信息 + 实际解析出的模型 ID。
 */
export interface TestConnectionResult {
  ok: boolean;
  latencyMs: number;
  message: string;
  resolvedModel?: string;
}

// 默认值单一来源：由 configSchema 各字段的 .default() 派生，勿在此手写字面量。
// ⚠️ 过渡期（#63/#64 迁移前）：parse 产物为新结构，旧平铺字段仅存在于 LegacyFlatConfigView
// 类型垫片上（运行时为 undefined）；迁移完成后删除该断言。
export const DEFAULT_CONFIG: AppConfig = configSchema.parse({}) as AppConfig;
