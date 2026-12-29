import { ErrorCode, type ErrorCodeType } from '@app/shared/constants/error-codes';
import {
  type AppToExtensionMessage,
  appToExtensionMessageSchema,
  type BridgeWelcome,
  EXTENSION_BRIDGE_PROTOCOL_VERSION,
  type ExtensionBridgeCapability,
  type HistoryRecord,
  type TranslateChunk,
  type TranslateDone,
  type TranslateError,
} from '@app/shared/schemas/extension-bridge';
import {
  CAPABILITY_MISSING_MESSAGE,
  describeBridgeError,
  HOST_NOT_REGISTERED_MESSAGE,
} from './error-messages';
import { BridgeFrameError, type DecodedFrames, decodeFrames, encodeFrame } from './framing';

/**
 * B-13 客户端：握手、版本与能力协商、按 requestId 分发流式消息、取消。
 *
 * 契约：docs/contracts/extension-bridge.md §5 / §6 / §7 / §10 / §11。
 * 消息形状与校验一律取自 `@app/shared/schemas/extension-bridge`，本文件不另声明一份；
 * 封帧走本包既有的 `framing.ts`。
 *
 * 一个实例只对应一次连接尝试：进入终态（已连接 / 各类失败 / 已断开）后不再重发 hello，
 * 需要重连时由调用方新建传输与客户端。
 */

/** 断开原因：区分「宿主未注册」与普通断开，供上层给出准确的用户提示。 */
export type BridgeDisconnectReason = 'host-not-found' | 'closed';

/** 字节帧级传输：Chrome Native Messaging 端口或测试假宿主都实现这一接口。 */
export interface BridgeFrameTransport {
  write(frame: Uint8Array): void;
  onFrames(listener: (chunk: Uint8Array) => void): void;
  onDisconnect(listener: (reason: BridgeDisconnectReason) => void): void;
  close(): void;
}

export type BridgeConnectionState =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'app-not-running'
  | 'host-not-registered'
  | 'protocol-mismatch'
  | 'capability-missing'
  | 'disconnected';

export interface BridgeConnectionSnapshot {
  state: BridgeConnectionState;
  /** 协议层给出的原始错误码；宿主未注册 / 正常连接时为 null。 */
  code: ErrorCodeType | null;
  /** 面向用户的中文提示；仅失败态有值。 */
  userMessage: string | null;
  appVersion: string | null;
  capabilities: ExtensionBridgeCapability[];
}

/** 单段失败：保留协议层原始 code 与 message，另附面向用户的文案。 */
export interface BridgeSegmentError {
  code: ErrorCodeType;
  message: string;
  retryable: boolean;
  userMessage: string;
}

export interface BridgeSegmentRequest {
  requestId: string;
  text: string;
  onChunk(delta: string): void;
  onDone(result: { text: string; fromCache: boolean }): void;
  onError(error: BridgeSegmentError): void;
}

export interface BridgeClientOptions {
  transport: BridgeFrameTransport;
  extensionVersion: string;
  /** 握手超时（毫秒）；缺省 10 秒。 */
  handshakeTimeoutMs?: number;
}

export interface BridgeClient {
  readonly snapshot: BridgeConnectionSnapshot;
  connect(): Promise<BridgeConnectionSnapshot>;
  translateSegment(request: BridgeSegmentRequest): void;
  abort(requestId: string): void;
  abortAll(): void;
  /** 两步历史记账（B-13 §7.6）：未连接时静默丢弃，不写已断开的传输。 */
  recordHistory(record: HistoryRecord): void;
  /** 幂等释放资源：清除握手定时器、关闭传输、置为 disconnected，安全 settle 未决 connect 且不触发错误回写。 */
  dispose(): void;
}

/** 未完成握手就发起翻译请求：属于调用方编排错误，不静默丢弃。 */
export class BridgeNotConnectedError extends Error {
  constructor(state: BridgeConnectionState) {
    super(`桥接未处于已连接状态（当前：${state}），不能发起翻译请求`);
    this.name = 'BridgeNotConnectedError';
  }
}

/**
 * 握手超时（B-13 §8 边界澄清）：**连接握手允许扩展侧计时**，单段翻译仍不得由扩展侧计时。
 *
 * 宿主已注册但桌面端挂起（既不回 `bridge.welcome` 也不断开）时，popup 不得永久停在「连接中」。
 */
export const BRIDGE_HANDSHAKE_TIMEOUT_MS = 10_000;

interface PendingSegment {
  request: BridgeSegmentRequest;
  nextSeq: number;
}

function initialSnapshot(): BridgeConnectionSnapshot {
  return {
    state: 'idle',
    code: null,
    userMessage: null,
    appVersion: null,
    capabilities: [],
  };
}

function failureSnapshot(
  code: ErrorCodeType,
  state: BridgeConnectionState,
): BridgeConnectionSnapshot {
  return {
    state,
    code,
    userMessage: describeBridgeError(code),
    appVersion: null,
    capabilities: [],
  };
}

function connectionStateForCode(code: ErrorCodeType): BridgeConnectionState {
  if (code === ErrorCode.BRIDGE_APP_NOT_RUNNING) return 'app-not-running';
  if (code === ErrorCode.BRIDGE_PROTOCOL_MISMATCH) return 'protocol-mismatch';
  return 'disconnected';
}

function segmentError(
  code: ErrorCodeType,
  message: string,
  retryable: boolean,
): BridgeSegmentError {
  return { code, message, retryable, userMessage: describeBridgeError(code) };
}

export function createBridgeClient(options: BridgeClientOptions): BridgeClient {
  const { transport, extensionVersion } = options;
  const handshakeTimeoutMs = options.handshakeTimeoutMs ?? BRIDGE_HANDSHAKE_TIMEOUT_MS;
  const pendingSegments = new Map<string, PendingSegment>();

  let snapshot = initialSnapshot();
  let pendingConnect: Promise<BridgeConnectionSnapshot> | null = null;
  let settleConnect: ((value: BridgeConnectionSnapshot) => void) | null = null;
  let buffer: Uint8Array = new Uint8Array(0);
  let handshakeTimer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  function clearHandshakeTimer(): void {
    if (handshakeTimer === null) return;
    clearTimeout(handshakeTimer);
    handshakeTimer = null;
  }

  function finishConnect(next: BridgeConnectionSnapshot): void {
    clearHandshakeTimer();
    snapshot = next;
    const settle = settleConnect;
    settleConnect = null;
    pendingConnect = null;
    settle?.(next);
  }

  function failPendingSegments(error: BridgeSegmentError): void {
    const entries = [...pendingSegments.values()];
    pendingSegments.clear();
    for (const entry of entries) entry.request.onError(error);
  }

  /**
   * 帧协议错误的统一处置（framing.ts 要求）：丢弃缓冲 + 关闭连接 + 按断开兜底。
   * B-13 §10：连接断开等价于全部 abort，在途请求不得继续在桌面端跑。
   */
  function resetOnFrameError(): void {
    buffer = new Uint8Array(0);
    transport.close();
    handleDisconnect('closed');
  }

  function send(message: unknown): void {
    let frame: Uint8Array;
    try {
      frame = encodeFrame(message);
    } catch (error) {
      if (!(error instanceof BridgeFrameError)) throw error;
      resetOnFrameError();
      return;
    }
    transport.write(frame);
  }

  function handleWelcome(welcome: BridgeWelcome): void {
    if (welcome.compatible === false) {
      transport.close();
      finishConnect(failureSnapshot(ErrorCode.BRIDGE_PROTOCOL_MISMATCH, 'protocol-mismatch'));
      return;
    }
    if (!welcome.capabilities.includes('translate')) {
      transport.close();
      finishConnect({
        state: 'capability-missing',
        code: null,
        userMessage: CAPABILITY_MISSING_MESSAGE,
        appVersion: welcome.appVersion,
        capabilities: welcome.capabilities,
      });
      return;
    }
    finishConnect({
      state: 'connected',
      code: null,
      userMessage: null,
      appVersion: welcome.appVersion,
      capabilities: welcome.capabilities,
    });
  }

  function handleHandshakeMessage(message: AppToExtensionMessage): void {
    if (message.type === 'bridge.welcome') {
      handleWelcome(message);
      return;
    }
    if (message.type === 'translate.error') {
      transport.close();
      finishConnect(failureSnapshot(message.code, connectionStateForCode(message.code)));
    }
    // 握手完成前的 chunk / done 属于协议违例，忽略即可：连接随后会被主进程关闭。
  }

  function failSegment(requestId: string, error: BridgeSegmentError): void {
    const entry = pendingSegments.get(requestId);
    if (!entry) return;
    pendingSegments.delete(requestId);
    entry.request.onError(error);
  }

  function handleChunk(chunk: TranslateChunk): void {
    const entry = pendingSegments.get(chunk.requestId);
    if (!entry) return;
    if (chunk.seq !== entry.nextSeq) {
      send({ type: 'translate.abort', requestId: chunk.requestId });
      failSegment(
        chunk.requestId,
        segmentError(
          ErrorCode.INVALID_PROTOCOL,
          `chunk 序号失序：期望 ${entry.nextSeq}，实际 ${chunk.seq}`,
          false,
        ),
      );
      return;
    }
    entry.nextSeq += 1;
    entry.request.onChunk(chunk.delta);
  }

  function handleDone(done: TranslateDone): void {
    const entry = pendingSegments.get(done.requestId);
    if (!entry) return;
    pendingSegments.delete(done.requestId);
    entry.request.onDone({ text: done.text, fromCache: done.fromCache });
  }

  function handleError(error: TranslateError): void {
    failSegment(error.requestId, segmentError(error.code, error.message, error.retryable));
  }

  function handleFrame(chunk: Uint8Array): void {
    const merged = new Uint8Array(buffer.byteLength + chunk.byteLength);
    merged.set(buffer, 0);
    merged.set(chunk, buffer.byteLength);

    let decoded: DecodedFrames;
    try {
      decoded = decodeFrames(merged);
    } catch (error) {
      if (!(error instanceof BridgeFrameError)) throw error;
      resetOnFrameError();
      return;
    }
    const { messages, rest } = decoded;
    buffer = rest;

    for (const raw of messages) {
      const parsed = appToExtensionMessageSchema.safeParse(raw);
      // 不符合契约的载荷静默丢弃：不得因为一条脏消息打断其它在途请求
      if (!parsed.success) continue;
      const message = parsed.data;

      if (snapshot.state === 'connecting') {
        handleHandshakeMessage(message);
        if (snapshot.state !== 'connecting') return;
        continue;
      }
      if (snapshot.state !== 'connected') continue;

      switch (message.type) {
        case 'translate.chunk':
          handleChunk(message);
          break;
        case 'translate.done':
          handleDone(message);
          break;
        case 'translate.error':
          handleError(message);
          break;
        default:
          // 重复的 welcome：握手已完成，忽略
          break;
      }
    }
  }

  function handleDisconnect(reason: BridgeDisconnectReason): void {
    if (snapshot.state !== 'connected' && snapshot.state !== 'connecting') return;
    const wasConnecting = snapshot.state === 'connecting';
    clearHandshakeTimer();

    snapshot =
      reason === 'host-not-found'
        ? {
            ...initialSnapshot(),
            state: 'host-not-registered',
            userMessage: HOST_NOT_REGISTERED_MESSAGE,
          }
        : { ...initialSnapshot(), state: 'disconnected' };

    // B-13 §10：连接断开等价于全部 abort，扩展不得让在途请求继续在桌面端跑
    failPendingSegments(
      segmentError(ErrorCode.TRANSLATION_ABORTED, '桥接连接已断开，在途请求全部中止', false),
    );

    if (wasConnecting) {
      const settle = settleConnect;
      settleConnect = null;
      pendingConnect = null;
      settle?.(snapshot);
    }
  }

  return {
    get snapshot() {
      return snapshot;
    },

    connect(): Promise<BridgeConnectionSnapshot> {
      if (pendingConnect) return pendingConnect;
      if (snapshot.state !== 'idle') return Promise.resolve(snapshot);

      snapshot = { ...initialSnapshot(), state: 'connecting' };
      pendingConnect = new Promise<BridgeConnectionSnapshot>((resolve) => {
        settleConnect = resolve;
      });
      transport.onFrames(handleFrame);
      transport.onDisconnect(handleDisconnect);
      handshakeTimer = setTimeout(() => {
        handshakeTimer = null;
        if (snapshot.state !== 'connecting') return;
        // 宿主已注册但桌面端无响应：按「桌面端未运行」给出引导文案，不重试
        transport.close();
        finishConnect(
          failureSnapshot(
            ErrorCode.BRIDGE_APP_NOT_RUNNING,
            connectionStateForCode(ErrorCode.BRIDGE_APP_NOT_RUNNING),
          ),
        );
      }, handshakeTimeoutMs);
      send({
        type: 'bridge.hello',
        protocol: EXTENSION_BRIDGE_PROTOCOL_VERSION,
        extensionVersion,
      });
      return pendingConnect;
    },

    translateSegment(request: BridgeSegmentRequest): void {
      if (snapshot.state !== 'connected') {
        throw new BridgeNotConnectedError(snapshot.state);
      }
      if (pendingSegments.has(request.requestId)) {
        throw new Error(`requestId "${request.requestId}" 在本连接内已有在途请求`);
      }
      pendingSegments.set(request.requestId, { request, nextSeq: 0 });
      send({ type: 'translate.segment', requestId: request.requestId, text: request.text });
    },

    abort(requestId: string): void {
      if (!pendingSegments.has(requestId)) return;
      send({ type: 'translate.abort', requestId });
    },

    abortAll(): void {
      for (const requestId of pendingSegments.keys()) {
        send({ type: 'translate.abort', requestId });
      }
    },

    recordHistory(record: HistoryRecord): void {
      if (snapshot.state !== 'connected') return;
      send(record);
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      clearHandshakeTimer();
      pendingSegments.clear();
      const settle = settleConnect;
      settleConnect = null;
      pendingConnect = null;
      snapshot = { ...initialSnapshot(), state: 'disconnected' };
      transport.close();
      settle?.(snapshot);
    },
  };
}
