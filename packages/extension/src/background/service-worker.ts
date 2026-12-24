import { ErrorCode } from '@app/shared/constants/error-codes';
import { EXTENSION_BRIDGE_HOST_NAME } from '@app/shared/constants/extension-bridge';
import {
  type BridgeClient,
  type BridgeConnectionSnapshot,
  type BridgeConnectionState,
  createBridgeClient,
} from '../bridge/bridge-client';
import {
  describeBridgeError,
  HOST_NOT_REGISTERED_MESSAGE,
  LAUNCH_TIMEOUT_MESSAGE,
  LAUNCHING_APP_MESSAGE,
} from '../bridge/error-messages';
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

const LAUNCH_POLL_INTERVAL_MS = 1_500;
const LAUNCH_TIMEOUT_MS = 30_000;

interface LaunchState {
  deadlineAt: number;
  pollTimer: ReturnType<typeof setTimeout> | null;
  timeoutTimer: ReturnType<typeof setTimeout> | null;
  polling: boolean;
  /** 本轮等待期间最近一次真实探测失败快照（超时退出 launching 时回落用）。 */
  lastFailure: BridgeConnectionSnapshot | null;
}

let client: BridgeClient | null = null;
let sessions: TranslationSessionManager | null = null;
/** 进行中的连接建立：并发触发复用同一份，避免建出第二条 native messaging 连接并孤立第一个客户端。 */
let pendingEnsure: Promise<BridgeConnectionSnapshot> | null = null;
/** 连接尝试代次：冷启动超时后废弃旧探测结果，避免过期应答覆盖超时引导文案。 */
let bridgeAttemptId = 0;
/** 最近一次连接尝试的结果：宿主未注册等失败态没有客户端实例，需要单独记住供 popup 展示。 */
let lastConnection: BridgeConnectionSnapshot | null = null;
/** 用户在 popup 手动点击「启动 Snapword」后的幂等冷启动等待周期。 */
let launchState: LaunchState | null = null;
/** 已开启翻译的标签页（停止后仍保留译文，关闭还原后才移除）。 */
const translatedTabs = new Set<number>();

/** 连接不可用时的统一提示（失败快照未带文案时兜底）。 */
const BRIDGE_UNAVAILABLE_MESSAGE = '无法连接 Snapword 桌面端。';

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
  // 并发触发（popup + content script 几乎同时到达）复用进行中的连接建立
  if (!pendingEnsure) {
    const current = establishBridge().finally(() => {
      if (pendingEnsure === current) pendingEnsure = null;
    });
    pendingEnsure = current;
  }
  return pendingEnsure;
}

function isLaunchableState(state: BridgeConnectionState): boolean {
  return state === 'app-not-running' || state === 'host-not-registered';
}

function isTerminalLaunchError(state: BridgeConnectionState): boolean {
  return state === 'protocol-mismatch' || state === 'capability-missing';
}

async function establishBridge(): Promise<BridgeConnectionSnapshot> {
  const attemptId = ++bridgeAttemptId;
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
      const snapshot: BridgeConnectionSnapshot = {
        state: 'host-not-registered',
        code: null,
        userMessage: HOST_NOT_REGISTERED_MESSAGE,
        appVersion: null,
        capabilities: [],
      };
      if (attemptId === bridgeAttemptId) {
        lastConnection = snapshot;
      }
      return snapshot;
    }
    throw err;
  }

  client = nextClient;
  const snapshot = await nextClient.connect();
  if (attemptId === bridgeAttemptId) {
    lastConnection = snapshot;
    if (snapshot.state === 'connected') {
      sessions = createTranslationSessionManager({
        bridge: nextClient,
        sendToFrame,
        sendHistory: (record) => nextClient.recordHistory(record),
        notifyLimitReached: (tabId) => broadcastToTab(tabId, { type: 'sw:limit-reached' }),
      });
    }
  }
  return snapshot;
}

function clearLaunchTimers(state: LaunchState): void {
  if (state.pollTimer !== null) {
    clearTimeout(state.pollTimer);
    state.pollTimer = null;
  }
  if (state.timeoutTimer !== null) {
    clearTimeout(state.timeoutTimer);
    state.timeoutTimer = null;
  }
}

function finishLaunchSuccess(): void {
  if (launchState === null) return;
  clearLaunchTimers(launchState);
  launchState = null;
}

function finishLaunchTimeout(state: LaunchState): void {
  if (launchState !== state) return;
  clearLaunchTimers(state);
  launchState = null;
  // 作废任何在途探测：超时后立即展示失败引导，防止过期探测结果覆盖 lastConnection 或阻塞重试
  bridgeAttemptId += 1;
  pendingEnsure = null;
  const staleClient = client;
  client = null;
  sessions = null;
  staleClient?.dispose();

  const fallbackState = state.lastFailure?.state ?? 'app-not-running';
  const launchable = isLaunchableState(fallbackState);
  lastConnection = {
    state: fallbackState,
    code:
      fallbackState === 'app-not-running'
        ? ErrorCode.BRIDGE_APP_NOT_RUNNING
        : (state.lastFailure?.code ?? null),
    userMessage: launchable ? LAUNCH_TIMEOUT_MESSAGE : (state.lastFailure?.userMessage ?? null),
    appVersion: launchable ? null : (state.lastFailure?.appVersion ?? null),
    capabilities: launchable ? [] : (state.lastFailure?.capabilities ?? []),
  };
}

function scheduleNextLaunchPoll(state: LaunchState): void {
  if (launchState !== state) return;
  const remaining = state.deadlineAt - Date.now();
  if (remaining <= 0) {
    finishLaunchTimeout(state);
    return;
  }
  state.pollTimer = setTimeout(
    () => {
      state.pollTimer = null;
      void runLaunchProbe(state);
    },
    Math.min(LAUNCH_POLL_INTERVAL_MS, remaining),
  );
}

async function runLaunchProbe(state: LaunchState): Promise<void> {
  if (launchState !== state || state.polling) return;
  state.polling = true;
  try {
    if (client?.snapshot.state === 'connected') {
      lastConnection = client.snapshot;
      finishLaunchSuccess();
      return;
    }
    const snapshot = await ensureBridge();
    if (launchState !== state) return;
    if (snapshot.state === 'connected') {
      lastConnection = snapshot;
      finishLaunchSuccess();
      // 探测成功仅停留在 connected 就绪态，绝不自动向当前标签页下发 sw:start
      return;
    }
    if (isTerminalLaunchError(snapshot.state)) {
      // 协议不兼容 / 能力缺失属终态错误，立即结束等待并保留真实失败文案，不再空转 30s
      lastConnection = snapshot;
      finishLaunchSuccess();
      return;
    }
    state.lastFailure = snapshot;
  } catch {
    if (launchState !== state) return;
    state.lastFailure = {
      state: 'app-not-running',
      code: ErrorCode.BRIDGE_APP_NOT_RUNNING,
      userMessage: describeBridgeError(ErrorCode.BRIDGE_APP_NOT_RUNNING),
      appVersion: null,
      capabilities: [],
    };
  } finally {
    state.polling = false;
  }
  scheduleNextLaunchPoll(state);
}

/** 进入（或幂等复用）30 秒冷启动等待与 1.5 秒间隔探测周期。 */
function launchApp(): PopupStatus {
  if (client?.snapshot.state === 'connected') {
    finishLaunchSuccess();
    return getStatus(null);
  }
  if (launchState !== null) {
    return getStatus(null);
  }

  const current = client?.snapshot ?? lastConnection;
  const previousFailure = current && isLaunchableState(current.state) ? current : null;

  const state: LaunchState = {
    deadlineAt: Date.now() + LAUNCH_TIMEOUT_MS,
    pollTimer: null,
    timeoutTimer: null,
    polling: false,
    lastFailure: previousFailure,
  };
  launchState = state;
  state.timeoutTimer = setTimeout(() => {
    finishLaunchTimeout(state);
  }, LAUNCH_TIMEOUT_MS);
  scheduleNextLaunchPoll(state);
  return getStatus(null);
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
  // 冷启动等待期间不发起并发探测，也不自动弹协议
  if (launchState !== null) {
    broadcastToTab(tabId, { type: 'sw:notice', message: LAUNCHING_APP_MESSAGE });
    return;
  }

  try {
    const snapshot = await ensureBridge();
    if (snapshot.state !== 'connected' || !sessions) {
      broadcastToTab(tabId, {
        type: 'sw:notice',
        message: snapshot.userMessage ?? BRIDGE_UNAVAILABLE_MESSAGE,
      });
      return;
    }

    // 一次性首次告知：非阻断，只提示一次，之后不再打断
    if (await shouldShowFirstRunNotice(createFirstRunNoticeStore(chrome.storage.local))) {
      broadcastToTab(tabId, { type: 'sw:notice', message: FIRST_RUN_NOTICE_MESSAGE });
    }

    const page = await readPageInfo(tabId);

    // await 期间桥接可能已断开：再校验一次，未连接就不建会话、不把标签页标记为已翻译
    const current = client?.snapshot;
    if (current?.state !== 'connected' || !sessions) {
      broadcastToTab(tabId, {
        type: 'sw:notice',
        message: current?.userMessage ?? BRIDGE_UNAVAILABLE_MESSAGE,
      });
      return;
    }

    sessions.startTrigger(tabId, page);
    translatedTabs.add(tabId);
    broadcastToTab(tabId, { type: 'sw:start' });
  } catch {
    // 连接建立抛出非「宿主未注册」异常：必须给用户反馈，不得成为未处理拒绝
    broadcastToTab(tabId, { type: 'sw:notice', message: BRIDGE_UNAVAILABLE_MESSAGE });
  }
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
  const stats = sessions?.stats ?? { inFlight: 0, queued: 0, retrying: 0 };
  if (launchState !== null) {
    // 冷启动等待期间持续对外报告 launching，屏蔽中间探测失败以避免闪现矛盾报错
    return {
      bridge: 'launching',
      bridgeMessage: LAUNCHING_APP_MESSAGE,
      appVersion: null,
      translating: tabId !== null && translatedTabs.has(tabId),
      pendingSegments: stats.inFlight + stats.queued + stats.retrying,
    };
  }
  const snapshot = client?.snapshot ?? lastConnection;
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
        if (tabId === undefined) return false;

        if (!sessions) {
          // 会话层尚未建立（桥接从未连接）：分段请求是 fire-and-forget 且页面无超时兜底，
          // 必须回一条明确失败让占位进入失败态，否则占位永久空白
          sendToFrame(
            { tabId, frameId: sender.frameId ?? 0 },
            {
              type: 'sw:error',
              requestId: message.requestId,
              code: ErrorCode.TRANSLATION_ABORTED,
              userMessage: describeBridgeError(ErrorCode.TRANSLATION_ABORTED),
              retryable: false,
            },
          );
          return false;
        }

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
      case 'popup:launch-app':
        sendResponse(launchApp());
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
