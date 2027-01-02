/**
 * 正文候选块的纯文本判据与请求分段切分。
 *
 * 只做与 DOM 无关的判定；块级扫描、噪声容器跳过与译文插入由 content script 负责。
 * 分段上限的真源是 `@app/shared/schemas/extension-bridge` 的
 * `EXTENSION_BRIDGE_MAX_SEGMENT_CHARS`（B-13 §7.1），本文件不另定一份。
 *
 * 切分顺序严格按 B-04 §9.1 的跨端硬口径：**空行 → 句末标点 → 字符硬切**。
 * 因此这里不做空白归一（归一会抹掉「空行」这一档），归一只用于过滤判定。
 */

/** 少于该长度的片段视为无意义噪声（导航词、按钮文案等）。 */
const MIN_TRANSLATABLE_CHARS = 8;

const URL_ONLY_PATTERN = /^(?:https?:\/\/|www\.)\S+$/i;
const HAS_LETTER_PATTERN = /\p{L}/u;

/** 空行：换行后只含空白的一行（含连续多个空行）。 */
const BLANK_LINE_PATTERN = /\n(?:[ \t]*\n)+/;

/** 句末标点：英文 `.!?` 与中文 `。！？`，标点归属前一句。 */
const SENTENCE_PATTERN = /[^.!?。！？]+[.!?。！？]*\s*/g;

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

function splitByBlankLines(text: string): string[] {
  return text
    .split(BLANK_LINE_PATTERN)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph.length > 0);
}

function splitIntoSentences(paragraph: string): string[] {
  const matched = paragraph.match(SENTENCE_PATTERN) ?? [paragraph];
  const sentences = matched
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0);
  return sentences.length > 0 ? sentences : [paragraph];
}

/**
 * 把一段正文切成不超过 `maxChars` 的请求分段。
 *
 * 顺序为 空行 → 句末标点 → 字符硬切：能整段放下就整段放，放不下才降一档切分；
 * 任何一档都不产生空段，且每段都不超过 `maxChars`。
 */
export function splitTextIntoSegments(text: string, maxChars: number): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.length <= maxChars) return [trimmed];

  const segments: string[] = [];
  let current = '';

  const flush = (): void => {
    if (!current) return;
    segments.push(current);
    current = '';
  };

  /** 尝试把 piece 接到当前分段后面；接不下时返回 false，由调用方决定是否另起一段。 */
  const append = (piece: string, joiner: string): boolean => {
    const candidate = current ? `${current}${joiner}${piece}` : piece;
    if (candidate.length > maxChars) return false;
    current = candidate;
    return true;
  };

  for (const paragraph of splitByBlankLines(trimmed)) {
    if (paragraph.length <= maxChars) {
      if (!append(paragraph, '\n\n')) {
        flush();
        current = paragraph;
      }
      continue;
    }

    flush();
    for (const sentence of splitIntoSentences(paragraph)) {
      if (sentence.length <= maxChars) {
        if (!append(sentence, ' ')) {
          flush();
          current = sentence;
        }
        continue;
      }

      flush();
      let offset = 0;
      while (offset < sentence.length) {
        let end = Math.min(offset + maxChars, sentence.length);
        // 切点前的码元若是代理对的起点，把整个字符留给下一段。
        if ((sentence.codePointAt(end - 1) ?? 0) > 0xffff) end -= 1;
        if (end <= offset) throw new RangeError('maxChars 无法容纳一个完整字符');
        segments.push(sentence.slice(offset, end));
        offset = end;
      }
    }
  }

  flush();
  return segments;
}
