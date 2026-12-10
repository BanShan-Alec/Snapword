import { z } from 'zod';

/**
 * 词条长度上限（数据契约真源）。
 *
 * 渲染侧表单 `maxLength`、`src/lib/glossary.ts` 的草稿校验都以这里为准：
 * 只允许收紧或同步消息文案，不得在渲染侧另起一份字面量放宽限制。
 */
export const MAX_TERM_LENGTH = 200;
/** 词条固定译法长度上限（同上，真源在此） */
export const MAX_TERM_TRANSLATION_LENGTH = 500;

export const termMatchTypeSchema = z.enum(['exact', 'contains', 'regex']);
export type TermMatchType = z.infer<typeof termMatchTypeSchema>;

export const termActionSchema = z.enum(['keep', 'translate']);
export type TermAction = z.infer<typeof termActionSchema>;

export const saveTermInputSchema = z
  .object({
    id: z.number().int().positive().optional(),
    term: z
      .string()
      .trim()
      .min(1, '词条不能为空')
      .max(MAX_TERM_LENGTH, `词条最多 ${MAX_TERM_LENGTH} 个字符`),
    matchType: termMatchTypeSchema.default('exact'),
    action: termActionSchema,
    translation: z
      .string()
      .trim()
      .max(MAX_TERM_TRANSLATION_LENGTH, `译文最多 ${MAX_TERM_TRANSLATION_LENGTH} 个字符`)
      .nullable()
      .optional(),
    enabled: z.boolean().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.matchType === 'regex') {
      try {
        new RegExp(val.term);
      } catch (err) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['term'],
          message: `正则表达式无效: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    }

    if (val.action === 'translate') {
      if (!val.translation || val.translation.trim().length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['translation'],
          message: '固定译法必须填写译文',
        });
      }
    }
  });
export type SaveTermInput = z.infer<typeof saveTermInputSchema>;

export const toggleTermEnabledInputSchema = z.object({
  id: z.number().int().positive('术语 ID 无效'),
  enabled: z.boolean(),
});
export type ToggleTermEnabledInput = z.infer<typeof toggleTermEnabledInputSchema>;

export const deleteTermInputSchema = z.object({
  id: z.union([
    z.number().int().positive('术语 ID 无效'),
    z.array(z.number().int().positive('术语 ID 无效')).min(1, '至少选择一条术语'),
  ]),
});
export type DeleteTermInput = z.infer<typeof deleteTermInputSchema>;

export const undoDeleteTermInputSchema = z.object({
  batchId: z.string().min(1, '撤销批次 ID 不能为空'),
});
export type UndoDeleteTermInput = z.infer<typeof undoDeleteTermInputSchema>;

export interface TermDto {
  id: number;
  term: string;
  termNorm: string;
  matchType: TermMatchType;
  action: TermAction;
  translation: string | null;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
  rev: number;
  deletedAt: string | null;
  deletedBatch: string | null;
  originDevice: string;
}

export interface TermChangedEvent {
  action: 'save' | 'toggle' | 'delete' | 'undo';
  count: number;
  batchId?: string;
}
