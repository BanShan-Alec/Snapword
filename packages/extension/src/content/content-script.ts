import { EXTENSION_BRIDGE_MAX_SEGMENT_CHARS } from '@app/shared/schemas/extension-bridge';
import type {
  ContentToServiceWorkerMessage,
  ServiceWorkerToContentMessage,
} from '../shared/extension-messages';
import { shouldTranslateText, splitTextIntoSegments } from './translatable-text';

/**
 * 页面运行侧：正文候选块扫描、译文块插入与回滚。
 *
 * 首版只做段落级双语对照的最小闭环；同源 iframe（`all_frames` 每 frame 一份脚本）天然覆盖，
 * Shadow DOM 递归、截断祖先撑开、视口懒加载与额度护栏由后续工单补齐。
 * 不注入任何页面常驻 UI：只在触发失败时显示一条会自动消失的提示。
 */

const TRANSLATION_ATTRIBUTE = 'data-snapword-translation';
const TRANSLATED_ATTRIBUTE = 'data-snapword-translated';
const STYLE_ATTRIBUTE = 'data-snapword-style';
const NOTICE_ATTRIBUTE = 'data-snapword-notice';

/** 通用块级候选：不按域名维护任何站点特化选择器表（ADR-0014 备选方案 D 已否决）。 */
const BLOCK_SELECTOR =
  'p, li, h1, h2, h3, h4, h5, h6, blockquote, figcaption, td, th, dd, dt, summary';

/** 噪声容器：代码、脚本、样式与可编辑区域一律不翻。 */
const SKIP_ANCESTOR_SELECTOR =
  'pre, code, script, style, noscript, textarea, svg, [contenteditable=""], [contenteditable="true"]';

/** 这些父元素下不允许插入兄弟 div，译文块改为追加为块自身的最后一个子节点。 */
const APPEND_AS_CHILD_PARENTS = new Set([
  'UL',
  'OL',
  'TABLE',
  'TBODY',
  'THEAD',
  'TFOOT',
  'TR',
  'DL',
]);

const STYLE_TEXT = `
[${TRANSLATION_ATTRIBUTE}] {
  display: block;
  margin: 0.35em 0 0;
  padding-left: 0.75em;
  border-left: 2px solid rgba(128, 128, 128, 0.35);
  line-height: 1.6;
  white-space: pre-wrap;
}
[${TRANSLATION_ATTRIBUTE}] > [data-snapword-part] {
  display: block;
}
[${TRANSLATION_ATTRIBUTE}] > [data-snapword-part][data-snapword-status='error'] {
  opacity: 0.75;
  font-size: 0.9em;
}
[${NOTICE_ATTRIBUTE}] {
  position: fixed;
  z-index: 2147483647;
  right: 16px;
  bottom: 16px;
  max-width: 320px;
  padding: 10px 14px;
  border-radius: 8px;
  background: rgba(32, 32, 32, 0.92);
  color: #fff;
  font-size: 13px;
  line-height: 1.5;
}
`;

const NOTICE_TIMEOUT_MS = 6000;

/** requestId → 该分段对应的译文片段节点。 */
const parts = new Map<string, HTMLElement>();

function ensureStyle(): void {
  if (document.querySelector(`style[${STYLE_ATTRIBUTE}]`)) return;
  const style = document.createElement('style');
  style.setAttribute(STYLE_ATTRIBUTE, 'true');
  style.textContent = STYLE_TEXT;
  (document.head ?? document.documentElement).appendChild(style);
}

function isTranslatableBlock(element: HTMLElement): boolean {
  if (element.hasAttribute(TRANSLATED_ATTRIBUTE)) return false;
  if (element.closest(SKIP_ANCESTOR_SELECTOR)) return false;
  // 只翻最内层块：外层块若包含候选块，交给内层处理，避免同一段文本被翻译两次
  if (element.querySelector(BLOCK_SELECTOR)) return false;
  return shouldTranslateText(element.textContent ?? '');
}

function insertTranslation(element: HTMLElement, translation: HTMLElement): void {
  const parent = element.parentElement;
  if (!parent || APPEND_AS_CHILD_PARENTS.has(parent.tagName)) {
    element.appendChild(translation);
    return;
  }
  element.insertAdjacentElement('afterend', translation);
}

function createTranslationElement(): HTMLElement {
  const translation = document.createElement('div');
  translation.setAttribute(TRANSLATION_ATTRIBUTE, 'true');
  return translation;
}

function createPart(): HTMLElement {
  const part = document.createElement('div');
  part.setAttribute('data-snapword-part', 'true');
  return part;
}

function requestSegment(text: string, part: HTMLElement): void {
  const requestId = crypto.randomUUID();
  parts.set(requestId, part);
  const message: ContentToServiceWorkerMessage = { type: 'cs:segment', requestId, text };
  // service worker 被回收或页面已卸载时发送会失败：此时页面已不再需要结果
  void chrome.runtime.sendMessage(message).catch(() => {});
}

function startTranslation(): void {
  ensureStyle();
  for (const element of document.querySelectorAll<HTMLElement>(BLOCK_SELECTOR)) {
    if (!isTranslatableBlock(element)) continue;
    const segments = splitTextIntoSegments(
      element.textContent ?? '',
      EXTENSION_BRIDGE_MAX_SEGMENT_CHARS,
    );
    if (segments.length === 0) continue;

    element.setAttribute(TRANSLATED_ATTRIBUTE, 'true');
    const translation = createTranslationElement();
    insertTranslation(element, translation);

    for (const segment of segments) {
      const part = createPart();
      translation.appendChild(part);
      requestSegment(segment, part);
    }
  }
}

function removeTranslation(): void {
  for (const node of document.querySelectorAll(`[${TRANSLATION_ATTRIBUTE}]`)) node.remove();
  for (const node of document.querySelectorAll(`[${TRANSLATED_ATTRIBUTE}]`)) {
    node.removeAttribute(TRANSLATED_ATTRIBUTE);
  }
  for (const node of document.querySelectorAll(`style[${STYLE_ATTRIBUTE}]`)) node.remove();
  for (const node of document.querySelectorAll(`[${NOTICE_ATTRIBUTE}]`)) node.remove();
  parts.clear();
}

function showNotice(message: string): void {
  for (const node of document.querySelectorAll(`[${NOTICE_ATTRIBUTE}]`)) node.remove();
  const notice = document.createElement('div');
  notice.setAttribute(NOTICE_ATTRIBUTE, 'true');
  notice.textContent = message;
  document.body.appendChild(notice);
  setTimeout(() => notice.remove(), NOTICE_TIMEOUT_MS);
}

function handleMessage(message: ServiceWorkerToContentMessage): void {
  switch (message.type) {
    case 'sw:start':
      startTranslation();
      return;
    case 'sw:stop':
      return;
    case 'sw:close':
      removeTranslation();
      return;
    case 'sw:notice':
      showNotice(message.message);
      return;
    case 'sw:chunk': {
      const part = parts.get(message.requestId);
      if (part) part.textContent = `${part.textContent ?? ''}${message.delta}`;
      return;
    }
    case 'sw:done': {
      const part = parts.get(message.requestId);
      parts.delete(message.requestId);
      // done 携带最终完整译文，以它为准覆盖流式增量
      if (part) part.textContent = message.text;
      return;
    }
    case 'sw:error': {
      const part = parts.get(message.requestId);
      parts.delete(message.requestId);
      if (!part) return;
      part.setAttribute('data-snapword-status', 'error');
      part.textContent = message.userMessage;
      return;
    }
  }
}

chrome.runtime.onMessage.addListener((message: ServiceWorkerToContentMessage) => {
  handleMessage(message);
});
