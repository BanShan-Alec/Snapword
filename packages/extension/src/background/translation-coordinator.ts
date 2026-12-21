import { ErrorCode, type ErrorCodeType } from '@app/shared/constants/error-codes';
import {
  EXTENSION_BRIDGE_BUSY_BACKOFF_MS,
  EXTENSION_BRIDGE_MAX_CONCURRENT_SEGMENTS,
} from '@app/shared/schemas/extension-bridge';
import type { BridgeSegmentRequest } from '../bridge/bridge-client';
import { describeBridgeError } from '../bridge/error-messages';
import type {
  SegmentChunkMessage,
  SegmentDoneMessage,
  SegmentErrorMessage,
} from '../shared/extension-messages';

/**
 * 扩展侧翻译编排：受控并发队列、BRIDGE_BUSY 退避重试、按 frame 回传，
 * 以及停止/关闭时的「先 abort 在途、再清队列」。
 *
 * 契约：docs/contracts/extension-bridge.md §9 / §10。
 * 并发上限与退避时长的真源是 `@app/shared/schemas/extension-bridge`（B-13 §9 / B-04 §9.1）。
 */

export interface FrameTarget {
  tabId: number;
  frameId: number;
}

export type FrameMessage = SegmentChunkMessage | SegmentDoneMessage | SegmentErrorMessage;

export interface SegmentJob {
  target: FrameTarget;
  requestId: string;
  text: string;
}

/** 单个请求分段的最终结算结果（重试中的分段不结算）。 */
export type SegmentOutcome =
  | { status: 'done'; fromCache: boolean }
  | { status: 'error'; code: ErrorCodeType; retryable: boolean };

/** 编排层只依赖桥接客户端的这两个动作，便于注入假实现做契约测试。 */
export interface CoordinatorBridge {
  translateSegment(request: BridgeSegmentRequest): void;
  abort(requestId: string): void;
}

/** 会话层（额度计数与历史记账）通过观察者感知编排状态，不反向依赖编排实现。 */
export interface CoordinatorObserver {
  /** 分段**首次**真正发给主进程（入队计费口径以此为准；BRIDGE_BUSY 退避重发不重复计入）。 */
  onDispatched?(job: SegmentJob): void;
  onSettled?(job: SegmentJob, outcome: SegmentOutcome): void;
  /** 该标签页已无在途、排队与退避中的分段。 */
  onIdle?(tabId: number): void;
}

export interface TranslationCoordinatorOptions {
  bridge: CoordinatorBridge;
  sendToFrame(target: FrameTarget, message: FrameMessage): void;
  observer?: CoordinatorObserver;
  /** 桥接侧 requestId 生成：同一分段重试必须换新 ID（B-13 §7.1 单连接内不可复用）。 */
  createBridgeRequestId?: (job: SegmentJob, attempt: number) => string;
  /** 退避定时器；返回取消函数。默认 setTimeout。 */
  schedule?: (callback: () => void, delayMs: number) => () => void;
  maxConcurrentSegments?: number;
  busyBackoffMs?: number;
  maxBusyRetries?: number;
}

export interface TranslationCoordinator {
  submit(job: SegmentJob): void;
  stopTab(tabId: number): void;
  readonly stats: { inFlight: number; queued: number; retrying: number };
}

interface QueueEntry {
  job: SegmentJob;
  attempt: number;
}

interface RetryEntry extends QueueEntry {
  cancel: () => void;
}

/** B-13 §9 只规定退避时长，未规定重试次数：上限 3 次后按 retryable 失败回传，避免无限重试。 */
const DEFAULT_MAX_BUSY_RETRIES = 3;

function defaultBridgeRequestId(job: SegmentJob, attempt: number): string {
  return attempt === 1 ? job.requestId : `${job.requestId}#${attempt}`;
}

function defaultSchedule(callback: () => void, delayMs: number): () => void {
  const timer = setTimeout(callback, delayMs);
  return () => clearTimeout(timer);
}

export function createTranslationCoordinator(
  options: TranslationCoordinatorOptions,
): TranslationCoordinator {
  const { bridge, sendToFrame, observer } = options;
  const createBridgeRequestId = options.createBridgeRequestId ?? defaultBridgeRequestId;
  const schedule = options.schedule ?? defaultSchedule;
  const maxConcurrent = options.maxConcurrentSegments ?? EXTENSION_BRIDGE_MAX_CONCURRENT_SEGMENTS;
  const busyBackoffMs = options.busyBackoffMs ?? EXTENSION_BRIDGE_BUSY_BACKOFF_MS;
  const maxBusyRetries = options.maxBusyRetries ?? DEFAULT_MAX_BUSY_RETRIES;

  const inFlight = new Map<string, QueueEntry>();
  const queue: QueueEntry[] = [];
  const retries = new Set<RetryEntry>();
  const pendingByTab = new Map<number, number>();

  function track(tabId: number): void {
    pendingByTab.set(tabId, (pendingByTab.get(tabId) ?? 0) + 1);
  }

  function untrack(tabId: number): void {
    const remaining = (pendingByTab.get(tabId) ?? 0) - 1;
    if (remaining > 0) {
      pendingByTab.set(tabId, remaining);
      return;
    }
    pendingByTab.delete(tabId);
    observer?.onIdle?.(tabId);
  }

  function pump(): void {
    while (inFlight.size < maxConcurrent && queue.length > 0) {
      const next = queue.shift();
      if (next) dispatch(next);
    }
  }

  function settle(bridgeRequestId: string, outcome: SegmentOutcome): void {
    const entry = inFlight.get(bridgeRequestId);
    if (!entry) return;
    inFlight.delete(bridgeRequestId);
    observer?.onSettled?.(entry.job, outcome);
    untrack(entry.job.target.tabId);
    pump();
  }

  function retryAfterBackoff(entry: QueueEntry): void {
    const retried: RetryEntry = {
      job: entry.job,
      attempt: entry.attempt + 1,
      cancel: () => {},
    };
    retried.cancel = schedule(() => {
      if (!retries.delete(retried)) return;
      queue.unshift(retried);
      pump();
    }, busyBackoffMs);
    retries.add(retried);
  }

  function dispatch(entry: QueueEntry): void {
    const { job } = entry;
    const bridgeRequestId = createBridgeRequestId(job, entry.attempt);
    inFlight.set(bridgeRequestId, entry);
    // 只有首次派发计入记账：BRIDGE_BUSY 退避重发是同一分段的第二次发送，
    // 不得重复计入 chars / segments / 估算 token
    if (entry.attempt === 1) observer?.onDispatched?.(job);

    bridge.translateSegment({
      requestId: bridgeRequestId,
      text: job.text,
      onChunk: (delta) => {
        sendToFrame(job.target, { type: 'sw:chunk', requestId: job.requestId, delta });
      },
      onDone: (result) => {
        if (!inFlight.has(bridgeRequestId)) return;
        settle(bridgeRequestId, { status: 'done', fromCache: result.fromCache });
        sendToFrame(job.target, {
          type: 'sw:done',
          requestId: job.requestId,
          text: result.text,
          fromCache: result.fromCache,
        });
      },
      onError: (error) => {
        if (!inFlight.has(bridgeRequestId)) return;
        // B-13 §9：桥接繁忙是主进程防呆，扩展侧退避后重发同一分段，不算失败
        if (error.code === ErrorCode.BRIDGE_BUSY && entry.attempt <= maxBusyRetries) {
          inFlight.delete(bridgeRequestId);
          retryAfterBackoff(entry);
          pump();
          return;
        }
        settle(bridgeRequestId, {
          status: 'error',
          code: error.code,
          retryable: error.retryable,
        });
        sendToFrame(job.target, {
          type: 'sw:error',
          requestId: job.requestId,
          code: error.code,
          userMessage: error.userMessage,
          retryable: error.retryable,
        });
      },
    });
  }

  function abortQueued(tabId: number): void {
    for (let index = queue.length - 1; index >= 0; index -= 1) {
      const entry = queue[index];
      if (!entry || entry.job.target.tabId !== tabId) continue;
      queue.splice(index, 1);
      sendToFrame(entry.job.target, {
        type: 'sw:error',
        requestId: entry.job.requestId,
        code: ErrorCode.TRANSLATION_ABORTED,
        userMessage: describeBridgeError(ErrorCode.TRANSLATION_ABORTED),
        retryable: false,
      });
      untrack(tabId);
    }

    for (const entry of [...retries]) {
      if (entry.job.target.tabId !== tabId) continue;
      entry.cancel();
      retries.delete(entry);
      sendToFrame(entry.job.target, {
        type: 'sw:error',
        requestId: entry.job.requestId,
        code: ErrorCode.TRANSLATION_ABORTED,
        userMessage: describeBridgeError(ErrorCode.TRANSLATION_ABORTED),
        retryable: false,
      });
      untrack(tabId);
    }
  }

  return {
    submit(job: SegmentJob): void {
      track(job.target.tabId);
      queue.push({ job, attempt: 1 });
      pump();
    },

    stopTab(tabId: number): void {
      // 1) 先真中断在途请求：桌面端用 AbortController 中断上游，避免为看不到的结果付费
      for (const [bridgeRequestId, entry] of inFlight) {
        if (entry.job.target.tabId !== tabId) continue;
        bridge.abort(bridgeRequestId);
      }

      // 2) 再丢弃未发出的队列与退避中的重试，并告知对应 frame（否则它会永远等待）
      abortQueued(tabId);
    },

    get stats() {
      return { inFlight: inFlight.size, queued: queue.length, retrying: retries.size };
    },
  };
}
