import { z } from 'zod';
import { sentenceTranslationResultSchema, wordTranslationResultSchema } from './translate';

export const cardPinInputSchema = z.object({
  pin: z.boolean(),
});
export type CardPinInput = z.infer<typeof cardPinInputSchema>;

export const cardCopyInputSchema = z.object({
  text: z.string(),
});
export type CardCopyInput = z.infer<typeof cardCopyInputSchema>;

/**
 * 「在主窗口打开」携带的卡片快照：由卡片渲染层组装，经主进程转发至主窗口。
 * 字段全部可选（照搬 useTranslation 快照形态），但存在时逐字段校验，
 * 拒绝畸形结果结构流入主窗口状态机。
 */
export const cardOpenInHomeInputSchema = z
  .object({
    text: z.string().optional(),
    context: z.string().optional(),
    mode: z.enum(['word', 'sentence']).optional(),
    wordResult: wordTranslationResultSchema.optional(),
    sentenceResult: sentenceTranslationResultSchema.optional(),
    aborted: z.boolean().optional(),
  })
  .strict();
export type CardOpenInHomeInput = z.infer<typeof cardOpenInHomeInputSchema>;
