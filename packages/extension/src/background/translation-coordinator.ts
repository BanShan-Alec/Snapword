import { ErrorCode } from '@app/shared/constants/error-codes';
import type { BridgeSegmentRequest } from '../bridge/bridge-client';
import { describeBridgeError } from '../bridge/error-messages';
import type {
  SegmentChunkMessage,
  SegmentDoneMessage,
  SegmentErrorMessage,
} from '../shared/extension-messages';

/**
 * 扩展侧翻译编排：单连接并发上限、按 frame 回传、停止/关闭时的「先 abort 在途、再清队列」。
 *
 * 契约：docs/contracts/extension-bridge.md §9 / §10。
 * 额度护栏、视口懒加载、退避重试与历史记账由后续工单补齐，本文件只负责最小可用闭环。
 */

/** B-13 §9：扩展侧同一时刻在途 translate.segment 不得超过 3。 */
const MAX_INFLIGHT_SEGMENTS = 3;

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

/** 编排层只依赖桥接客户端的这两个动作，便于注入假实现做契约测试。 */
export interface CoordinatorBridge {
  translateSegment(request: BridgeSegmentRequest): void;
  abort(requestId: string): void;
}

export interface TranslationCoordinatorOptions {
  bridge: CoordinatorBridge;
  sendToFrame(target: FrameTarget, message: FrameMessage): void;
}

export interface TranslationCoordinator {
  submit(job: SegmentJob): void;
  stopTab(tabId: number): void;
  readonly stats: { inFlight: number; queued: number };
}

interface InFlightSegment {
  target: FrameTarget;
}

export function createTranslationCoordinator(
  options: TranslationCoordinatorOptions,
): TranslationCoordinator {
  const { bridge, sendToFrame } = options;
  const inFlight = new Map<string, InFlightSegment>();
  const queue: SegmentJob[] = [];

  function dispatch(job: SegmentJob): void {
    inFlight.set(job.requestId, { target: job.target });
    bridge.translateSegment({
      requestId: job.requestId,
      text: job.text,
      onChunk: (delta) => {
        sendToFrame(job.target, { type: 'sw:chunk', requestId: job.requestId, delta });
      },
      onDone: (result) => {
        release(job.requestId);
        sendToFrame(job.target, {
          type: 'sw:done',
          requestId: job.requestId,
          text: result.text,
          fromCache: result.fromCache,
        });
      },
      onError: (error) => {
        release(job.requestId);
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

  function release(requestId: string): void {
    inFlight.delete(requestId);
    while (inFlight.size < MAX_INFLIGHT_SEGMENTS && queue.length > 0) {
      const next = queue.shift();
      if (next) dispatch(next);
    }
  }

  return {
    submit(job: SegmentJob): void {
      if (inFlight.size >= MAX_INFLIGHT_SEGMENTS) {
        queue.push(job);
        return;
      }
      dispatch(job);
    },

    stopTab(tabId: number): void {
      // 1) 先真中断在途请求：桌面端用 AbortController 中断上游，避免为看不到的结果付费
      for (const [requestId, segment] of inFlight) {
        if (segment.target.tabId !== tabId) continue;
        bridge.abort(requestId);
      }

      // 2) 再丢弃未发出的队列，并告知对应 frame（否则它会永远等待）
      for (let index = queue.length - 1; index >= 0; index -= 1) {
        const job = queue[index];
        if (!job || job.target.tabId !== tabId) continue;
        queue.splice(index, 1);
        sendToFrame(job.target, {
          type: 'sw:error',
          requestId: job.requestId,
          code: ErrorCode.TRANSLATION_ABORTED,
          userMessage: describeBridgeError(ErrorCode.TRANSLATION_ABORTED),
          retryable: false,
        });
      }
    },

    get stats() {
      return { inFlight: inFlight.size, queued: queue.length };
    },
  };
}
