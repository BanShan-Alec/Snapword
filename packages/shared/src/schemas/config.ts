import { z } from 'zod';
import {
  DEFAULT_JUDGE_PROVIDER,
  DEFAULT_LANGUAGE,
  DEFAULT_PERSONA_ID,
  DEFAULT_THEME_MODE,
  DEFAULT_WORD_LOOKUP_MODE,
  JUDGE_PROVIDERS,
  LANGUAGE_MODES,
  THEME_MODES,
  WORD_LOOKUP_MODES,
} from '../constants/preferences';

export const secretKeySourceSchema = z.enum(['saved', 'env', 'unset']);
export type SecretKeySource = z.infer<typeof secretKeySourceSchema>;

export const secretKeyStatusSchema = z.object({
  configured: z.boolean().default(false),
  masked: z.string().default(''),
  source: secretKeySourceSchema.default('unset'),
});
export type SecretKeyStatus = z.infer<typeof secretKeyStatusSchema>;

export const configBaseSchema = z.object({
  theme: z.enum(THEME_MODES),
  minimizeToTray: z.boolean(),
  closeBehaviorConfirmed: z.boolean(),
  language: z.enum(LANGUAGE_MODES),
  autoCheckUpdate: z.boolean(),
  wordLookupMode: z.enum(WORD_LOOKUP_MODES),
  apiBaseUrl: z.string().max(500),
  apiModel: z.string().max(200),
  apiTemperature: z.number().min(0).max(2),
  apiTimeoutMs: z.number().int().min(1000).max(120000),
  judgeProvider: z.enum(JUDGE_PROVIDERS),
  judgeBaseUrl: z.string().max(500),
  judgeModel: z.string().max(200),
  defaultPersonaId: z.string().min(1).max(64),
  apiKeyStatus: secretKeyStatusSchema,
  judgeKeyStatus: secretKeyStatusSchema,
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
  apiBaseUrl: z.string().max(500).default(''),
  apiModel: z.string().max(200).default(''),
  apiTemperature: z.number().min(0).max(2).default(0),
  apiTimeoutMs: z.number().int().min(1000).max(120000).default(30000),
  judgeProvider: z.enum(JUDGE_PROVIDERS).default(DEFAULT_JUDGE_PROVIDER),
  judgeBaseUrl: z.string().max(500).default(''),
  judgeModel: z.string().max(200).default(''),
  defaultPersonaId: z.string().min(1).max(64).default(DEFAULT_PERSONA_ID),
  apiKeyStatus: secretKeyStatusSchema.default({
    configured: false,
    masked: '',
    source: 'unset',
  }),
  judgeKeyStatus: secretKeyStatusSchema.default({
    configured: false,
    masked: '',
    source: 'unset',
  }),
  serverCounter: z.number().int().default(0),
  autoLaunch: z.boolean().default(false),
  dotShowLogo: z.boolean().default(false),
  dotInverted: z.boolean().default(false),
  hotkey: z.string().default('Alt+W'),
});

export type AppConfig = z.infer<typeof configSchema>;

/**
 * 配置更新入参：
 * - 普通字段部分更新
 * - apiKey / judgeApiKey 为单向写入字段：undefined 表示保持原值，空串 '' 表示清除已保存密钥（回退环境变量）
 */
export const updateConfigInputSchema = configBaseSchema
  .omit({ apiKeyStatus: true, judgeKeyStatus: true })
  .partial()
  .extend({
    apiKey: z.string().max(512).optional(),
    judgeApiKey: z.string().max(512).optional(),
  });
export type UpdateConfigInput = z.infer<typeof updateConfigInputSchema>;

export const testConnectionInputSchema = z.object({
  target: z.enum(['primary', 'judge']),
  baseUrl: z.string().max(500).optional(),
  apiKey: z.string().max(512).optional(),
  model: z.string().max(200).optional(),
  judgeProvider: z.enum(JUDGE_PROVIDERS).optional(),
});
export type TestConnectionInput = z.infer<typeof testConnectionInputSchema>;

export interface TestConnectionResult {
  ok: boolean;
  latencyMs: number;
  message: string;
  resolvedModel?: string;
}

// 默认值单一来源：由 configSchema 各字段的 .default() 派生，勿在此手写字面量
export const DEFAULT_CONFIG: AppConfig = configSchema.parse({});
