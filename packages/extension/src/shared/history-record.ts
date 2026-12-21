import type { HistoryRecord, HistoryRecordStatus } from '@app/shared/schemas/extension-bridge';
import { estimateTokens } from './estimate';

/**
 * 两步网页翻译历史记账（B-13 §7.6 / ADR-0014 §8）。
 *
 * 触发时先发一条 `status: 'running'`，收尾时用**同一 recordId** 再发一条终态并带上累计值；
 * 主进程按 recordId upsert，因此这里只负责「同一轮触发内累计值一致」。
 *
 * 记账器本身只做累计，不锁定终态：视口懒加载会在一次触发内分多批入队，
 * 何时提交终态由会话层决定。
 */

const MAX_TITLE_CHARS = 200;
const MAX_URL_CHARS = 2048;

export interface HistoryRecorderOptions {
  recordId: string;
  url: string;
  title: string;
  /** 合并窗口内的累计触发次数；缺省 1（主进程在窗口合并时自行 +1）。 */
  triggerCount?: number;
}

export interface HistoryRecorder {
  /** 第一步：status 为 running 的记录。 */
  begin(): HistoryRecord;
  /** 按当前累计值生成任意状态的记录（收尾、或懒加载再次入队后重新标记 running）。 */
  snapshot(status: HistoryRecordStatus): HistoryRecord;
  /** 一个请求分段实际入队：累计字符数与分段数。 */
  recordEnqueued(chars: number): void;
  /** 一个请求分段以 `fromCache: true` 完成：累计缓存命中段数。 */
  recordCacheHit(): void;
}

export function createHistoryRecorder(options: HistoryRecorderOptions): HistoryRecorder {
  const { recordId } = options;
  const url = options.url.slice(0, MAX_URL_CHARS);
  const title = options.title.slice(0, MAX_TITLE_CHARS);
  const triggerCount = options.triggerCount ?? 1;

  let chars = 0;
  let segments = 0;
  let cacheHits = 0;

  function snapshot(status: HistoryRecordStatus): HistoryRecord {
    return {
      type: 'history.record',
      recordId,
      url,
      title,
      chars,
      segments,
      estimatedTokens: estimateTokens(chars),
      cacheHits,
      status,
      triggerCount,
    };
  }

  return {
    begin(): HistoryRecord {
      return snapshot('running');
    },

    snapshot,

    recordEnqueued(enqueuedChars: number): void {
      chars += enqueuedChars;
      segments += 1;
    },

    recordCacheHit(): void {
      cacheHits += 1;
    },
  };
}
