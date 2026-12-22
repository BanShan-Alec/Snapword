import { querySpecBranchReviewStatus } from '../adapters/review-status-query.ts';
import {
  formatElapsedMs,
  formatFindingsBySeverity,
  formatTokensCompact,
  type MergedPrReviewStatus,
  type ReviewStatusReport,
  summarizeReviewStatus,
} from '../core/review-status.ts';
import { parseArgs } from '../utils/args.ts';

export const REVIEW_STATUS_USAGE = `
用法: pnpm pr-review review-status --spec-branch <branch> [--json]

单次分组列出指定规格分支下已合入 Ticket PR（决定 Ready gate）与 Closing PR（不计入 Ready gate，供合并 Spec PR 前检查）的异步评审状态（不等待、不轮询）。

选项:
  --spec-branch <branch>  目标规格分支（必填，例如 spec/my-spec）
  --json                  以 JSON 格式输出结果
  -h, --help              显示本命令帮助信息
`.trimStart();

export interface ReviewStatusOptions {
  help: boolean;
  specBranch?: string;
  json: boolean;
}

export function parseReviewStatusArgs(args: readonly string[]): ReviewStatusOptions {
  const parsed = parseArgs(args, {
    booleanFlags: ['--json'],
    valueFlags: ['--spec-branch'],
  });
  return {
    help: parsed.help,
    specBranch: parsed.values['--spec-branch'],
    json: parsed.flags['--json'],
  };
}

function formatPrStatusLine(pr: MergedPrReviewStatus): string {
  const metricsPart = pr.metrics
    ? ` — 耗时 ${formatElapsedMs(pr.metrics.elapsedMs)} · token ${formatTokensCompact(pr.metrics.tokens)} · 覆盖 ${pr.metrics.coverage.completed}/${pr.metrics.coverage.selected} · 发现 ${formatFindingsBySeverity(pr.metrics.findingsTotal, pr.metrics.findingsBySeverity)}${pr.metrics.model ? ` · ${pr.metrics.model}` : ''}`
    : ' — 指标 —';
  return `  #${pr.prNumber} ${pr.title} — ${pr.state}${metricsPart}${pr.url ? ` — ${pr.url}` : ''}`;
}

export function formatReviewStatusReport(report: ReviewStatusReport): string {
  const lines = [
    `🔍 规格分支 ${report.specBranch} 的已合入 Ticket PR 评审状态（共 ${report.ticketPrs.length} 个）`,
  ];
  let totalElapsedMs = 0;
  let hasElapsed = false;
  let hasMetrics = false;
  let totalFindings = 0;
  const totalSeverity = { critical: 0, high: 0, medium: 0, low: 0, unknown: 0 };
  const totalTokens = { total: 0, input: 0, output: 0, cacheRead: 0, uncachedInput: 0 };

  for (const pr of report.ticketPrs) {
    lines.push(formatPrStatusLine(pr));
    if (pr.metrics) {
      if (
        pr.metrics.elapsedMs !== null &&
        Number.isFinite(pr.metrics.elapsedMs) &&
        pr.metrics.elapsedMs >= 0
      ) {
        totalElapsedMs += pr.metrics.elapsedMs;
        hasElapsed = true;
      }
      totalTokens.total += pr.metrics.tokens.total;
      totalTokens.input += pr.metrics.tokens.input;
      totalTokens.output += pr.metrics.tokens.output;
      totalTokens.cacheRead += pr.metrics.tokens.cacheRead;
      totalTokens.uncachedInput += pr.metrics.tokens.uncachedInput;
      totalFindings += pr.metrics.findingsTotal;
      totalSeverity.critical += pr.metrics.findingsBySeverity.critical;
      totalSeverity.high += pr.metrics.findingsBySeverity.high;
      totalSeverity.medium += pr.metrics.findingsBySeverity.medium;
      totalSeverity.low += pr.metrics.findingsBySeverity.low;
      totalSeverity.unknown += pr.metrics.findingsBySeverity.unknown;
      hasMetrics = true;
    }
  }
  if (hasElapsed || hasMetrics) {
    const elapsedText = hasElapsed ? formatElapsedMs(totalElapsedMs) : '—';
    const tokenText = hasMetrics ? formatTokensCompact(totalTokens) : '—';
    const findingsText = hasMetrics ? formatFindingsBySeverity(totalFindings, totalSeverity) : '—';
    lines.push(`累计：耗时 ${elapsedText} · token ${tokenText} · 发现 ${findingsText}`);
  }
  if (report.closingPrs.length > 0) {
    lines.push(
      `📌 已合入 Closing PR 评审状态（共 ${report.closingPrs.length} 个，不计入 Ready gate；合并 Spec PR 前核实已完成发现，未完/失败直接抛弃）`,
    );
    for (const pr of report.closingPrs) {
      lines.push(formatPrStatusLine(pr));
    }
  }
  lines.push(
    report.allFinishedWithFullCoverage
      ? '结论：所有已合入 Ticket PR 均为 finished with full coverage'
      : '结论：仍有 Ticket PR 未达到 finished with full coverage（见上方状态）',
  );
  return lines.join('\n');
}

export function runReviewStatus(args: readonly string[]): void {
  const options = parseReviewStatusArgs(args);
  if (options.help) {
    console.log(REVIEW_STATUS_USAGE);
    return;
  }
  if (!options.specBranch) {
    throw new Error(
      '缺少 --spec-branch 参数，例如 pnpm pr-review review-status --spec-branch spec/my-spec',
    );
  }

  const mergedStatuses = querySpecBranchReviewStatus(options.specBranch);
  const report = summarizeReviewStatus(options.specBranch, mergedStatuses);
  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatReviewStatusReport(report));
  }
}
