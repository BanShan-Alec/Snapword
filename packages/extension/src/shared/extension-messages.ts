import type { ErrorCodeType } from '@app/shared/constants/error-codes';

/**
 * 扩展内部消息（service worker ↔ content script ↔ popup）。
 *
 * 与 B-13 桥接消息无关：桥接消息的形状一律取自 `@app/shared/schemas/extension-bridge`，
 * 这里只描述浏览器扩展运行时内部的 chrome.runtime / chrome.tabs 消息。
 */

/** content script → service worker：请求翻译一个已切分的段落。 */
export interface SegmentRequestMessage {
  type: 'cs:segment';
  requestId: string;
  text: string;
}

/** content script → service worker：主 frame 即将卸载（关闭标签页 / 导航离开），要求真中断在途请求。 */
export interface UnloadMessage {
  type: 'cs:unload';
}

/** service worker → content script：流式增量。 */
export interface SegmentChunkMessage {
  type: 'sw:chunk';
  requestId: string;
  delta: string;
}

/** service worker → content script：单段完成。 */
export interface SegmentDoneMessage {
  type: 'sw:done';
  requestId: string;
  text: string;
  fromCache: boolean;
}

/** service worker → content script：单段失败（code 原样透传，不改写）。 */
export interface SegmentErrorMessage {
  type: 'sw:error';
  requestId: string;
  code: ErrorCodeType;
  userMessage: string;
  retryable: boolean;
}

/** service worker → content script：开始扫描并翻译当前 frame。 */
export interface StartMessage {
  type: 'sw:start';
}

/** service worker → content script：停止在途翻译，保留已插入的译文。 */
export interface StopMessage {
  type: 'sw:stop';
}

/** service worker → content script：本次触发触顶，停止调度并回滚未完成的占位。 */
export interface LimitReachedMessage {
  type: 'sw:limit-reached';
}

/** service worker → content script：关闭翻译并还原页面。 */
export interface CloseMessage {
  type: 'sw:close';
}

/** service worker → content script：触发失败时的一次性提示（自动消失，不是常驻 UI）。 */
export interface NoticeMessage {
  type: 'sw:notice';
  message: string;
}

export type ServiceWorkerToContentMessage =
  | SegmentChunkMessage
  | SegmentDoneMessage
  | SegmentErrorMessage
  | StartMessage
  | StopMessage
  | LimitReachedMessage
  | CloseMessage
  | NoticeMessage;

export type ContentToServiceWorkerMessage = SegmentRequestMessage | UnloadMessage;

/** popup → service worker：读取当前连接与翻译状态。 */
export interface PopupStatusRequestMessage {
  type: 'popup:get-status';
  tabId: number | null;
}

/** popup → service worker：用户显式点击「启动 Snapword」，通知后台进入冷启动等待与轮询重连。 */
export interface PopupLaunchAppMessage {
  type: 'popup:launch-app';
}

export type PopupActionMessage =
  | { type: 'popup:translate'; tabId: number }
  | { type: 'popup:stop'; tabId: number }
  | { type: 'popup:close'; tabId: number };

export type PopupToServiceWorkerMessage =
  | PopupStatusRequestMessage
  | PopupLaunchAppMessage
  | PopupActionMessage;

export type BridgeStatus =
  | 'idle'
  | 'connecting'
  | 'launching'
  | 'connected'
  | 'app-not-running'
  | 'host-not-registered'
  | 'protocol-mismatch'
  | 'capability-missing'
  | 'disconnected';

export interface PopupStatus {
  bridge: BridgeStatus;
  /** 连接失败时面向用户的中文提示。 */
  bridgeMessage: string | null;
  appVersion: string | null;
  /** 目标标签页当前是否处于翻译开启状态。 */
  translating: boolean;
  /** 在途 + 排队中的段落数。 */
  pendingSegments: number;
}
