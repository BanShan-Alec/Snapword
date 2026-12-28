import { ErrorCode, type ErrorCodeType } from '@app/shared/constants/error-codes';
import {
  type BridgeHello,
  type BridgeWelcome,
  EXTENSION_BRIDGE_MAX_INFLIGHT,
  EXTENSION_BRIDGE_PROTOCOL_VERSION,
  type ExtensionToAppMessage,
  extensionToAppMessageSchema,
  type HistoryRecord,
  type TranslateAbort,
  type TranslateSegment,
} from '@app/shared/schemas/extension-bridge';
import type { ModelRef } from '@app/shared/schemas/model-providers';
import type { TranslationInput } from '@app/shared/schemas/translate';
import type { TranslationResult } from '@app/shared/types/translate';
import type { UpsertPageTranslationHistoryInput } from '../db/repository';
import { AppError } from '../errors/app-error';
import { BridgeFrameDecoder, encodeBridgeFrame } from './extension-bridge-framing';
import type { StreamCallbacks } from './translation.service';

export interface BridgeLogger {
  info(message: string, ...args: unknown[]): void;
  warn(message: string, ...args: unknown[]): void;
  error(message: string, ...args: unknown[]): void;
  debug?(message: string, ...args: unknown[]): void;
}

export interface BridgeConnectionLike {
  on(event: 'data', listener: (chunk: Buffer | Uint8Array | string) => void): unknown;
  on(event: 'close', listener: () => void): unknown;
  on(event: 'end', listener: () => void): unknown;
  on(event: 'drain', listener: () => void): unknown;
  on(event: 'error', listener: (err: Error) => void): unknown;
  write(chunk: Uint8Array): boolean;
  end?(): void;
  destroy?(): void;
}

export interface BridgePersona {
  id: string | null;
  name: string | null;
  prompt: string;
}

export type BridgeHistoryRecordInput = Omit<UpsertPageTranslationHistoryInput, 'now'>;

export interface ExtensionBridgeHandlerDeps {
  translate(input: TranslationInput, callbacks: StreamCallbacks): Promise<TranslationResult>;
  resolvePersona(personaId?: string | null): BridgePersona;
  /** 返回场景指派解析后的模型名；未配置返回 null（由上游给出 MODEL_NOT_CONFIGURED）。 */
  resolveModel(modelOverride?: ModelRef): string | null;
  contextVersion(): string;
  cacheLookup(input: { sourceText: string; model: string; contextVersion: string }): string | null;
  cacheStore(input: {
    sourceText: string;
    model: string;
    contextVersion: string;
    resultText: string;
  }): void;
  recordHistory(input: BridgeHistoryRecordInput): void;
  appVersion?: string;
  logger?: BridgeLogger;
  maxInflight?: number;
}

export interface ExtensionBridgeHandlerOptions {
  appVersion?: string;
}

interface ActiveRequest {
  requestId: string;
  controller: AbortController;
  aborted: boolean;
  errorSent: boolean;
}

const EMPTY_LOGGER: BridgeLogger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
};

const CAPABILITIES: BridgeWelcome['capabilities'] = ['translate', 'history'];

const ERROR_CODE_SET: ReadonlySet<string> = new Set(Object.values(ErrorCode));

function toErrorCode(code: string): ErrorCodeType {
  return ERROR_CODE_SET.has(code) ? (code as ErrorCodeType) : ErrorCode.INTERNAL_ERROR;
}

const RETRYABLE_ERROR_CODES: ReadonlySet<string> = new Set([
  ErrorCode.TRANSLATION_RATE_LIMITED,
  ErrorCode.TRANSLATION_NETWORK_ERROR,
  ErrorCode.TRANSLATION_TIMEOUT,
  ErrorCode.TRANSLATION_UPSTREAM_ERROR,
  ErrorCode.BRIDGE_BUSY,
]);

function mapBridgeError(err: unknown): {
  code: ErrorCodeType;
  message: string;
  retryable: boolean;
} {
  if (err instanceof AppError) {
    const code = toErrorCode(err.code);
    return {
      code,
      message: err.message,
      retryable: RETRYABLE_ERROR_CODES.has(code),
    };
  }
  if (err instanceof Error) {
    return { code: ErrorCode.INTERNAL_ERROR, message: err.message, retryable: false };
  }
  return { code: ErrorCode.INTERNAL_ERROR, message: String(err), retryable: false };
}

function extractMessageId(raw: unknown): string {
  if (typeof raw === 'object' && raw !== null) {
    const candidate = (raw as { requestId?: unknown; recordId?: unknown }).requestId;
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      return candidate;
    }
    const recordCandidate = (raw as { recordId?: unknown }).recordId;
    if (typeof recordCandidate === 'string' && recordCandidate.trim().length > 0) {
      return recordCandidate;
    }
  }
  return 'invalid';
}

function protocolMajor(version: string): string {
  return version.split('.')[0] ?? '';
}

/**
 * 单个桥接连接会话（B-13）：握手状态机 + 在途请求上限 + 流式翻译/缓存/取消/历史记账。
 */
export class ExtensionBridgeHandler {
  private readonly stream: BridgeConnectionLike;
  private readonly deps: ExtensionBridgeHandlerDeps;
  private readonly logger: BridgeLogger;
  private readonly appVersion: string;
  private readonly maxInflight: number;
  private readonly decoder = new BridgeFrameDecoder();
  private readonly activeRequests = new Map<string, ActiveRequest>();
  private readonly writeQueue: Buffer[] = [];
  private backpressured = false;

  private handshaken = false;
  private started = false;
  private terminating = false;
  private disconnected = false;

  constructor(
    stream: BridgeConnectionLike,
    deps: ExtensionBridgeHandlerDeps,
    options: ExtensionBridgeHandlerOptions = {},
  ) {
    this.stream = stream;
    this.deps = deps;
    this.logger = deps.logger ?? EMPTY_LOGGER;
    this.appVersion = options.appVersion ?? deps.appVersion ?? '0.0.0';
    this.maxInflight = Math.max(1, deps.maxInflight ?? EXTENSION_BRIDGE_MAX_INFLIGHT);
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.stream.on('data', this.handleData);
    this.stream.on('close', this.handleDisconnect);
    this.stream.on('end', this.handleDisconnect);
    this.stream.on('drain', this.handleDrain);
    this.stream.on('error', this.handleStreamError);
  }

  /** 停止连接并中止该连接全部在途请求（应用退出 / 服务端 stop 使用）。 */
  close(): void {
    this.terminating = true;
    this.abortAllActive();
    if (!this.disconnected) {
      this.disconnected = true;
      try {
        this.stream.destroy?.();
      } catch {
        // 忽略关闭异常
      }
    }
  }

  private readonly handleData = (chunk: Buffer | Uint8Array | string): void => {
    if (this.terminating || this.disconnected) return;
    let payloads: Buffer[];
    try {
      const bytes =
        typeof chunk === 'string'
          ? Buffer.from(chunk, 'utf8')
          : Buffer.isBuffer(chunk)
            ? chunk
            : Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
      payloads = this.decoder.push(bytes);
    } catch (err) {
      this.logger.warn('[ExtensionBridge] 非法帧，关闭连接:', err);
      this.terminateConnection();
      return;
    }

    for (const payload of payloads) {
      if (this.terminating || this.disconnected) return;
      this.handlePayload(payload);
    }
  };

  private readonly handleDisconnect = (): void => {
    if (this.disconnected) return;
    this.disconnected = true;
    this.terminating = true;
    this.writeQueue.length = 0;
    this.backpressured = false;
    this.abortAllActive();
  };

  private readonly handleDrain = (): void => {
    this.backpressured = false;
    this.flushWriteQueue();
  };

  private readonly handleStreamError = (err: Error): void => {
    this.logger.warn('[ExtensionBridge] 连接错误，中止该连接全部在途请求:', err.message);
    this.handleDisconnect();
  };

  private handlePayload(payload: Buffer): void {
    let raw: unknown;
    try {
      raw = JSON.parse(payload.toString('utf8')) as unknown;
    } catch {
      this.sendError('invalid', ErrorCode.VALIDATION_ERROR, '入站消息不是合法 JSON', false);
      return;
    }

    const parsed = extensionToAppMessageSchema.safeParse(raw);
    if (!parsed.success) {
      const message = parsed.error.issues[0]?.message ?? '入站消息不符合 B-13 契约';
      this.sendError(extractMessageId(raw), ErrorCode.VALIDATION_ERROR, message, false);
      return;
    }

    this.handleMessage(parsed.data);
  }

  private handleMessage(message: ExtensionToAppMessage): void {
    if (!this.handshaken) {
      if (message.type !== 'bridge.hello') {
        this.sendError(
          extractMessageId(message),
          ErrorCode.INVALID_PROTOCOL,
          '握手未完成：首条消息必须为 bridge.hello',
          false,
        );
        return;
      }
      this.handleHello(message);
      return;
    }

    switch (message.type) {
      case 'bridge.hello':
        this.sendError(
          'invalid',
          ErrorCode.INVALID_PROTOCOL,
          '重复的 bridge.hello：握手已完成',
          false,
        );
        return;
      case 'translate.segment':
        this.handleSegment(message);
        return;
      case 'translate.abort':
        this.handleAbort(message);
        return;
      case 'history.record':
        this.handleHistoryRecord(message);
        return;
    }
  }

  private handleHello(hello: BridgeHello): void {
    const compatible =
      protocolMajor(hello.protocol) === protocolMajor(EXTENSION_BRIDGE_PROTOCOL_VERSION);
    const welcome: BridgeWelcome = {
      type: 'bridge.welcome',
      protocol: EXTENSION_BRIDGE_PROTOCOL_VERSION,
      appVersion: this.appVersion,
      capabilities: CAPABILITIES,
      compatible,
    };
    this.send(welcome);
    if (!compatible) {
      this.logger.warn(
        `[ExtensionBridge] 协议主版本不兼容：client=${hello.protocol} app=${EXTENSION_BRIDGE_PROTOCOL_VERSION}`,
      );
      this.handshaken = false;
      this.terminating = true;
      this.abortAllActive();
      try {
        this.stream.end?.();
      } catch {
        this.stream.destroy?.();
      }
      return;
    }
    this.handshaken = true;
  }

  private handleSegment(segment: TranslateSegment): void {
    if (this.activeRequests.has(segment.requestId)) {
      this.sendError(
        segment.requestId,
        ErrorCode.VALIDATION_ERROR,
        `requestId "${segment.requestId}" 在本连接内已存在在途请求`,
        false,
      );
      return;
    }
    if (this.activeRequests.size >= this.maxInflight) {
      this.sendError(
        segment.requestId,
        ErrorCode.BRIDGE_BUSY,
        `桥接繁忙：单连接在途请求已达上限 ${this.maxInflight}`,
        true,
      );
      return;
    }

    const active: ActiveRequest = {
      requestId: segment.requestId,
      controller: new AbortController(),
      aborted: false,
      errorSent: false,
    };
    this.activeRequests.set(segment.requestId, active);
    void this.executeSegment(segment, active).finally(() => {
      if (this.activeRequests.get(segment.requestId) === active) {
        this.activeRequests.delete(segment.requestId);
      }
    });
  }

  private async executeSegment(segment: TranslateSegment, active: ActiveRequest): Promise<void> {
    const { requestId, text } = segment;
    try {
      // 客户端 abort 已由 handleAbort 同步回发 TRANSLATION_ABORTED；连接断开后流不可再写。
      if (active.aborted || this.disconnected) return;

      const persona = this.deps.resolvePersona(segment.options?.personaId ?? null);
      if (active.aborted || this.disconnected) return;

      const model = this.deps.resolveModel(segment.options?.modelOverride);
      const contextVersion = this.deps.contextVersion();
      if (active.aborted || this.disconnected) return;

      if (model) {
        let cached: string | null = null;
        try {
          cached = this.deps.cacheLookup({ sourceText: text, model, contextVersion });
        } catch (err) {
          this.logger.warn('[ExtensionBridge] 译文缓存读取失败，按未命中处理:', err);
          cached = null;
        }
        if (cached !== null) {
          if (active.aborted || this.disconnected) return;
          this.sendDone(segment, cached, true);
          this.releaseActive(active);
          return;
        }
      }

      let seq = 0;
      const input: TranslationInput = {
        requestId,
        mode: 'sentence',
        text,
        // B-13 §7.1：网页翻译没有「所在句」，context 一律空串
        context: '',
        personaId: persona.id ?? undefined,
        persona: persona.prompt,
        personaName: persona.name ?? undefined,
        modelOverride: segment.options?.modelOverride,
      };

      const result = await this.deps.translate(input, {
        signal: active.controller.signal,
        onChunk: (delta) => {
          if (active.aborted || this.disconnected || !delta) return;
          this.send({
            type: 'translate.chunk',
            requestId,
            seq: seq++,
            delta,
          });
        },
      });

      if (active.aborted || this.disconnected || active.controller.signal.aborted) return;
      const resultText = result.mode === 'sentence' ? result.data.text : '';
      if (!resultText) {
        throw new AppError('翻译结果为空', ErrorCode.TRANSLATION_EMPTY);
      }

      if (model) {
        try {
          this.deps.cacheStore({ sourceText: text, model, contextVersion, resultText });
        } catch (err) {
          this.logger.warn('[ExtensionBridge] 译文缓存写入失败:', err);
        }
      }
      this.sendDone(segment, resultText, false);
      this.releaseActive(active);
    } catch (err) {
      if (active.aborted || this.disconnected || active.errorSent) return;
      if (active.controller.signal.aborted) return;
      const { code, message, retryable } = mapBridgeError(err);
      active.errorSent = true;
      this.sendError(requestId, code, message, retryable);
      this.releaseActive(active);
    }
  }

  private releaseActive(active: ActiveRequest): void {
    if (this.activeRequests.get(active.requestId) === active) {
      this.activeRequests.delete(active.requestId);
    }
  }

  private handleAbort(abort: TranslateAbort): void {
    const active = this.activeRequests.get(abort.requestId);
    // 未知 requestId 静默忽略（B-13 §7.5）
    if (!active) return;
    active.aborted = true;
    try {
      active.controller.abort();
    } catch {
      // 忽略重复 abort
    }
    if (!active.errorSent && !this.disconnected) {
      active.errorSent = true;
      this.sendError(abort.requestId, ErrorCode.TRANSLATION_ABORTED, '翻译请求已取消', false);
    }
  }

  private handleHistoryRecord(record: HistoryRecord): void {
    try {
      this.deps.recordHistory({
        recordId: record.recordId,
        url: record.url,
        title: record.title,
        chars: record.chars,
        segments: record.segments,
        estimatedTokens: record.estimatedTokens,
        cacheHits: record.cacheHits,
        status: record.status,
        triggerCount: record.triggerCount,
      });
    } catch (err) {
      this.logger.warn('[ExtensionBridge] 网页翻译记录落库失败:', err);
    }
  }

  private sendDone(segment: TranslateSegment, text: string, fromCache: boolean): void {
    this.send({
      type: 'translate.done',
      requestId: segment.requestId,
      text,
      fromCache,
      usage: {
        estimated: true,
        promptChars: segment.text.length,
        outputChars: text.length,
      },
    });
  }

  private sendError(
    requestId: string,
    code: ErrorCodeType,
    message: string,
    retryable: boolean,
  ): void {
    this.send({
      type: 'translate.error',
      requestId: requestId.length > 0 ? requestId : 'invalid',
      code,
      message,
      retryable,
    });
  }

  private send(message: Parameters<typeof encodeBridgeFrame>[0]): void {
    if (this.disconnected) return;
    let frame: Buffer;
    try {
      frame = encodeBridgeFrame(message);
    } catch (err) {
      this.logger.warn('[ExtensionBridge] 出站消息编码失败:', err);
      return;
    }
    if (this.backpressured) {
      this.writeQueue.push(frame);
      return;
    }
    this.writeFrameNow(frame);
  }

  private writeFrameNow(frame: Buffer): void {
    try {
      const flushed = this.stream.write(frame);
      if (!flushed) {
        this.backpressured = true;
      }
    } catch (err) {
      this.logger.warn('[ExtensionBridge] 出站消息写入失败:', err);
      this.handleDisconnect();
    }
  }

  private flushWriteQueue(): void {
    while (this.writeQueue.length > 0 && !this.disconnected) {
      const frame = this.writeQueue.shift();
      if (!frame) break;
      try {
        const flushed = this.stream.write(frame);
        if (!flushed) {
          this.backpressured = true;
          return;
        }
      } catch (err) {
        this.logger.warn('[ExtensionBridge] 出站队列写入失败:', err);
        this.handleDisconnect();
        return;
      }
    }
  }

  private abortAllActive(): void {
    for (const active of this.activeRequests.values()) {
      active.aborted = true;
      try {
        active.controller.abort();
      } catch {
        // 忽略重复 abort
      }
    }
    this.activeRequests.clear();
  }

  private terminateConnection(): void {
    this.terminating = true;
    this.abortAllActive();
    try {
      this.stream.end?.();
    } catch {
      try {
        this.stream.destroy?.();
      } catch {
        // 忽略关闭异常
      }
    }
  }
}
