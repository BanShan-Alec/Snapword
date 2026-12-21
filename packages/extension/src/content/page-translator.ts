import { EXTENSION_BRIDGE_MAX_SEGMENT_CHARS } from '@app/shared/schemas/extension-bridge';
import { collectTranslatableBlocks } from './block-scanner';
import {
  type ExpandedAncestor,
  expandClippedAncestors,
  restoreExpandedAncestors,
} from './clipped-ancestors';
import {
  PART_ATTRIBUTE,
  PART_STATUS_ATTRIBUTE,
  RETRY_ATTRIBUTE,
  STYLE_ATTRIBUTE,
  TRANSLATED_ATTRIBUTE,
  TRANSLATION_ATTRIBUTE,
} from './markers';
import { splitTextIntoSegments } from './translatable-text';
import { ensureTranslationStyle } from './translation-style';

/**
 * 页面翻译编排（纯 DOM，不依赖 chrome 运行时）：扫描 → 撑开 → 插入译文块 → 流式填充 → 完整回滚。
 *
 * 译文块在插入时就按段落原序建好各分段占位，结果乱序到达只会填进自己的占位，
 * 因此不会出现「先到先排」导致的错位。关闭时按记录对称移除译文块、标记与注入样式，
 * 并还原所有被撑开的祖先，DOM 回到翻译前的样子。
 */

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

const RETRY_LABEL = '重试';

export interface SegmentRequest {
  requestId: string;
  text: string;
}

export interface PageTranslatorOptions {
  document: Document;
  /** 把一个分段请求交给 service worker（由调用方接到 chrome.runtime）。 */
  sendSegment(request: SegmentRequest): void;
  /** requestId 生成器；默认 `crypto.randomUUID()`。 */
  createRequestId?: () => string;
  /** 单段字符上限；默认取 B-13 契约常量。 */
  maxSegmentChars?: number;
}

export interface PageTranslator {
  /** 扫描当前页面并翻译全部候选块（已有译文的段落跳过）。 */
  start(): void;
  /** 关闭翻译：移除全部译文块与注入标记，还原被撑开的祖先。 */
  close(): void;
  handleChunk(requestId: string, delta: string): void;
  handleDone(requestId: string, text: string): void;
  handleError(requestId: string, userMessage: string, retryable: boolean): void;
}

interface PartEntry {
  part: HTMLElement;
  text: string;
}

export function createPageTranslator(options: PageTranslatorOptions): PageTranslator {
  const { document: doc, sendSegment } = options;
  const createRequestId = options.createRequestId ?? (() => crypto.randomUUID());
  const maxSegmentChars = options.maxSegmentChars ?? EXTENSION_BRIDGE_MAX_SEGMENT_CHARS;

  const parts = new Map<string, PartEntry>();
  const translationBlocks: HTMLElement[] = [];
  const translatedBlocks: HTMLElement[] = [];
  const expanded: ExpandedAncestor[] = [];
  const styledRoots = new Set<Document | ShadowRoot>();

  function rootOf(element: HTMLElement): Document | ShadowRoot {
    const root = element.getRootNode();
    return root instanceof ShadowRoot ? root : doc;
  }

  function insertTranslation(element: HTMLElement, translation: HTMLElement): void {
    const parent = element.parentElement;
    // Shadow Root 下的块没有 parentElement（父节点是 DocumentFragment），此时仍是插为兄弟节点
    if ((parent && APPEND_AS_CHILD_PARENTS.has(parent.tagName)) || !element.parentNode) {
      element.appendChild(translation);
      return;
    }
    element.insertAdjacentElement('afterend', translation);
  }

  function requestSegment(entry: PartEntry): void {
    const requestId = createRequestId();
    parts.set(requestId, entry);
    sendSegment({ requestId, text: entry.text });
  }

  function retry(requestId: string): void {
    const entry = parts.get(requestId);
    if (!entry) return;
    parts.delete(requestId);
    entry.part.removeAttribute(PART_STATUS_ATTRIBUTE);
    entry.part.textContent = '';
    requestSegment(entry);
  }

  function start(): void {
    for (const block of collectTranslatableBlocks(doc)) {
      const segments = splitTextIntoSegments(block.textContent ?? '', maxSegmentChars);
      if (segments.length === 0) continue;

      const root = rootOf(block);
      ensureTranslationStyle(root);
      styledRoots.add(root);

      // 先放开裁剪再插入，避免译文块一插入就被祖先裁掉
      expanded.push(...expandClippedAncestors(block));

      block.setAttribute(TRANSLATED_ATTRIBUTE, 'true');
      translatedBlocks.push(block);

      const translation = block.ownerDocument.createElement('div');
      translation.setAttribute(TRANSLATION_ATTRIBUTE, 'true');
      insertTranslation(block, translation);
      translationBlocks.push(translation);

      for (const text of segments) {
        const part = block.ownerDocument.createElement('div');
        part.setAttribute(PART_ATTRIBUTE, 'true');
        translation.appendChild(part);
        requestSegment({ part, text });
      }
    }
  }

  function close(): void {
    for (const translation of translationBlocks) translation.remove();
    translationBlocks.length = 0;

    for (const block of translatedBlocks) block.removeAttribute(TRANSLATED_ATTRIBUTE);
    translatedBlocks.length = 0;

    for (const root of styledRoots) {
      for (const style of root.querySelectorAll(`style[${STYLE_ATTRIBUTE}]`)) style.remove();
    }
    styledRoots.clear();

    restoreExpandedAncestors(expanded);
    expanded.length = 0;
    parts.clear();
  }

  function handleChunk(requestId: string, delta: string): void {
    const entry = parts.get(requestId);
    if (entry) entry.part.textContent = `${entry.part.textContent ?? ''}${delta}`;
  }

  function handleDone(requestId: string, text: string): void {
    const entry = parts.get(requestId);
    if (!entry) return;
    parts.delete(requestId);
    // done 携带最终完整译文，以它为准覆盖流式增量
    entry.part.textContent = text;
  }

  function handleError(requestId: string, userMessage: string, retryable: boolean): void {
    const entry = parts.get(requestId);
    if (!entry) return;

    entry.part.setAttribute(PART_STATUS_ATTRIBUTE, 'error');
    entry.part.textContent = userMessage;
    if (!retryable) {
      parts.delete(requestId);
      return;
    }

    const button = entry.part.ownerDocument.createElement('button');
    button.type = 'button';
    button.setAttribute(RETRY_ATTRIBUTE, 'true');
    button.textContent = RETRY_LABEL;
    button.addEventListener('click', () => retry(requestId));
    entry.part.appendChild(button);
  }

  return { start, close, handleChunk, handleDone, handleError };
}
