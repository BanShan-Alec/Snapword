/**
 * 命中词高亮切分（跨域层单一实现）。
 *
 * 翻译页「只读捕获原句」与生词本「语境原句」都要把命中词从句子中切出来单独着色，
 * 曾经是两份走不同算法的实现（`translation-workbench` 纯子串 `split`，
 * `vocabularyHelpers` 词边界正则 + `indexOf` 兜底），同一句话在两侧高亮出不同结果。
 * 现在收敛为这里的唯一实现，两侧只负责渲染：
 *
 * 1. **词边界优先**：`\b(词)\b` 全量匹配，`requests` 命中不会连带 `requested` 里的片段；
 * 2. **`indexOf` 兜底**：CJK、连字符词（`idempotent-key`）、屈折变化等无 `\b` 边界可言的
 *    情形退回首次子串命中，保证「能高亮」优先于「高亮得完美」；
 * 3. 首尾空白在入口裁掉（两侧原先由调用方或实现各自 `trim`，统一到此处）。
 */

/** 高亮切分片段：`highlighted` 为 true 的片段按强调色渲染 */
export interface HighlightSegment {
  text: string;
  highlighted: boolean;
}

/**
 * 按命中词切分句子（大小写不敏感）。
 *
 * @param sentence 待切分原句（首尾空白会被裁掉）
 * @param word 本次命中词（首尾空白会被裁掉）
 */
export function splitHighlightSegments(sentence: string, word: string): HighlightSegment[] {
  const cleanSentence = sentence.trim();
  const cleanWord = word.trim();
  if (!cleanSentence) return [];
  if (!cleanWord) return [{ text: cleanSentence, highlighted: false }];

  // 1. 词边界优先：一次扫描收集全部独立成词的命中
  const escaped = cleanWord.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const boundaryRegex = new RegExp(`\\b(${escaped})\\b`, 'gi');
  const segments: HighlightSegment[] = [];
  let lastIndex = 0;

  for (const match of cleanSentence.matchAll(boundaryRegex)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      segments.push({ text: cleanSentence.slice(lastIndex, idx), highlighted: false });
    }
    segments.push({ text: match[0], highlighted: true });
    lastIndex = idx + match[0].length;
  }

  if (segments.length > 0) {
    if (lastIndex < cleanSentence.length) {
      segments.push({ text: cleanSentence.slice(lastIndex), highlighted: false });
    }
    return segments;
  }

  // 2. indexOf 兜底：无词边界命中时退化为首次子串命中
  const fallbackIdx = cleanSentence.toLowerCase().indexOf(cleanWord.toLowerCase());
  if (fallbackIdx < 0) {
    return [{ text: cleanSentence, highlighted: false }];
  }

  const fallbackSegments: HighlightSegment[] = [];
  if (fallbackIdx > 0) {
    fallbackSegments.push({ text: cleanSentence.slice(0, fallbackIdx), highlighted: false });
  }
  fallbackSegments.push({
    text: cleanSentence.slice(fallbackIdx, fallbackIdx + cleanWord.length),
    highlighted: true,
  });
  if (fallbackIdx + cleanWord.length < cleanSentence.length) {
    fallbackSegments.push({
      text: cleanSentence.slice(fallbackIdx + cleanWord.length),
      highlighted: false,
    });
  }
  return fallbackSegments;
}
