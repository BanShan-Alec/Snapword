import { z } from 'zod';

/**
 * 端侧模型按需下载与管理业务域 Zod Schema（#108）
 */

export const localModelIdSchema = z
  .string()
  .trim()
  .min(1, '模型 ID 不能为空')
  .max(120, '模型 ID 长度超出上限');

export const downloadLocalModelInputSchema = z.object({
  modelId: localModelIdSchema,
});
export type DownloadLocalModelInput = z.infer<typeof downloadLocalModelInputSchema>;

export const cancelLocalModelDownloadInputSchema = z.object({
  modelId: localModelIdSchema,
});
export type CancelLocalModelDownloadInput = z.infer<typeof cancelLocalModelDownloadInputSchema>;

export const deleteLocalModelInputSchema = z.object({
  modelId: localModelIdSchema,
});
export type DeleteLocalModelInput = z.infer<typeof deleteLocalModelInputSchema>;

export const localModelDownloadPhaseSchema = z.enum([
  'downloading',
  'verifying',
  'completed',
  'cancelled',
  'error',
]);
export type LocalModelDownloadPhase = z.infer<typeof localModelDownloadPhaseSchema>;

export const localModelDownloadSourceSchema = z.enum(['primary', 'fallback']);
export type LocalModelDownloadSource = z.infer<typeof localModelDownloadSourceSchema>;

export const localModelProgressEventSchema = z.object({
  modelId: localModelIdSchema,
  phase: localModelDownloadPhaseSchema,
  source: localModelDownloadSourceSchema.optional(),
  percent: z.number().min(0).max(100),
  transferredBytes: z.number().nonnegative(),
  totalBytes: z.number().nonnegative(),
  bytesPerSecond: z.number().nonnegative(),
  error: z.string().optional(),
  errorCode: z.string().optional(),
});
export type LocalModelProgressEvent = z.infer<typeof localModelProgressEventSchema>;
