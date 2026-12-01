import { z } from 'zod';
import {
  DEFAULT_LANGUAGE,
  DEFAULT_THEME_MODE,
  LANGUAGE_MODES,
  THEME_MODES,
} from '../constants/preferences';

export const configBaseSchema = z.object({
  theme: z.enum(THEME_MODES),
  minimizeToTray: z.boolean(),
  closeBehaviorConfirmed: z.boolean(),
  language: z.enum(LANGUAGE_MODES),
  autoCheckUpdate: z.boolean(),
  serverCounter: z.number().int(),
  autoLaunch: z.boolean(),
  // 圆点外观（仅本机保存）：圆点内显示 Logo / 反色模式，默认关闭
  dotShowLogo: z.boolean(),
  dotInverted: z.boolean(),
  // 翻译接口（用户配置）：接口地址 / 模型名（明文）+ API Key 密文（safeStorage 加密）
  apiBaseUrl: z.string(),
  apiModel: z.string(),
  apiKeyCipher: z.string(),
  // 全局划词热键（accelerator 字符串，如 "Alt+W"）
  hotkey: z.string(),
});

export const configSchema = z.object({
  theme: z.enum(THEME_MODES).default(DEFAULT_THEME_MODE),
  minimizeToTray: z.boolean().default(true),
  closeBehaviorConfirmed: z.boolean().default(false),
  language: z.enum(LANGUAGE_MODES).default(DEFAULT_LANGUAGE),
  autoCheckUpdate: z.boolean().default(true),
  serverCounter: z.number().int().default(0),
  autoLaunch: z.boolean().default(false),
  dotShowLogo: z.boolean().default(false),
  dotInverted: z.boolean().default(false),
  apiBaseUrl: z.string().default(''),
  apiModel: z.string().default(''),
  apiKeyCipher: z.string().default(''),
  hotkey: z.string().default('Alt+W'),
});

export type AppConfig = z.infer<typeof configSchema>;

export const updateConfigInputSchema = configBaseSchema.partial();
export type UpdateConfigInput = z.infer<typeof updateConfigInputSchema>;

// 设置翻译接口 API Key（明文入参，主进程加密后落盘；不回传渲染层）
export const setApiKeyInputSchema = z.object({
  apiKey: z.string().min(1, 'API Key 不能为空').max(4000, 'API Key 过长'),
});
export type SetApiKeyInput = z.infer<typeof setApiKeyInputSchema>;

// 翻译接口连通测试入参（可携带未保存的表单值先测后存）
export const translationTestConnectionInputSchema = z.object({
  apiBaseUrl: z.string().max(2000).optional(),
  apiModel: z.string().max(200).optional(),
  apiKey: z.string().max(4000).optional(),
});
export type TranslationTestConnectionInput = z.infer<typeof translationTestConnectionInputSchema>;

// 默认值单一来源：由 configSchema 各字段的 .default() 派生，勿在此手写字面量
export const DEFAULT_CONFIG: AppConfig = configSchema.parse({});
