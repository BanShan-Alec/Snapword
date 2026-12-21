import { composedClosest, composedParent, ownerView } from './composed-tree';
import { TRANSLATED_ATTRIBUTE, TRANSLATION_ATTRIBUTE } from './markers';
import { shouldTranslateText } from './translatable-text';

/**
 * 正文候选块扫描：零站点特化规则表的通用段落提取。
 *
 * 只按通用语义标签找候选块，再用与页面无关的判据过滤噪声；
 * 不维护任何按域名硬编码的选择器表（ADR-0014 备选方案 D 已否决）。
 * 同源 iframe 由 MV3 `all_frames` 每 frame 一份脚本各自扫描，本文件不跨 frame 遍历。
 */

/** 通用块级候选。 */
const BLOCK_SELECTOR =
  'p, li, h1, h2, h3, h4, h5, h6, blockquote, figcaption, td, th, dd, dt, summary';

/** 噪声容器：代码、脚本、样式、可编辑区域与扩展自己注入的节点一律不翻。 */
const SKIP_ANCESTOR_SELECTOR = [
  'pre',
  'code',
  'script',
  'style',
  'noscript',
  'textarea',
  'svg',
  // contenteditable 的真值写法不只 true / 空串（还有 plaintext-only 等，且大小写不敏感），
  // 按「属性存在且值不为 false」判定，避免可编辑区被误翻
  '[contenteditable]:not([contenteditable="false" i])',
  `[${TRANSLATION_ATTRIBUTE}]`,
].join(', ');

/** 文本全部落在这些元素内的段落视为代码片段，不翻译。 */
const CODE_LIKE_SELECTOR = 'pre, code, kbd, samp, var';

/** 元素自身或任一组合祖先不可见时视为隐藏节点。 */
function isHidden(element: Element, view: Window): boolean {
  for (let node: Element | null = element; node; node = composedParent(node)) {
    if (node.hasAttribute('hidden')) return true;
    if (node.getAttribute('aria-hidden') === 'true') return true;
    const style = view.getComputedStyle(node);
    if (style.display === 'none') return true;
    if (style.visibility === 'hidden' || style.visibility === 'collapse') return true;
  }
  return false;
}

/** 段落里代码类元素之外的文本是否还值得翻译（整段都是代码时为 false）。 */
function hasTextOutsideCode(element: HTMLElement): boolean {
  const clone = element.cloneNode(true) as HTMLElement;
  for (const code of clone.querySelectorAll(CODE_LIKE_SELECTOR)) code.remove();
  return shouldTranslateText(clone.textContent ?? '');
}

function isTranslatableBlock(element: HTMLElement, view: Window): boolean {
  // 已有译文块的段落不重复翻译：再次触发时跳过，避免重复计费
  if (element.hasAttribute(TRANSLATED_ATTRIBUTE)) return false;
  if (element.querySelector(`[${TRANSLATION_ATTRIBUTE}]`)) return false;
  if (composedClosest(element, SKIP_ANCESTOR_SELECTOR)) return false;
  // 只翻最内层块：外层块若包含候选块，交给内层处理，避免同一段文本被翻译两次
  if (element.querySelector(BLOCK_SELECTOR)) return false;
  if (isHidden(element, view)) return false;
  if (!hasTextOutsideCode(element)) return false;
  return shouldTranslateText(element.textContent ?? '');
}

/**
 * 按组合文档顺序收集 root 下的全部可翻译块。
 *
 * 遍历遇到 `shadowRoot` 即递归进入，宿主与 shadow 内容保持原文相对顺序。
 */
export function collectTranslatableBlocks(root: Document | Element | ShadowRoot): HTMLElement[] {
  const view = ownerView(root);
  if (!view) return [];

  const blocks: HTMLElement[] = [];
  const visit = (parent: ParentNode): void => {
    for (const child of Array.from(parent.children)) {
      const element = child as HTMLElement;
      if (element.matches(BLOCK_SELECTOR) && isTranslatableBlock(element, view)) {
        blocks.push(element);
      }
      if (element.shadowRoot) visit(element.shadowRoot);
      visit(element);
    }
  };
  visit(root);
  return blocks;
}
