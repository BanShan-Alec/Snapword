import type { BridgeDisconnectReason, BridgeFrameTransport } from './bridge-client';
import { encodeFrame } from './framing';

/**
 * Chrome Native Messaging 端口 → B-13 帧传输适配器。
 *
 * Chromium 在 Native Messaging 通道两侧自带 4 字节小端长度前缀（B-13 §4 同一线格式），
 * 因此这里只做帧边界对齐：
 * - 出站：剥掉长度前缀，把帧正文以 JSON 对象交给 `port.postMessage`（由 Chromium 补前缀）；
 * - 入站：把端口消息重新包成帧，交给客户端统一的 `decodeFrames` 解码与校验。
 */

export type { BridgeDisconnectReason };

export interface NativeMessagingPortLike {
  postMessage(message: unknown): void;
  onMessage: { addListener(listener: (message: unknown) => void): void };
  onDisconnect: { addListener(listener: () => void): void };
  disconnect(): void;
}

export interface NativeMessagingRuntimeLike {
  connectNative(hostName: string): NativeMessagingPortLike;
  /** 仅在事件回调内有效（Chromium 约定）。 */
  readonly lastError?: { message?: string } | undefined;
}

/** 宿主未注册：`connectNative` 直接抛错，尚未进入 B-13 协议层。 */
export class NativeMessagingHostNotFoundError extends Error {
  constructor(hostName: string, cause?: unknown) {
    super(`未找到 Native Messaging 宿主：${hostName}`);
    this.name = 'NativeMessagingHostNotFoundError';
    this.cause = cause;
  }
}

const FRAME_LENGTH_BYTES = 4;

export function createNativeMessagingTransport(
  runtime: NativeMessagingRuntimeLike,
  hostName: string,
): BridgeFrameTransport {
  let port: NativeMessagingPortLike;
  try {
    port = runtime.connectNative(hostName);
  } catch (err) {
    throw new NativeMessagingHostNotFoundError(hostName, err);
  }

  return {
    write(frame: Uint8Array): void {
      const payload = frame.subarray(FRAME_LENGTH_BYTES);
      port.postMessage(JSON.parse(new TextDecoder().decode(payload)));
    },

    onFrames(listener: (chunk: Uint8Array) => void): void {
      port.onMessage.addListener((message) => {
        listener(encodeFrame(message));
      });
    },

    onDisconnect(listener: (reason: BridgeDisconnectReason) => void): void {
      port.onDisconnect.addListener(() => {
        const message = runtime.lastError?.message ?? '';
        listener(/not found/i.test(message) ? 'host-not-found' : 'closed');
      });
    },

    close(): void {
      port.disconnect();
    },
  };
}
