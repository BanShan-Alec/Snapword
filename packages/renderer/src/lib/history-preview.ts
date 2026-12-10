import type { TranslationHistoryItem } from '@app/shared/schemas/history';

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
 * - 一律以 `item.result.mode` 为判别式（payload 真源），空结果退化为空串。
 */
export function formatHistoryPreview(item: TranslationHistoryItem): string {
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
