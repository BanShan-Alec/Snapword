/**
 * 页面 DOM 上由扩展写入的全部标记（属性名）单一真源。
 *
 * 关闭翻译时必须按这些标记对称清理：译文块、原文已译标记、注入的样式表、
 * 被撑开的祖先以及一次性提示。属性名集中在此，避免扫描器、插入器与回滚各写一份。
 */

import { composedClosest } from './composed-tree';

/** 译文块容器：紧随原文的独立兄弟节点。 */
export const TRANSLATION_ATTRIBUTE = 'data-snapword-translation';

/** 原文块已被翻译：再次触发时跳过，避免重复计费。 */
export const TRANSLATED_ATTRIBUTE = 'data-snapword-translated';

/** 注入到 document 或 Shadow Root 的译文样式表。 */
export const STYLE_ATTRIBUTE = 'data-snapword-style';

/** 触发失败时的一次性提示（自动消失，不是页面常驻 UI）。 */
export const NOTICE_ATTRIBUTE = 'data-snapword-notice';

/** 被撑开裁剪的祖先容器。 */
export const EXPANDED_ATTRIBUTE = 'data-snapword-expanded';

/** 译文块内的一个请求分段。 */
export const PART_ATTRIBUTE = 'data-snapword-part';

/** 分段状态：`error` 表示该段失败，其余为正常。 */
export const PART_STATUS_ATTRIBUTE = 'data-snapword-status';

/** 单段失败后的手动重试入口。 */
export const RETRY_ATTRIBUTE = 'data-snapword-retry';

/** 扩展自有节点（译文块及其占位、一次性提示、注入的样式表）的统一选择器。 */
const EXTENSION_OWNED_SELECTOR = [
  `[${TRANSLATION_ATTRIBUTE}]`,
  `[${NOTICE_ATTRIBUTE}]`,
  `[${STYLE_ATTRIBUTE}]`,
].join(', ');

/** 节点自身或其组合祖先是否属于扩展自有节点。 */
function isExtensionOwnedNode(node: Node): boolean {
  const element = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
  if (!element) return false;
  return composedClosest(element, EXTENSION_OWNED_SELECTOR) !== null;
}

/**
 * 动态正文重扫判据：只有页面自己的写入才需要重新扫描。
 *
 * 扩展自己插入译文块 / 占位、流式写文本、注入样式与提示都会产生 childList 变更，
 * 若不剔除就会自触发全量重扫（重复请求与重复占位）；因此按记录逐条判定：
 * target 落在扩展自有节点内，或本次增删的节点全部是扩展自有节点的记录一律丢弃。
 */
export function hasPageOwnedMutation(records: readonly MutationRecord[]): boolean {
  return records.some((record) => {
    if (isExtensionOwnedNode(record.target)) return false;
    const touched = [...Array.from(record.addedNodes), ...Array.from(record.removedNodes)];
    return touched.length === 0 || touched.some((node) => !isExtensionOwnedNode(node));
  });
}
