import { z } from 'zod';
import type { CardInputSource } from '../types/card';
import type { WordLookupPhase } from '../types/translate';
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
 *
 * spec #93：卡片关窗不再中止在途请求，改为携带 requestId + 已输出快照交接，
 * 主窗口据此无缝续接流式事件；旧的 `aborted` 交接态已废弃（strict 模式直接拒绝）。
 */
export const cardOpenInHomeInputSchema = z
  .object({
    text: z.string().optional(),
    context: z.string().optional(),
    mode: z.enum(['word', 'sentence']).optional(),
    wordResult: wordTranslationResultSchema.optional(),
    sentenceResult: sentenceTranslationResultSchema.optional(),
    /** 在途翻译请求 id：存在且 inFlight 时主窗口续接而非重新发起 */
    requestId: z.string().min(1).optional(),
    /** true = 交接瞬间请求仍在途，主窗口监听后续流式事件 */
    inFlight: z.boolean().optional(),
    /** 交接瞬间已累积的流式文本快照（避免主窗口等待下一个 chunk 才见字） */
    streamingText: z.string().optional(),
    // 枚举与 types/translate.ts 的 WordLookupPhase 编译期锚定，任一改造漏改即报错
    lookupPhase: z
      .enum([
        'idle',
        'local_ready',
        'decided',
        'fallback',
      ] as const satisfies readonly WordLookupPhase[])
      .optional(),
    // 枚举与 types/card.ts 的 CardInputSource 编译期锚定
    inputSource: z
      .enum(['selection', 'clipboard'] as const satisfies readonly CardInputSource[])
      .optional(),
  })
  .strict();
export type CardOpenInHomeInput = z.infer<typeof cardOpenInHomeInputSchema>;
