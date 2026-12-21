import type {
  ContentToServiceWorkerMessage,
  ServiceWorkerToContentMessage,
} from '../shared/extension-messages';
import { isSameOriginFrame } from './frame-origin';
import { hasPageOwnedMutation, NOTICE_ATTRIBUTE } from './markers';
import { createPageTranslator } from './page-translator';

/**
 * 页面运行侧入口：把 chrome.runtime 消息接到纯 DOM 的页面翻译编排上。
 *
 * DOM 引擎（扫描、聚合、撑开、插入、回滚）全部在 `page-translator` 及其依赖里，本文件只做
 * 消息接线与浏览器 API（视口观察、动态正文观察、卸载）适配，因此 DOM 行为可以在包内
 * 局部 DOM 测试环境里验证而不必启动扩展。
 * 不注入任何页面常驻 UI：只在触发失败、首次告知或触顶时显示一条会自动消失的提示。
 */

const NOTICE_TIMEOUT_MS = 6000;

/** 视口懒加载的邻近边距：可视区域上下各 200px 内的段落一并调度。 */
const VIEWPORT_MARGIN = '200px 0px';

/** 动态正文重新扫描的防抖时长。 */
const RESCAN_DEBOUNCE_MS = 400;

/** 触顶提示（B-04 §9.2）：温和提示可再次触发，不阻断阅读。 */
const LIMIT_REACHED_MESSAGE = '已达单次上限，可再次触发继续翻译';

/** 提示用内联样式：一次性提示不值得为它往页面注入样式表，关闭翻译时也就没有残留。 */
const NOTICE_STYLE =
  'position: fixed; z-index: 2147483647; right: 16px; bottom: 16px; max-width: 320px;' +
  ' padding: 10px 14px; border-radius: 8px; background: rgba(32, 32, 32, 0.92); color: #fff;' +
  ' font-size: 13px; line-height: 1.5;';

/** 读取顶层 frame 的 origin；跨源访问会被浏览器拒绝，此时按跨源处理。 */
function readTopOrigin(): string | null {
  try {
    return window.top?.location.origin ?? null;
  } catch {
    return null;
  }
}

/**
 * 跨源 frame 不扫描、不提交分段（规格 US 7 / #123 验收只承诺同源 iframe），
 * 因此也不占用单次触发额度；顶层 frame 与同源 iframe 照常翻译。
 */
const translatableFrame = isSameOriginFrame(window.location.origin, readTopOrigin());

const translator = createPageTranslator({
  document,
  sendSegment: (request) => {
    if (!translatableFrame) return;
    const message: ContentToServiceWorkerMessage = {
      type: 'cs:segment',
      requestId: request.requestId,
      text: request.text,
    };
    // service worker 被回收或页面已卸载时发送会失败：此时页面已不再需要结果
    void chrome.runtime.sendMessage(message).catch(() => {});
  },
  createViewportObserver: (onEnterViewport) => {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) onEnterViewport(entry.target as HTMLElement);
        }
      },
      { rootMargin: VIEWPORT_MARGIN },
    );
    return {
      observe: (element) => observer.observe(element),
      unobserve: (element) => observer.unobserve(element),
      disconnect: () => observer.disconnect(),
    };
  },
});

let mutationObserver: MutationObserver | null = null;
let rescanTimer: ReturnType<typeof setTimeout> | null = null;

function removeNotices(): void {
  for (const node of document.querySelectorAll(`[${NOTICE_ATTRIBUTE}]`)) node.remove();
}

function showNotice(message: string): void {
  removeNotices();
  const notice = document.createElement('div');
  notice.setAttribute(NOTICE_ATTRIBUTE, 'true');
  notice.style.cssText = NOTICE_STYLE;
  notice.textContent = message;
  document.body.appendChild(notice);
  setTimeout(() => notice.remove(), NOTICE_TIMEOUT_MS);
}

/**
 * 监听页面动态新增的正文：防抖后重新扫描，未翻译的块按需调度（额度由会话层把关）。
 * 扩展自己的写入（译文块 / 占位 / 流式文本 / 样式 / 提示）不触发重扫，避免自触发全量重扫。
 */
function watchDynamicContent(): void {
  if (mutationObserver) return;
  mutationObserver = new MutationObserver((records) => {
    if (!hasPageOwnedMutation(records)) return;
    if (rescanTimer) clearTimeout(rescanTimer);
    rescanTimer = setTimeout(() => {
      rescanTimer = null;
      translator.rescan();
    }, RESCAN_DEBOUNCE_MS);
  });
  mutationObserver.observe(document.documentElement, { childList: true, subtree: true });
}

function unwatchDynamicContent(): void {
  if (rescanTimer) {
    clearTimeout(rescanTimer);
    rescanTimer = null;
  }
  mutationObserver?.disconnect();
  mutationObserver = null;
}

function handleMessage(message: ServiceWorkerToContentMessage): void {
  switch (message.type) {
    case 'sw:start':
      if (!translatableFrame) return;
      translator.start();
      watchDynamicContent();
      return;
    case 'sw:stop':
      translator.stop();
      unwatchDynamicContent();
      return;
    case 'sw:limit-reached':
      translator.stop();
      unwatchDynamicContent();
      showNotice(LIMIT_REACHED_MESSAGE);
      return;
    case 'sw:close':
      translator.close();
      unwatchDynamicContent();
      removeNotices();
      return;
    case 'sw:notice':
      showNotice(message.message);
      return;
    case 'sw:chunk':
      translator.handleChunk(message.requestId, message.delta);
      return;
    case 'sw:done':
      translator.handleDone(message.requestId, message.text);
      return;
    case 'sw:error':
      translator.handleError(message.requestId, message.userMessage, message.retryable);
      return;
  }
}

chrome.runtime.onMessage.addListener((message: ServiceWorkerToContentMessage) => {
  handleMessage(message);
});

// 标签页关闭或导航离开：通知 service worker 先真中断在途请求（B-13 §10）
window.addEventListener('pagehide', () => {
  const message: ContentToServiceWorkerMessage = { type: 'cs:unload' };
  void chrome.runtime.sendMessage(message).catch(() => {});
});
