import { ErrorCode } from '@app/shared/constants/error-codes';
import type { HistoryRecord } from '@app/shared/schemas/extension-bridge';
import { createHistoryRecorder, type HistoryRecorder } from '../shared/history-record';
import {
  createTriggerQuota,
  type TriggerQuota,
  type TriggerQuotaOptions,
} from '../shared/trigger-quota';
import {
  type CoordinatorBridge,
  type CoordinatorObserver,
  createTranslationCoordinator,
  type FrameMessage,
  type FrameTarget,
  type SegmentJob,
  type TranslationCoordinatorOptions,
} from './translation-coordinator';

/**
 * 按标签页隔离的翻译会话：一次触发 = 一份独立额度 + 一条两步历史记录。
 *
 * 契约：docs/contracts/extension-bridge.md §7.6 / §9 / §10，B-04 §9.2。
 * 编排（并发、退避、abort 顺序）委托给 `translation-coordinator`；本文件只负责
 * 「哪些分段可以入队」与「这次触发花了多少、怎么收尾」。
 */

/** 没有进行中的触发时收到分段：页面占位需要一条明确反馈，而不是永远等待。 */
export const NO_ACTIVE_TRIGGER_MESSAGE = '当前页面没有进行中的翻译，请重新触发。';

export interface PageInfo {
  url: string;
  title: string;
}

export interface TranslationSessionManagerOptions {
  bridge: CoordinatorBridge;
  sendToFrame(target: FrameTarget, message: FrameMessage): void;
  sendHistory(record: HistoryRecord): void;
  /** 触顶时通知页面（页内提示 + 回滚未完成占位）。 */
  notifyLimitReached(tabId: number): void;
  createRecordId?: () => string;
  quota?: TriggerQuotaOptions;
  schedule?: TranslationCoordinatorOptions['schedule'];
  maxConcurrentSegments?: number;
  busyBackoffMs?: number;
  maxBusyRetries?: number;
}

export interface TranslationSessionManager {
  /** 显式触发：全新额度 + 新 recordId，先发一条 running。 */
  startTrigger(tabId: number, page: PageInfo): void;
  /** 页面请求翻译一个分段；无会话或已触顶时拒绝。 */
  submit(job: SegmentJob): void;
  /** 用户停止 / 关闭还原 / 标签页卸载：先 abort 在途再清队列，并按同一 recordId 收尾。 */
  stop(tabId: number): void;
  hasSession(tabId: number): boolean;
  readonly stats: { inFlight: number; queued: number; retrying: number };
}

interface Session {
  recorder: HistoryRecorder;
  quota: TriggerQuota;
  /** 本轮已结算为失败的分段数（决定收尾是 ok 还是 partial）。 */
  failed: number;
  /** 已提交终态；视口懒加载再次入队时会重新标记 running。 */
  settled: boolean;
  /** 页面 URL 缺失时不提交历史（B-13 §7.6 要求 url 非空）。 */
  recordable: boolean;
}

export function createTranslationSessionManager(
  options: TranslationSessionManagerOptions,
): TranslationSessionManager {
  const { sendToFrame, sendHistory, notifyLimitReached } = options;
  const createRecordId = options.createRecordId ?? (() => crypto.randomUUID());
  const sessions = new Map<number, Session>();

  function record(session: Session, record: HistoryRecord): void {
    if (!session.recordable) return;
    sendHistory(record);
  }

  const observer: CoordinatorObserver = {
    onDispatched(job) {
      // 记账口径是「实际发给主进程」：排队后被丢弃的分段不产生费用，也不计入
      sessions.get(job.target.tabId)?.recorder.recordEnqueued(job.text.length);
    },
    onSettled(job, outcome) {
      const session = sessions.get(job.target.tabId);
      if (!session) return;
      if (outcome.status === 'done') {
        if (outcome.fromCache) session.recorder.recordCacheHit();
        return;
      }
      session.failed += 1;
    },
    onIdle(tabId) {
      const session = sessions.get(tabId);
      if (!session || session.settled) return;
      session.settled = true;
      record(session, session.recorder.snapshot(session.failed > 0 ? 'partial' : 'ok'));
    },
  };

  const coordinator = createTranslationCoordinator({
    bridge: options.bridge,
    sendToFrame,
    observer,
    schedule: options.schedule,
    maxConcurrentSegments: options.maxConcurrentSegments,
    busyBackoffMs: options.busyBackoffMs,
    maxBusyRetries: options.maxBusyRetries,
  });

  function reject(job: SegmentJob): void {
    sendToFrame(job.target, {
      type: 'sw:error',
      requestId: job.requestId,
      code: ErrorCode.TRANSLATION_ABORTED,
      userMessage: NO_ACTIVE_TRIGGER_MESSAGE,
      retryable: false,
    });
  }

  /**
   * 收尾一个会话：先定终态再 stopTab。
   *
   * `stopTab` 清队列 / 退避重试时会经 untrack 触发 `onIdle`；若会话仍在 Map 且未收尾，
   * onIdle 会先补发一条 `ok` 再被 `aborted` / `limit-reached` 覆盖。因此这里先把会话
   * 标记为已收尾并移出 Map，再真中断在途请求。
   */
  function settleSession(tabId: number, session: Session): boolean {
    const alreadySettled = session.settled;
    session.settled = true;
    sessions.delete(tabId);
    return !alreadySettled;
  }

  function endSession(tabId: number, session: Session): void {
    const shouldRecord = settleSession(tabId, session);
    // B-13 §10：先真中断在途请求，再清空未发队列
    coordinator.stopTab(tabId);
    // 已提交终态（ok / partial）的会话不再改写：停止、关闭还原、关闭标签页与再次触发
    // 都不得用 aborted 把主进程按 recordId upsert 的终态覆盖掉
    if (!shouldRecord) return;
    record(session, session.recorder.snapshot('aborted'));
  }

  return {
    startTrigger(tabId, page) {
      const existing = sessions.get(tabId);
      if (existing) endSession(tabId, existing);

      const session: Session = {
        recorder: createHistoryRecorder({
          recordId: createRecordId(),
          url: page.url,
          title: page.title,
        }),
        quota: createTriggerQuota(options.quota),
        failed: 0,
        settled: false,
        recordable: page.url.trim().length > 0,
      };
      sessions.set(tabId, session);
      record(session, session.recorder.begin());
    },

    submit(job) {
      const tabId = job.target.tabId;
      const session = sessions.get(tabId);
      if (!session) {
        reject(job);
        return;
      }

      if (!session.quota.tryConsume(job.text.length)) {
        // 触顶：先定终态 → abort 在途 → 清未发队列 → 上报 limit-reached → 页内提示
        const shouldRecord = settleSession(tabId, session);
        coordinator.stopTab(tabId);
        if (shouldRecord) record(session, session.recorder.snapshot('limit-reached'));
        notifyLimitReached(tabId);
        return;
      }

      if (session.settled) {
        session.settled = false;
        record(session, session.recorder.snapshot('running'));
      }
      coordinator.submit(job);
    },

    stop(tabId) {
      const session = sessions.get(tabId);
      if (!session) {
        coordinator.stopTab(tabId);
        return;
      }
      endSession(tabId, session);
    },

    hasSession(tabId) {
      return sessions.has(tabId);
    },

    get stats() {
      return coordinator.stats;
    },
  };
}
