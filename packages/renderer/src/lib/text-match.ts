/**
 * 文本匹配键归一化（跨域层单一实现）。
 *
 * 「同一个词/句在两侧算不算相等」在术语去重、生词聚焦定位、语境义重复折叠里各写了一遍
 * `value.trim().normalize('NFC').toLowerCase()`；规则本身很轻，但漂移一次就是
 * 「设置的术语拦不住生词本里同形词」这类难查问题，所以只在这里维护。
 *
 * 用 NFC 而非 NFKC：等价字符（全角/半角字母数字）不做合并，避免把用户有意区分的
 * 形态（如全角标点的中文语境）悄悄当成同一串。
 */
export function normalizeMatchKey(value: string): string {
  return value.trim().normalize('NFC').toLowerCase();
}
