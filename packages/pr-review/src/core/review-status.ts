import type { RunCoverage, RunTokens, RunVerdict, SeverityCounts } from './run-metrics.ts';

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

export interface PrOcrMetrics {
  model: string | null;
  elapsedMs: number | null;
  tokens: RunTokens;
  coverage: RunCoverage;
  findingsTotal: number;
  findingsBySeverity: SeverityCounts;
}

export interface MergedPrReviewStatus {
  prNumber: number;
  title: string;
  url: string;
  headRefName?: string;
  state: ReviewStatusState;
  /** OCR 产物未过期且可解析时附带的耗时 / token / 覆盖指标 */
  metrics?: PrOcrMetrics;
}

export interface TicketPrTotals {
  elapsedMs: number | null;
  tokens: RunTokens;
  findingsTotal: number;
  findingsBySeverity: SeverityCounts;
}

export interface ReviewStatusReport {
  specBranch: string;
  ticketPrs: MergedPrReviewStatus[];
  /** 已合入规格分支的 Closing PR（`closing/*`），不计入 Ready gate，供合并 Spec PR 前检查 */
  closingPrs: MergedPrReviewStatus[];
  /** 已合入 Ticket PR 的累计耗时 / token / 发现数（无有效指标产物时省略；全部耗时缺失或非法时为 null） */
  ticketTotals?: TicketPrTotals;
  allFinishedWithFullCoverage: boolean;
}

export function isClosingBranch(headRefName: string | undefined): boolean {
  return typeof headRefName === 'string' && headRefName.startsWith('closing/');
}

/** 判据与 `.github/workflows/open-code-review.yml` 的 `isSpecPr` 保持一致 */
export function isSpecPr(headRefName: string, baseRefName: string, defaultBranch: string): boolean {
  return headRefName.startsWith('spec/') && baseRefName === defaultBranch;
}

export function formatElapsedMs(elapsedMs: number | null): string {
  if (elapsedMs === null || !Number.isFinite(elapsedMs) || elapsedMs < 0) return '—';
  const totalSeconds = Math.round(elapsedMs / 1000);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
}

export function formatTokensCompact(tokens: RunTokens): string {
  const fmt = (n: number) => n.toLocaleString('en-US');
  return `${fmt(tokens.total)}（未命中 ${fmt(tokens.uncachedInput)} / 缓存读 ${fmt(tokens.cacheRead)} / 输出 ${fmt(tokens.output)}）`;
}

export function formatFindingsBySeverity(total: number, counts: SeverityCounts): string {
  const parts = [
    `C ${counts.critical}`,
    `H ${counts.high}`,
    `M ${counts.medium}`,
    `L ${counts.low}`,
  ];
  if (counts.unknown > 0) parts.push(`U ${counts.unknown}`);
  return `${total}（${parts.join(' / ')}）`;
}

export function summarizeTicketMetrics(
  ticketPrs: readonly MergedPrReviewStatus[],
): TicketPrTotals | undefined {
  let totalElapsedMs = 0;
  let hasElapsed = false;
  let hasMetrics = false;
  let findingsTotal = 0;
  const findingsBySeverity: SeverityCounts = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    unknown: 0,
  };
  const tokens: RunTokens = {
    total: 0,
    input: 0,
    output: 0,
    cacheRead: 0,
    uncachedInput: 0,
  };

  for (const pr of ticketPrs) {
    if (!pr.metrics) continue;
    if (
      pr.metrics.elapsedMs !== null &&
      Number.isFinite(pr.metrics.elapsedMs) &&
      pr.metrics.elapsedMs >= 0
    ) {
      totalElapsedMs += pr.metrics.elapsedMs;
      hasElapsed = true;
    }
    tokens.total += pr.metrics.tokens.total;
    tokens.input += pr.metrics.tokens.input;
    tokens.output += pr.metrics.tokens.output;
    tokens.cacheRead += pr.metrics.tokens.cacheRead;
    tokens.uncachedInput += pr.metrics.tokens.uncachedInput;
    findingsTotal += pr.metrics.findingsTotal;
    findingsBySeverity.critical += pr.metrics.findingsBySeverity.critical;
    findingsBySeverity.high += pr.metrics.findingsBySeverity.high;
    findingsBySeverity.medium += pr.metrics.findingsBySeverity.medium;
    findingsBySeverity.low += pr.metrics.findingsBySeverity.low;
    findingsBySeverity.unknown += pr.metrics.findingsBySeverity.unknown;
    hasMetrics = true;
  }

  if (!hasMetrics) return undefined;
  return {
    elapsedMs: hasElapsed ? totalElapsedMs : null,
    tokens,
    findingsTotal,
    findingsBySeverity,
  };
}

export function summarizeReviewStatus(
  specBranch: string,
  mergedPrs: MergedPrReviewStatus[],
): ReviewStatusReport {
  const ticketPrs: MergedPrReviewStatus[] = [];
  const closingPrs: MergedPrReviewStatus[] = [];
  for (const pr of mergedPrs) {
    if (isClosingBranch(pr.headRefName)) {
      closingPrs.push(pr);
    } else {
      ticketPrs.push(pr);
    }
  }
  const ticketTotals = summarizeTicketMetrics(ticketPrs);
  return {
    specBranch,
    ticketPrs,
    closingPrs,
    ...(ticketTotals ? { ticketTotals } : {}),
    allFinishedWithFullCoverage: ticketPrs.every(
      (pr) => pr.state === 'finished with full coverage',
    ),
  };
}

/**
 * 合并 Spec PR 前对已合入 Closing PR 的非阻塞提醒（ADR-0017）：
 * - 未跑完或失败：按约定直接抛弃，不阻塞合并；
 * - 已完成评审：提醒先核实 PR 评论发现，有真问题则先修复后再合并 Spec PR。
 */
export function formatClosingPrMergeAdvice(closingPrs: readonly MergedPrReviewStatus[]): string[] {
  if (closingPrs.length === 0) return [];

  const lines = [`📌 合并 Spec PR 前检查：规格分支存在 ${closingPrs.length} 个已合入 Closing PR：`];
  for (const pr of closingPrs) {
    const urlPart = pr.url ? ` — ${pr.url}` : '';
    if (pr.state === 'finished with full coverage') {
      if (pr.metrics && pr.metrics.findingsTotal > 0) {
        const findings = formatFindingsBySeverity(
          pr.metrics.findingsTotal,
          pr.metrics.findingsBySeverity,
        );
        lines.push(
          `  #${pr.prNumber} ${pr.title} — 已完成评审（发现 ${findings}）：请核实 PR 评论，若有真实问题请先修复后再合并 Spec PR${urlPart}`,
        );
      } else if (pr.metrics) {
        lines.push(`  #${pr.prNumber} ${pr.title} — 已完成评审（0 条发现）${urlPart}`);
      } else {
        lines.push(
          `  #${pr.prNumber} ${pr.title} — 已完成评审（OCR 产物已过期，请查看 PR 评论确认无未核实问题后再合并 Spec PR）${urlPart}`,
        );
      }
    } else {
      lines.push(
        `  #${pr.prNumber} ${pr.title} — ${pr.state}（按约定直接抛弃，不阻塞合并 Spec PR）${urlPart}`,
      );
    }
  }
  return lines;
}
