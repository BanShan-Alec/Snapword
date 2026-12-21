import { z } from 'zod';
import { PAGE_TRANSLATION_HISTORY_MAX_ITEMS } from '../constants/extension-persistence';
import { openExternalInputSchema } from './shell';

export const pageTranslationHistoryStatusSchema = z.enum([
  'running',
  'ok',
  'partial',
  'aborted',
  'limit-reached',
]);
export type PageTranslationHistoryStatus = z.infer<typeof pageTranslationHistoryStatusSchema>;

export const pageTranslationHistoryItemSchema = z.object({
  recordId: z.string().min(1),
  url: z.string(),
  title: z.string(),
  chars: z.number().int().nonnegative(),
  segments: z.number().int().nonnegative(),
  estimatedTokens: z.number().int().nonnegative(),
  cacheHits: z.number().int().nonnegative(),
  status: pageTranslationHistoryStatusSchema,
  triggerCount: z.number().int().positive(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type PageTranslationHistoryItem = z.infer<typeof pageTranslationHistoryItemSchema>;

export const listPageTranslationHistoryInputSchema = z.object({
  limit: z.number().int().min(1).max(PAGE_TRANSLATION_HISTORY_MAX_ITEMS).optional(),
  offset: z.number().int().min(0).optional(),
});
export type ListPageTranslationHistoryInput = z.infer<typeof listPageTranslationHistoryInputSchema>;

export interface ListPageTranslationHistoryResult {
  items: PageTranslationHistoryItem[];
  total: number;
  maxItems: number;
}

/**
 * 打开网页翻译记录的来源页面（只读导航）入参。
 *
 * 与 shell 外链同一协议约束（只认 http/https），不另立一套正则；
 * origin 白名单只约束 `shell.openExternal`，来源页面站点不受控故不在白名单内。
 */
export const openPageTranslationSourceInputSchema = openExternalInputSchema;
export type OpenPageTranslationSourceInput = z.infer<typeof openPageTranslationSourceInputSchema>;
