import type { HistoryAbortReason, TranslationHistoryItem } from '@app/shared/schemas/history';

/**
 * 已终止记录无有效部分译文时的兜底摘要文案。
 *
 * 文案随语言切换，故由调用方（`.tsx`）以 `t` 宏注入；`lib/` 内不引入 lingui，
 * 只负责「哪条记录该用哪一条文案」的判别，保证侧栏与命令面板口径永远一致。
 */
export interface HistoryAbortPreviewText {
  /** `abortReason === 'superseded'`：因发起新翻译已终止 */
  superseded: string;
  /** `abortReason === 'user_stopped'`（旧记录缺省亦按此解释）：用户手动停止 */
  userStopped: string;
}

/** 终止原因归一：缺省（旧数据）按用户手动停止解释 */
export function normalizeHistoryAbortReason(
  reason: HistoryAbortReason | null | undefined,
): HistoryAbortReason {
  return reason ?? 'user_stopped';
}

/**
 * 翻译历史速览摘录（跨域层单一实现）。
 *
 * 侧栏「最近翻译」（`features/translation/components/RecentTranslations`）与命令面板
 * 「历史」作用域（`components/layout/CommandPalette/components/HistoryScopeList`）展示
 * 同一批 `TranslationHistoryItem`，历史上各写一份摘取函数：一份丢了词性、一份按
 * `item.mode` 与 `item.result.mode` 双重校验。现在统一到这里，口径如下：
 *
 * - 句子记录取译文本体（首尾裁剪）；
 * - 词条记录优先语境义，其次首条词典义并保留「词性 + 释义」，让速览行自解释；
 * - 一律以 `item.result.mode` 为判别式（payload 真源），空结果退化为空串；
 * - 已终止记录（spec #93）可能只落库原文与空结果（`senses: []` / 空串译文），
 *   此时回退展示终止原因摘要，避免列表出现空白行；传入 `abortText` 才产出文案。
 */
export function formatHistoryPreview(
  item: TranslationHistoryItem,
  abortText?: HistoryAbortPreviewText,
): string {
  const preview = renderResultPreview(item);
  if (preview) return preview;
  if (item.status !== 'aborted' || !abortText) return '';
  return normalizeHistoryAbortReason(item.abortReason) === 'superseded'
    ? abortText.superseded
    : abortText.userStopped;
}

/** 结果载荷摘录：句子取译文、词条优先语境义再退首条词典义 */
function renderResultPreview(item: TranslationHistoryItem): string {
  if (item.result.mode === 'sentence') {
    return item.result.data.text.trim();
  }

  const contextSense = item.result.data.context_sense?.trim();
  if (contextSense) return contextSense;

  const firstSense = item.result.data.senses[0];
  if (!firstSense) return '';
  const def = firstSense.def.trim();
  const pos = firstSense.pos?.trim();
  return pos ? `${pos} ${def}` : def;
}
