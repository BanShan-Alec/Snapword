import { splitTextIntoSegments } from './translatable-text';

/**
 * 请求分段聚合（B-04 §9.1 / §9.2）。
 *
 * 把按文档顺序排列的正文块聚合成不超过 `maxChars` 的请求分段：相邻块拼接后仍在上限内
 * 就合并成一个请求（减少请求数与并发压力），超长块按 B-04 §9.1 的顺序切分。
 * 聚合只用空行拼接，不引入任何自造标记（B-04 §9.1「不做 marker 批处理」）。
 */

export interface RequestSegmentPlan {
  /** 发给主进程的文本：组内各块以空行拼接，或超长块切分后的单段。 */
  text: string;
  /** 该请求覆盖的块索引（按原文档顺序升序）。 */
  blockIndexes: number[];
  /** 与 `blockIndexes` 一一对应的各块原文。 */
  blockTexts: string[];
}

const BLOCK_SEPARATOR = '\n\n';
const BLANK_LINE_PATTERN = /\n(?:[ \t]*\n)+/;

export function buildRequestSegments(
  blockTexts: readonly string[],
  maxChars: number,
): RequestSegmentPlan[] {
  const plans: RequestSegmentPlan[] = [];

  let groupTexts: string[] = [];
  let groupIndexes: number[] = [];
  let groupLength = 0;

  const flush = (): void => {
    if (groupTexts.length === 0) return;
    plans.push({
      text: groupTexts.join(BLOCK_SEPARATOR),
      blockIndexes: [...groupIndexes],
      blockTexts: [...groupTexts],
    });
    groupTexts = [];
    groupIndexes = [];
    groupLength = 0;
  };

  for (const [index, rawText] of blockTexts.entries()) {
    const text = rawText.trim();
    if (!text) continue;

    // 超长块不参与聚合：先结清当前组，再按契约顺序切成多个单块分段
    if (text.length > maxChars) {
      flush();
      for (const segment of splitTextIntoSegments(text, maxChars)) {
        plans.push({ text: segment, blockIndexes: [index], blockTexts: [text] });
      }
      continue;
    }

    const separatorLength = groupTexts.length > 0 ? BLOCK_SEPARATOR.length : 0;
    if (groupLength + separatorLength + text.length > maxChars) flush();

    groupTexts.push(text);
    groupIndexes.push(index);
    groupLength += (groupTexts.length > 1 ? BLOCK_SEPARATOR.length : 0) + text.length;
  }

  flush();
  return plans;
}

/**
 * 把一个聚合请求的译文按空行切回各块。
 *
 * 切出段数多于块数时多余部分并入最后一块；少于块数时按序填充、剩余块留空
 * （调用方据此把该块标为可重试失败，下次单独重发该块）。
 */
export function distributeTranslatedText(text: string, blockCount: number): string[] {
  if (blockCount <= 0) return [];
  if (blockCount === 1) return [text];

  const pieces = text
    .split(BLANK_LINE_PATTERN)
    .map((piece) => piece.trim())
    .filter((piece) => piece.length > 0);

  if (pieces.length === 0) return Array.from({ length: blockCount }, () => '');

  const distributed: string[] = [];
  for (let index = 0; index < blockCount; index += 1) {
    if (index === blockCount - 1) {
      const rest = pieces.slice(index);
      distributed.push(rest.length > 0 ? rest.join(BLOCK_SEPARATOR) : '');
      continue;
    }
    distributed.push(pieces[index] ?? '');
  }
  return distributed;
}
