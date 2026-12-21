/**
 * 正文候选块的纯文本判据与请求分段切分。
 *
 * 只做与 DOM 无关的判定；块级扫描、噪声容器跳过与译文插入由 content script 负责。
 * 分段上限的真源是 `@app/shared/schemas/extension-bridge` 的
 * `EXTENSION_BRIDGE_MAX_SEGMENT_CHARS`（B-13 §7.1），本文件不另定一份。
 */

/** 少于该长度的片段视为无意义噪声（导航词、按钮文案等）。 */
const MIN_TRANSLATABLE_CHARS = 8;

const URL_ONLY_PATTERN = /^(?:https?:\/\/|www\.)\S+$/i;
const HAS_LETTER_PATTERN = /\p{L}/u;

function normalize(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** 该文本是否值得送去翻译：过滤空白、纯数字/符号、纯 URL 与过短片段。 */
export function shouldTranslateText(text: string): boolean {
  const normalized = normalize(text);
  if (normalized.length < MIN_TRANSLATABLE_CHARS) return false;
  if (URL_ONLY_PATTERN.test(normalized)) return false;
  return HAS_LETTER_PATTERN.test(normalized);
}

/**
 * 把一段正文切成不超过 `maxChars` 的请求分段。
 *
 * 优先在词边界切分；单个词本身超限时才硬切，且不产生空段。
 * 空白先归一为单空格，因此分段之间不保留原始换行。
 */
export function splitTextIntoSegments(text: string, maxChars: number): string[] {
  const normalized = normalize(text);
  if (!normalized) return [];
  if (normalized.length <= maxChars) return [normalized];

  const segments: string[] = [];
  let current = '';

  for (const word of normalized.split(' ')) {
    if (word.length > maxChars) {
      if (current) {
        segments.push(current);
        current = '';
      }
      for (let offset = 0; offset < word.length; offset += maxChars) {
        segments.push(word.slice(offset, offset + maxChars));
      }
      continue;
    }

    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
      continue;
    }
    segments.push(current);
    current = word;
  }

  if (current) segments.push(current);
  return segments;
}
