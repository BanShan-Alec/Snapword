import { z } from 'zod';
import { MAX_TRANSLATABLE_CHARS } from '../constants/preferences';
import { SETTINGS_SECTION_IDS } from '../constants/settings';

/**
 * 深链动作契约（ADR-0018 / spec #153）：
 * - `translate`：仅填充主窗口翻译输入框并聚焦，严禁自动发起模型请求；
 * - `vocabulary`：导航至生词本页；
 * - `settings`：导航至设置页，可选白名单分组。
 *
 * 注：`snapword://` / `snapword://open` 仅唤起并聚焦主窗口，不派发深链事件。
 */
export const deepLinkTranslateActionSchema = z.object({
  type: z.literal('translate'),
  text: z.string().max(MAX_TRANSLATABLE_CHARS),
  truncated: z.boolean().optional(),
});

export const deepLinkVocabularyActionSchema = z.object({
  type: z.literal('vocabulary'),
});

export const deepLinkSettingsActionSchema = z.object({
  type: z.literal('settings'),
  section: z.enum(SETTINGS_SECTION_IDS).optional(),
});

export const deepLinkActionSchema = z.discriminatedUnion('type', [
  deepLinkTranslateActionSchema,
  deepLinkVocabularyActionSchema,
  deepLinkSettingsActionSchema,
]);

export type DeepLinkTranslateAction = z.infer<typeof deepLinkTranslateActionSchema>;
export type DeepLinkVocabularyAction = z.infer<typeof deepLinkVocabularyActionSchema>;
export type DeepLinkSettingsAction = z.infer<typeof deepLinkSettingsActionSchema>;
export type DeepLinkAction = z.infer<typeof deepLinkActionSchema>;
