import { z } from 'zod';
import type { TranslationResult } from '../types/translate';

export const HISTORY_MAX_ITEMS = 500;

export const historySourceSchema = z.enum(['card', 'home']);
export type HistorySource = z.infer<typeof historySourceSchema>;

export const historyModeSchema = z.enum(['word', 'sentence']);
export type HistoryMode = z.infer<typeof historyModeSchema>;

export const listHistoryInputSchema = z.object({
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
}

export interface ListHistoryResult {
  items: TranslationHistoryItem[];
  total: number;
  maxItems: number;
}
