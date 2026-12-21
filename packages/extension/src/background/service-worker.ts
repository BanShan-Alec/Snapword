import { EXTENSION_BRIDGE_HOST_NAME } from '@app/shared/constants/extension-bridge';
import {
  type BridgeClient,
  type BridgeConnectionSnapshot,
  createBridgeClient,
} from '../bridge/bridge-client';
import { HOST_NOT_REGISTERED_MESSAGE } from '../bridge/error-messages';
import {
  createNativeMessagingTransport,
  NativeMessagingHostNotFoundError,
} from '../bridge/native-messaging-transport';
import type {
  ContentToServiceWorkerMessage,
  PopupStatus,
  PopupToServiceWorkerMessage,
  ServiceWorkerToContentMessage,
} from '../shared/extension-messages';
import {
  createFirstRunNoticeStore,
  FIRST_RUN_NOTICE_MESSAGE,
  shouldShowFirstRunNotice,
} from './first-run-notice';
import type { FrameTarget } from './translation-coordinator';
import {
  createTranslationSessionManager,
  type PageInfo,
  type TranslationSessionManager,
} from './translation-session';

/**
 * MV3 service worker：连接管理、消息路由、按标签页的翻译会话与两步历史记账。
 *
 * 翻译请求一律经 B-13 转交桌面端主进程；本文件不持有任何模型凭据、端点或提示词。
 */

let client: BridgeClient | null = null;
let sessions: TranslationSessionManager | null = null;
/** 最近一次连接尝试的结果：宿主未注册等失败态没有客户端实例，需要单独记住供 popup 展示。 */
let lastConnection: BridgeConnectionSnapshot | null = null;
/** 已开启翻译的标签页（停止后仍保留译文，关闭还原后才移除）。 */
const translatedTabs = new Set<number>();

function sendToFrame(target: FrameTarget, message: ServiceWorkerToContentMessage): void {
  // frame 可能已随页面卸载而消失：结果无处投递属于正常情况
  void chrome.tabs
    .sendMessage(target.tabId, message, { frameId: target.frameId })
    .catch(() => undefined);
}

function broadcastToTab(tabId: number, message: ServiceWorkerToContentMessage): void {
  void chrome.tabs.sendMessage(tabId, message).catch(() => undefined);
}

/** 建立（或复用）桥接连接并完成握手；宿主未注册时返回可展示的失败快照。 */
async function ensureBridge(): Promise<BridgeConnectionSnapshot> {
  if (client?.snapshot.state === 'connected') return client.snapshot;

  client = null;
  sessions = null;

  let nextClient: BridgeClient;
  try {
    nextClient = createBridgeClient({
      transport: createNativeMessagingTransport(chrome.runtime, EXTENSION_BRIDGE_HOST_NAME),
      extensionVersion: chrome.runtime.getManifest().version,
    });
  } catch (err) {
    if (err instanceof NativeMessagingHostNotFoundError) {
      lastConnection = {
        state: 'host-not-registered',
        code: null,
        userMessage: HOST_NOT_REGISTERED_MESSAGE,
        appVersion: null,
        capabilities: [],
      };
      return lastConnection;
    }
    throw err;
  }

  client = nextClient;
  sessions = createTranslationSessionManager({
    bridge: nextClient,
    sendToFrame,
    sendHistory: (record) => nextClient.recordHistory(record),
    notifyLimitReached: (tabId) => broadcastToTab(tabId, { type: 'sw:limit-reached' }),
  });
  lastConnection = await nextClient.connect();
  return lastConnection;
}

/** 历史记账用的页面快照；取不到时返回空串（会话层据此跳过记账）。 */
async function readPageInfo(tabId: number): Promise<PageInfo> {
  try {
    const tab = await chrome.tabs.get(tabId);
    return { url: tab.url ?? tab.pendingUrl ?? '', title: tab.title ?? '' };
  } catch {
    return { url: '', title: '' };
  }
}

async function startTranslation(tabId: number): Promise<void> {
  const snapshot = await ensureBridge();
  if (snapshot.state !== 'connected' || !sessions) {
    broadcastToTab(tabId, {
      type: 'sw:notice',
      message: snapshot.userMessage ?? '无法连接 Snapword 桌面端。',
    });
    return;
  }

  // 一次性首次告知：非阻断，只提示一次，之后不再打断
  if (await shouldShowFirstRunNotice(createFirstRunNoticeStore(chrome.storage.local))) {
    broadcastToTab(tabId, { type: 'sw:notice', message: FIRST_RUN_NOTICE_MESSAGE });
  }

  sessions.startTrigger(tabId, await readPageInfo(tabId));
  translatedTabs.add(tabId);
  broadcastToTab(tabId, { type: 'sw:start' });
}

/** 停止：先 abort 在途请求再清队列，已插入的译文保留。 */
function stopTranslation(tabId: number): void {
  sessions?.stop(tabId);
  broadcastToTab(tabId, { type: 'sw:stop' });
}

/** 关闭还原：中止在途请求并让页面移除全部译文块。 */
function closeTranslation(tabId: number): void {
  sessions?.stop(tabId);
  translatedTabs.delete(tabId);
  broadcastToTab(tabId, { type: 'sw:close' });
}

function getStatus(tabId: number | null): PopupStatus {
  const snapshot = client?.snapshot ?? lastConnection;
  const stats = sessions?.stats ?? { inFlight: 0, queued: 0, retrying: 0 };
  return {
    bridge: snapshot?.state ?? 'idle',
    bridgeMessage: snapshot?.userMessage ?? null,
    appVersion: snapshot?.appVersion ?? null,
    translating: tabId !== null && translatedTabs.has(tabId),
    pendingSegments: stats.inFlight + stats.queued + stats.retrying,
  };
}

async function activeTabId(): Promise<number | null> {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab?.id ?? null;
}

chrome.runtime.onMessage.addListener(
  (message: ContentToServiceWorkerMessage | PopupToServiceWorkerMessage, sender, sendResponse) => {
    switch (message.type) {
      case 'cs:segment': {
        const tabId = sender.tab?.id;
        if (tabId === undefined || !sessions) return false;

        if (client?.snapshot.state !== 'connected') {
          // 连接已断：结束本次触发并让页面回滚未完成的占位，避免占位永远空等
          sessions.stop(tabId);
          broadcastToTab(tabId, { type: 'sw:stop' });
          return false;
        }

        sessions.submit({
          target: { tabId, frameId: sender.frameId ?? 0 },
          requestId: message.requestId,
          text: message.text,
        });
        return false;
      }
      case 'cs:unload': {
        const tabId = sender.tab?.id;
        // 只有主 frame 卸载才代表标签页离开；子 frame 卸载不牵连整页
        if (tabId === undefined || (sender.frameId ?? 0) !== 0) return false;
        sessions?.stop(tabId);
        translatedTabs.delete(tabId);
        return false;
      }
      case 'popup:get-status':
        sendResponse(getStatus(message.tabId));
        return false;
      case 'popup:translate':
        void startTranslation(message.tabId);
        return false;
      case 'popup:stop':
        stopTranslation(message.tabId);
        return false;
      case 'popup:close':
        closeTranslation(message.tabId);
        return false;
    }
  },
);

chrome.commands.onCommand.addListener((command) => {
  void (async () => {
    const tabId = await activeTabId();
    if (tabId === null) return;

    if (command === 'translate-page') {
      await startTranslation(tabId);
      return;
    }
    if (command === 'stop-translation') {
      stopTranslation(tabId);
      return;
    }
    if (command === 'close-translation') {
      closeTranslation(tabId);
    }
  })();
});

chrome.tabs.onRemoved.addListener((tabId) => {
  sessions?.stop(tabId);
  translatedTabs.delete(tabId);
});
