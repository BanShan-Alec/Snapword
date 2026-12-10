/**
 * 去重口径的文本归一化（spec #93 §5「归一化 text.trim()」唯一真源）。
 *
 * 主进程语义指纹（`buildTranslationDedupeKey`）与渲染层「是否同一任务」判据
 * （`shouldSupersedeActiveRequest`）必须同口径：两侧不一致会造出孤儿请求——卡片判为
 * 「同一任务」不中止旧请求，主进程指纹却不相等、不合并，旧请求继续在后台白跑。
 *
 * 只做 `trim()`：内部空白（空格 / 换行）不同视为不同文本，与语义指纹的既有粒度一致。
 */

export function normalizeDedupeText(value: string): string {
  return value.trim();
}

/** 两段文本在去重口径下是否等价 */
export function isSameDedupeText(a: string, b: string): boolean {
  return normalizeDedupeText(a) === normalizeDedupeText(b);
}
