import { z } from 'zod';
import type { TranslationResult } from '../types/translate';
import { translationAbortReasonSchema } from './translate';

export const HISTORY_MAX_ITEMS = 500;

export const historySourceSchema = z.enum(['card', 'home']);
export type HistorySource = z.infer<typeof historySourceSchema>;

export const historyModeSchema = z.enum(['word', 'sentence']);
export type HistoryMode = z.infer<typeof historyModeSchema>;

/** 历史记录状态（spec #93）：完成 / 已终止；旧记录缺省视作 'completed' */
export const historyStatusSchema = z.enum(['completed', 'aborted']);
export type HistoryStatus = z.infer<typeof historyStatusSchema>;

/** 终止原因：与 translation.abort 入参同一枚举真源（app_quit 永不落库） */
export const historyAbortReasonSchema = translationAbortReasonSchema;
export type HistoryAbortReason = z.infer<typeof historyAbortReasonSchema>;

export const listHistoryInputSchema = z.object({
  /** 按记录 id（即发起翻译的 requestId）精确取单条，命中返回长度 0/1 的数组 */
  id: z.string().max(64).optional(),
  search: z.string().max(200).optional(),
  mode: historyModeSchema.optional(),
  source: historySourceSchema.optional(),
  personaId: z.string().max(64).optional(),
  limit: z.number().int().min(1).max(HISTORY_MAX_ITEMS).optional(),
  offset: z.number().int().min(0).optional(),
});
export type ListHistoryInput = z.infer<typeof listHistoryInputSchema>;

export const deleteHistoryInputSchema = z.object({
  id: z.string().min(1, '历史记录 ID 不能为空'),
});
export type DeleteHistoryInput = z.infer<typeof deleteHistoryInputSchema>;

export interface TranslationHistoryItem {
  id: string;
  timestamp: number;
  source: HistorySource;
  mode: HistoryMode;
  text: string;
  context?: string;
  personaId?: string | null;
  personaName?: string | null;
  createdAt?: string;
  result: TranslationResult;
  /** 缺省（旧数据）按 'completed' 解释 */
  status?: HistoryStatus;
  /** 仅 status==='aborted' 时有意义 */
  abortReason?: HistoryAbortReason | null;
}

export interface ListHistoryResult {
  items: TranslationHistoryItem[];
  total: number;
  maxItems: number;
}
