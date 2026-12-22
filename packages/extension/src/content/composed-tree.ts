/**
 * 组合树（composed tree）遍历工具。
 *
 * `Element.closest` / `parentElement` 到 Shadow Root 就停了，而正文扫描与截断祖先识别
 * 都需要穿过 Shadow 边界继续向上找，因此统一从这里取「组合父节点」。
 */

/** 向上找组合父节点：先走普通父元素，再穿过 Shadow 边界到宿主。 */
export function composedParent(node: Node): Element | null {
  if (node.parentElement) return node.parentElement;
  const root = node.getRootNode();
  return root instanceof ShadowRoot ? root.host : null;
}

/** 沿组合祖先链找第一个匹配选择器的元素。 */
export function composedClosest(element: Element, selector: string): Element | null {
  for (let node: Element | null = element; node; node = composedParent(node)) {
    if (node.matches(selector)) return node;
  }
  return null;
}

/** 元素所属文档的视图；拿不到时返回 null（调用方按不可判定处理）。 */
export function ownerView(node: Node): Window | null {
  const document = node.ownerDocument ?? (node as Document);
  return document.defaultView;
}
