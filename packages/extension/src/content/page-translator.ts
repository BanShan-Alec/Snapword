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
import {
  buildRequestSegments,
  distributeTranslatedText,
  type RequestSegmentPlan,
} from './request-segments';
import { ensureTranslationStyle } from './translation-style';

/**
 * 页面翻译编排（纯 DOM，不依赖 chrome 运行时）：
 * 扫描 → 聚合请求分段 → 视口懒加载调度 → 按原序预建占位 → 流式填充 → 回滚。
 *
 * 顺序不变量：每个原文块在调度时就建好自己的译文块与占位，结果乱序到达只填自己的占位，
 * 因此不会出现「先到先排」导致的错位；聚合请求的译文按空行切回各块，同样逐块填入。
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

/** 聚合译文段数与块数对不上时，剩余块的提示文案（可单块重试）。 */
export const UNALIGNED_TRANSLATION_MESSAGE = '译文未能与原文对齐，请重试。';

export interface SegmentRequest {
  requestId: string;
  text: string;
}

/** 视口观察器：只暴露调度所需的最小能力，便于在测试里注入假实现。 */
export interface ViewportObserver {
  observe(element: HTMLElement): void;
  /** 调度完成 / 回滚 / 关闭时解除观察，避免已调度元素长期留在观察目标集。 */
  unobserve(element: HTMLElement): void;
  disconnect(): void;
}

export interface PageTranslatorOptions {
  document: Document;
  /** 把一个分段请求交给 service worker（由调用方接到 chrome.runtime）。 */
  sendSegment(request: SegmentRequest): void;
  /** requestId 生成器；默认 `crypto.randomUUID()`。 */
  createRequestId?: () => string;
  /** 单段字符上限；默认取 B-13 契约常量。 */
  maxSegmentChars?: number;
  /**
   * 视口懒加载：提供观察器时，只有进入视口（含邻近边距）的分组才会被调度；
   * 缺省时一次性调度全部分组。
   */
  createViewportObserver?: (onEnterViewport: (element: HTMLElement) => void) => ViewportObserver;
}

export interface PageTranslator {
  /** 扫描当前页面并翻译候选块（已有译文的段落跳过）。 */
  start(): void;
  /** 停止调度并回滚尚未完成的占位：已填充的译文保留，未翻译的块下次触发仍可翻译。 */
  stop(): void;
  /** 关闭翻译：移除全部译文块与注入标记，还原被撑开的祖先。 */
  close(): void;
  /** 页面动态新增正文后重新扫描（仅在翻译开启期间生效）。 */
  rescan(): void;
  handleChunk(requestId: string, delta: string): void;
  handleDone(requestId: string, text: string): void;
  handleError(requestId: string, userMessage: string, retryable: boolean): void;
}

interface BlockRecord {
  block: HTMLElement;
  translation: HTMLElement;
  parts: PartEntry[];
}

interface PartEntry {
  part: HTMLElement;
  /** 该占位对应的原文：重试时单独重发，不带聚合。 */
  text: string;
  record: BlockRecord;
  /** 已成功填入译文。 */
  filled: boolean;
}

interface GroupEntry {
  parts: PartEntry[];
}

interface PendingPlan {
  blocks: HTMLElement[];
  plan: RequestSegmentPlan;
}

export function createPageTranslator(options: PageTranslatorOptions): PageTranslator {
  const { document: doc, sendSegment } = options;
  const createRequestId = options.createRequestId ?? (() => crypto.randomUUID());
  const maxSegmentChars = options.maxSegmentChars ?? EXTENSION_BRIDGE_MAX_SEGMENT_CHARS;

  const groups = new Map<string, GroupEntry>();
  const records: BlockRecord[] = [];
  const recordByBlock = new Map<HTMLElement, BlockRecord>();
  const expanded: ExpandedAncestor[] = [];
  const styledRoots = new Set<Document | ShadowRoot>();
  const pendingByElement = new Map<HTMLElement, PendingPlan[]>();
  /**
   * 已进入懒加载队列、尚未派发的块。
   *
   * 未派发的块还没打上「已译」标记，重新扫描会把它们再收一遍并重复入队，
   * 因此按块幂等判重：入队时登记，派发 / 回滚 / 关闭时对称清理。
   */
  const queuedBlocks = new Set<HTMLElement>();

  let observer: ViewportObserver | null = null;
  let running = false;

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

  function ensureRecord(block: HTMLElement): BlockRecord {
    const existing = recordByBlock.get(block);
    if (existing) return existing;

    const root = rootOf(block);
    // 已注入过的 root 不再逐块做全文档样式表查询
    if (!styledRoots.has(root)) {
      ensureTranslationStyle(root);
      styledRoots.add(root);
    }

    // 先放开裁剪再插入，避免译文块一插入就被祖先裁掉
    expanded.push(...expandClippedAncestors(block));

    block.setAttribute(TRANSLATED_ATTRIBUTE, 'true');

    const translation = block.ownerDocument.createElement('div');
    translation.setAttribute(TRANSLATION_ATTRIBUTE, 'true');
    insertTranslation(block, translation);

    const record: BlockRecord = { block, translation, parts: [] };
    recordByBlock.set(block, record);
    records.push(record);
    return record;
  }

  function createPart(record: BlockRecord, text: string): PartEntry {
    const part = record.block.ownerDocument.createElement('div');
    part.setAttribute(PART_ATTRIBUTE, 'true');
    record.translation.appendChild(part);

    const entry: PartEntry = { part, text, record, filled: false };
    record.parts.push(entry);
    return entry;
  }

  function sendGroup(parts: PartEntry[], text: string): void {
    const requestId = createRequestId();
    groups.set(requestId, { parts });
    sendSegment({ requestId, text });
  }

  function markFailed(entry: PartEntry, userMessage: string, retryable: boolean): void {
    entry.filled = false;
    entry.part.setAttribute(PART_STATUS_ATTRIBUTE, 'error');
    entry.part.textContent = userMessage;
    if (!retryable) return;

    const button = entry.part.ownerDocument.createElement('button');
    button.type = 'button';
    button.setAttribute(RETRY_ATTRIBUTE, 'true');
    button.textContent = RETRY_LABEL;
    button.addEventListener('click', () => retryPart(entry));
    entry.part.appendChild(button);
  }

  /** 单块重试：清掉失败态，用新 requestId 单独重发该块原文。 */
  function retryPart(entry: PartEntry): void {
    entry.part.removeAttribute(PART_STATUS_ATTRIBUTE);
    entry.part.textContent = '';
    sendGroup([entry], entry.text);
  }

  function dispatchPlan(blocks: HTMLElement[], plan: RequestSegmentPlan): void {
    const parts = plan.blockIndexes.map((blockIndex, position) => {
      const block = blocks[blockIndex] as HTMLElement;
      queuedBlocks.delete(block);
      const record = ensureRecord(block);
      // 单块分段的占位对应这一段文本；聚合分段的占位对应各自块原文（重试时单独重发）
      const text = plan.blockIndexes.length === 1 ? plan.text : (plan.blockTexts[position] ?? '');
      return createPart(record, text);
    });
    sendGroup(parts, plan.text);
  }

  function schedulePlan(blocks: HTMLElement[], plan: RequestSegmentPlan): void {
    const first = blocks[plan.blockIndexes[0] as number] as HTMLElement;
    if (!options.createViewportObserver) {
      dispatchPlan(blocks, plan);
      return;
    }

    observer ??= options.createViewportObserver((element) => {
      const pending = pendingByElement.get(element);
      if (!pending) return;
      pendingByElement.delete(element);
      observer?.unobserve(element);
      for (const item of pending) dispatchPlan(item.blocks, item.plan);
    });

    const queue = pendingByElement.get(first) ?? [];
    queue.push({ blocks, plan });
    pendingByElement.set(first, queue);
    for (const blockIndex of plan.blockIndexes) {
      queuedBlocks.add(blocks[blockIndex] as HTMLElement);
    }
    observer.observe(first);
  }

  function scan(): void {
    // 已在排队的块不再重复入队（同一段只请求一次、只建一次占位）
    const blocks = collectTranslatableBlocks(doc).filter((block) => !queuedBlocks.has(block));
    const texts = blocks.map((block) => block.textContent ?? '');
    for (const plan of buildRequestSegments(texts, maxSegmentChars)) {
      schedulePlan(blocks, plan);
    }
  }

  /** 清空懒加载队列：先解除仍在排队的观察，再对称清掉排队记录与判重集合。 */
  function clearPending(): void {
    for (const element of pendingByElement.keys()) observer?.unobserve(element);
    pendingByElement.clear();
    queuedBlocks.clear();
  }

  /** 回滚尚未成功填充的占位；全部占位都被回滚的块连同译文块一起移除并取消已译标记。 */
  function rollbackPending(): void {
    groups.clear();
    clearPending();

    for (const record of [...records]) {
      const pending = record.parts.filter((entry) => !entry.filled);
      for (const entry of pending) entry.part.remove();
      record.parts = record.parts.filter((entry) => entry.filled);
      if (record.parts.length > 0) continue;

      record.translation.remove();
      record.block.removeAttribute(TRANSLATED_ATTRIBUTE);
      recordByBlock.delete(record.block);
      const index = records.indexOf(record);
      if (index >= 0) records.splice(index, 1);
    }
  }

  function releaseObserver(): void {
    observer?.disconnect();
    observer = null;
    clearPending();
  }

  return {
    start(): void {
      running = true;
      // 再次触发：上一轮已派发但未填充的占位先回滚，让这些块回到未译状态重新参与扫描
      rollbackPending();
      scan();
    },

    stop(): void {
      running = false;
      rollbackPending();
      releaseObserver();
    },

    close(): void {
      running = false;
      releaseObserver();
      groups.clear();

      for (const record of records) {
        record.translation.remove();
        record.block.removeAttribute(TRANSLATED_ATTRIBUTE);
      }
      records.length = 0;
      recordByBlock.clear();

      for (const root of styledRoots) {
        for (const style of root.querySelectorAll(`style[${STYLE_ATTRIBUTE}]`)) style.remove();
      }
      styledRoots.clear();

      restoreExpandedAncestors(expanded);
      expanded.length = 0;
    },

    rescan(): void {
      if (!running) return;
      scan();
    },

    handleChunk(requestId: string, delta: string): void {
      const group = groups.get(requestId);
      if (!group) return;
      if (group.parts.length === 1) {
        const part = group.parts[0]?.part;
        // 追加文本节点（O(1)）：不读回整串再拼接重写，开销不随 chunk 数二次增长
        if (part) part.appendChild(part.ownerDocument.createTextNode(delta));
        return;
      }
      // 聚合请求的译文在 done 时按空行切回各块，done 之前不渲染增量
    },

    handleDone(requestId: string, text: string): void {
      const group = groups.get(requestId);
      if (!group) return;
      groups.delete(requestId);

      const pieces = distributeTranslatedText(text, group.parts.length);
      group.parts.forEach((entry, index) => {
        const piece = pieces[index] ?? '';
        if (piece) {
          // done 携带最终完整译文，以它为准覆盖流式增量
          entry.part.textContent = piece;
          entry.filled = true;
          return;
        }
        // 译文段数少于块数：该块留空并给出可单块重试的入口
        markFailed(entry, UNALIGNED_TRANSLATION_MESSAGE, true);
      });
    },

    handleError(requestId: string, userMessage: string, retryable: boolean): void {
      const group = groups.get(requestId);
      if (!group) return;
      groups.delete(requestId);
      for (const entry of group.parts) markFailed(entry, userMessage, retryable);
    },
  };
}
