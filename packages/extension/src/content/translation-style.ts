import {
  PART_ATTRIBUTE,
  PART_STATUS_ATTRIBUTE,
  RETRY_ATTRIBUTE,
  STYLE_ATTRIBUTE,
  TRANSLATION_ATTRIBUTE,
} from './markers';

/**
 * 译文块样式：注入到块所属的根（document 或 Shadow Root），关闭翻译时随译文块一并移除。
 *
 * Shadow DOM 隔离样式作用域，因此每个被翻译到的 Shadow Root 都要各自注入一份。
 */

export const TRANSLATION_STYLE_TEXT = `
[${TRANSLATION_ATTRIBUTE}] {
  display: block;
  margin: 0.35em 0 0;
  padding-left: 0.75em;
  border-left: 2px solid rgba(128, 128, 128, 0.35);
  line-height: 1.6;
  white-space: pre-wrap;
}
[${TRANSLATION_ATTRIBUTE}] > [${PART_ATTRIBUTE}] {
  display: block;
}
[${PART_ATTRIBUTE}][${PART_STATUS_ATTRIBUTE}='error'] {
  opacity: 0.75;
  font-size: 0.9em;
}
[${RETRY_ATTRIBUTE}] {
  margin-left: 0.5em;
  padding: 0 0.4em;
  font: inherit;
  font-size: 0.9em;
  cursor: pointer;
}
`;

/** 在 root 内注入译文样式（幂等：同一 root 只保留一份）。 */
export function ensureTranslationStyle(root: Document | ShadowRoot): void {
  if (root.querySelector(`style[${STYLE_ATTRIBUTE}]`)) return;

  const ownerDocument = root instanceof ShadowRoot ? root.ownerDocument : root;
  const style = ownerDocument.createElement('style');
  style.setAttribute(STYLE_ATTRIBUTE, 'true');
  style.textContent = TRANSLATION_STYLE_TEXT;

  if (root instanceof ShadowRoot) {
    root.appendChild(style);
    return;
  }
  (root.head ?? root.documentElement).appendChild(style);
}
