import { composedParent, ownerView } from './composed-tree';
import { EXPANDED_ATTRIBUTE } from './markers';

/**
 * 「撑开被截断祖先」：译文块插入前放开会裁切译文的祖先容器，关闭翻译时完整还原。
 *
 * 判据全部来自通用 CSS 语义，不含任何站点特化规则：
 * - 命中信号：行截断（`-webkit-line-clamp`）、限高（`max-height`）、溢出裁剪（`hidden` / `clip`）；
 * - 排除：可滚动容器（`auto` / `scroll` / `overlay`，本就有意裁剪并提供滚动）、
 *   固定 / 粘性定位（撑开会破坏悬浮层定位）、大型 flex/grid 布局容器（多子项布局壳，撑开会重排整页）、
 *   以及 `body` / `html`（页面级裁剪属于站点自身布局）。
 *
 * 还原以「撑开前的 style 属性原值」为准：原样写回或整体移除，因此与撑开前逐字符一致。
 */

/** 溢出值表示容器自身可滚动。 */
const SCROLLABLE_OVERFLOW = new Set(['auto', 'scroll', 'overlay']);

/** 溢出值表示内容被裁剪。 */
const CLIPPING_OVERFLOW = new Set(['hidden', 'clip']);

/** flex/grid 容器最多允许几个元素子节点才撑开：多子项即视为页面布局壳。 */
const MAX_EXPANDABLE_LAYOUT_CHILDREN = 1;

const LAYOUT_DISPLAYS = new Set(['flex', 'inline-flex', 'grid', 'inline-grid']);

const FIXED_POSITIONS = new Set(['fixed', 'sticky']);

const NO_MAX_HEIGHT = new Set(['', 'none']);

export interface ExpandedAncestor {
  element: HTMLElement;
  /** 撑开前的内联 style 属性原值；原本没有内联样式时为 null。 */
  originalStyle: string | null;
}

interface AncestorStyle {
  overflow: string;
  overflowX: string;
  overflowY: string;
  maxHeight: string;
  lineClamp: string;
  position: string;
  display: string;
}

function readStyle(element: Element, view: Window): AncestorStyle {
  const style = view.getComputedStyle(element);
  return {
    overflow: style.overflow,
    overflowX: style.overflowX,
    overflowY: style.overflowY,
    maxHeight: style.maxHeight,
    lineClamp: style.getPropertyValue('-webkit-line-clamp'),
    position: style.position,
    display: style.display,
  };
}

function isScrollable(style: AncestorStyle): boolean {
  return (
    SCROLLABLE_OVERFLOW.has(style.overflowX) ||
    SCROLLABLE_OVERFLOW.has(style.overflowY) ||
    SCROLLABLE_OVERFLOW.has(style.overflow)
  );
}

function clipsOverflow(style: AncestorStyle): boolean {
  return (
    CLIPPING_OVERFLOW.has(style.overflowX) ||
    CLIPPING_OVERFLOW.has(style.overflowY) ||
    CLIPPING_OVERFLOW.has(style.overflow)
  );
}

function limitsHeight(style: AncestorStyle): boolean {
  return !NO_MAX_HEIGHT.has(style.maxHeight);
}

function clampsLines(style: AncestorStyle): boolean {
  const lines = Number.parseInt(style.lineClamp, 10);
  return Number.isFinite(lines) && lines > 0;
}

/** 该祖先是否会裁切内容，且属于可以安全放开的那一类。 */
function shouldExpand(element: HTMLElement, style: AncestorStyle): boolean {
  if (FIXED_POSITIONS.has(style.position)) return false;
  if (isScrollable(style)) return false;
  if (
    LAYOUT_DISPLAYS.has(style.display) &&
    element.childElementCount > MAX_EXPANDABLE_LAYOUT_CHILDREN
  ) {
    return false;
  }
  return clipsOverflow(style) || limitsHeight(style) || clampsLines(style);
}

function releaseClipping(element: HTMLElement, style: AncestorStyle): void {
  if (clipsOverflow(style)) element.style.setProperty('overflow', 'visible');
  if (limitsHeight(style)) element.style.setProperty('max-height', 'none');
  if (clampsLines(style)) element.style.setProperty('-webkit-line-clamp', 'none');
}

/**
 * 自 element 的父节点起向上撑开所有会裁切译文的祖先，返回可还原记录。
 *
 * 已带撑开标记的祖先跳过：同一容器被多个段落命中时只记录一次原始样式。
 */
export function expandClippedAncestors(element: HTMLElement): ExpandedAncestor[] {
  const view = ownerView(element);
  if (!view) return [];

  const records: ExpandedAncestor[] = [];
  for (let node = composedParent(element); node; node = composedParent(node)) {
    if (node === view.document.body || node === view.document.documentElement) break;
    if (node.hasAttribute(EXPANDED_ATTRIBUTE)) continue;

    const style = readStyle(node, view);
    if (!shouldExpand(node as HTMLElement, style)) continue;

    const record: ExpandedAncestor = {
      element: node as HTMLElement,
      originalStyle: node.getAttribute('style'),
    };
    releaseClipping(record.element, style);
    record.element.setAttribute(EXPANDED_ATTRIBUTE, 'true');
    records.push(record);
  }
  return records;
}

/** 按撑开记录逐个还原内联样式并清除标记。 */
export function restoreExpandedAncestors(records: readonly ExpandedAncestor[]): void {
  for (const record of records) {
    if (record.originalStyle === null) {
      record.element.removeAttribute('style');
    } else {
      record.element.setAttribute('style', record.originalStyle);
    }
    record.element.removeAttribute(EXPANDED_ATTRIBUTE);
  }
}
