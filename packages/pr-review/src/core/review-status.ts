import type { RunVerdict } from './run-metrics.ts';

/**
 * 单个已合入 Ticket PR 的异步远端评审状态（对齐 implement-spec PR-MODE 的五种状态）。
 *
 * 判定来源分两层：Check Run 决定排队/进行中/终态，OCR 产物裁决决定成功或失败是否伴随
 * `partial coverage`。没有匹配的远端评审 Check Run 时按 `queued` 处理。
 */
export type ReviewStatusState =
  | 'queued'
  | 'in progress'
  | 'finished with full coverage'
  | 'failed'
  | 'partial coverage';

export interface ReviewCheckSnapshot {
  present: boolean;
  state: 'pending' | 'success' | 'failure';
}

export interface ReviewStatusInput {
  check: ReviewCheckSnapshot;
  /** OCR 产物裁决；缺失表示无法读取产物或无需读取 */
  verdict?: RunVerdict;
}

export function classifyReviewStatus(input: ReviewStatusInput): ReviewStatusState {
  if (!input.check.present) return 'queued';
  if (input.check.state === 'pending') return 'in progress';
  if (input.check.state === 'success') {
    return input.verdict === undefined || input.verdict === 'complete'
      ? 'finished with full coverage'
      : 'partial coverage';
  }
  // 失败/取消/超时：若能读到非 complete 的 OCR 产物，说明是评审未覆盖完而非任务本身崩了
  if (input.verdict !== undefined && input.verdict !== 'complete') return 'partial coverage';
  return 'failed';
}

export interface TicketPrReviewStatus {
  prNumber: number;
  title: string;
  url: string;
  headRefName?: string;
  state: ReviewStatusState;
}

export interface ReviewStatusReport {
  specBranch: string;
  ticketPrs: TicketPrReviewStatus[];
  allFinishedWithFullCoverage: boolean;
}

export function summarizeReviewStatus(
  specBranch: string,
  ticketPrs: TicketPrReviewStatus[],
): ReviewStatusReport {
  return {
    specBranch,
    ticketPrs,
    allFinishedWithFullCoverage: ticketPrs.every(
      (pr) => pr.state === 'finished with full coverage',
    ),
  };
}
