import { z } from 'zod';
import { MAX_TRANSLATABLE_CHARS, WORD_LOOKUP_MODES } from '../constants/preferences';
import { modelRefSchema } from './model-providers';

export const translationInputSchema = z.object({
  requestId: z.string().min(1).optional(),
  mode: z.enum(['word', 'sentence']),
  text: z
    .string()
    .min(1, '待翻译文本不能为空')
    .max(MAX_TRANSLATABLE_CHARS, '待翻译文本超出长度限制'),
  context: z.string().max(2000).optional(),
  persona: z.string().max(300).optional(),
  personaId: z.string().max(64).optional(),
  personaName: z.string().max(64).optional(),
  lookupMode: z.enum(WORD_LOOKUP_MODES).optional(),
  source: z.enum(['card', 'home']).optional(),
  /**
   * 场景级模型覆写（ADR-0013）：仅本次请求生效，覆盖主进程由场景指派
   * （primaryModel / judgeModel）解析出的目标模型，供「零调优」卡片上的一次性
   * 「换模重试」等即时体验使用；缺省时不覆写，走全局指派链路。
   */
  modelOverride: modelRefSchema.optional(),
  /**
   * 显式绕过在途合并与本次运行 LRU 缓存（spec #93）：用户主动「重译」/「重试」时置 true，
   * 强制发起新上游请求并在成功后覆盖缓存；缺省 false 即正常享受去重与缓存。
   */
  bypassCache: z.boolean().optional(),
});
export type TranslationInput = z.infer<typeof translationInputSchema>;

/**
 * 终止原因（spec #93）：窗口可发起的两种显式终止。应用彻底退出（app_quit）由主进程内部
 * 统一中止且不落库，不属于本枚举，也不允许由窗口入参传入。
 */
export const translationAbortReasonSchema = z.enum(['user_stopped', 'superseded']);
export type TranslationAbortReason = z.infer<typeof translationAbortReasonSchema>;

export const abortTranslationInputSchema = z.object({
  requestId: z.string().min(1, '请求 ID 不能为空'),
  /** 缺省由主进程按 'user_stopped' 处理（任意窗口「停止」按钮） */
  reason: translationAbortReasonSchema.optional(),
});
export type AbortTranslationInput = z.infer<typeof abortTranslationInputSchema>;

export const dictSenseSchema = z.object({
  pos: z.string().min(1),
  def: z.string().min(1),
});
export type DictSense = z.infer<typeof dictSenseSchema>;

export const dictEntrySchema = z.object({
  word: z.string().min(1),
  phoneticUs: z.string(),
  phoneticUk: z.string().optional(),
  senses: z.array(dictSenseSchema).min(1),
  lemma: z.string().optional(),
});
export type DictEntry = z.infer<typeof dictEntrySchema>;

export const wordSenseSchema = z.object({
  pos: z.string().min(1),
  def: z.string().min(1),
  example: z.string().optional(),
});
export type WordSense = z.infer<typeof wordSenseSchema>;

export const wordTranslationResultSchema = z.object({
  word: z.string().min(1),
  phonetic_us: z.string(),
  phonetic_uk: z.string().nullable(),
  context_sense: z.string().nullable(),
  context_snippet: z.string().nullable(),
  senses: z.array(wordSenseSchema).min(1).max(8),
  matched_index: z.number().int().nullable().optional(),
  source: z.enum(['local_dict', 'llm']).optional(),
  offline_context: z.boolean().optional(),
  judge_confidence: z.number().min(0).max(1).optional(),
  context_missing: z.boolean().optional(),
  example_missing: z.boolean().optional(),
});
export type WordTranslationResult = z.infer<typeof wordTranslationResultSchema>;

export const sentenceTranslationResultSchema = z.object({
  text: z.string(),
  untranslated: z.boolean().optional(),
  length_anomaly: z.boolean().optional(),
  placeholder_extra: z.boolean().optional(),
  placeholder_malformed: z.boolean().optional(),
  placeholder_mismatch: z.boolean().optional(),
});
export type SentenceTranslationResult = z.infer<typeof sentenceTranslationResultSchema>;

/**
 * 校验一段文本是否符合英文单词候选模式（单词或连字符复合词，且长度 <= 120）
 */
export function isWordCandidate(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.length > 0 && trimmed.length <= 120 && /^[a-zA-Z]+(?:-[a-zA-Z]+)*$/.test(trimmed);
}
