import type {
  ContentToServiceWorkerMessage,
  ServiceWorkerToContentMessage,
} from '../shared/extension-messages';
import { NOTICE_ATTRIBUTE } from './markers';
import { createPageTranslator } from './page-translator';

/**
 * 页面运行侧入口：把 chrome.runtime 消息接到纯 DOM 的页面翻译编排上。
 *
 * DOM 引擎（扫描、撑开、插入、回滚）全部在 `page-translator` 及其依赖里，本文件只做消息接线，
 * 因此 DOM 行为可以在包内局部 DOM 测试环境里验证而不必启动扩展。
 * 不注入任何页面常驻 UI：只在触发失败时显示一条会自动消失的提示。
 */

const NOTICE_TIMEOUT_MS = 6000;

/** 提示用内联样式：一次性提示不值得为它往页面注入样式表，关闭翻译时也就没有残留。 */
const NOTICE_STYLE =
  'position: fixed; z-index: 2147483647; right: 16px; bottom: 16px; max-width: 320px;' +
  ' padding: 10px 14px; border-radius: 8px; background: rgba(32, 32, 32, 0.92); color: #fff;' +
  ' font-size: 13px; line-height: 1.5;';

const translator = createPageTranslator({
  document,
  sendSegment: (request) => {
    const message: ContentToServiceWorkerMessage = {
      type: 'cs:segment',
      requestId: request.requestId,
      text: request.text,
    };
    // service worker 被回收或页面已卸载时发送会失败：此时页面已不再需要结果
    void chrome.runtime.sendMessage(message).catch(() => {});
  },
});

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

function handleMessage(message: ServiceWorkerToContentMessage): void {
  switch (message.type) {
    case 'sw:start':
      translator.start();
      return;
    case 'sw:stop':
      return;
    case 'sw:close':
      translator.close();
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
