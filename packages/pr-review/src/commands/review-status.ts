import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fetchOcrResult } from '../core/ocr.ts';
import {
  classifyReviewStatus,
  formatElapsedMs,
  formatFindingsBySeverity,
  formatTokensCompact,
  isClosingBranch,
  type ReviewCheckSnapshot,
  type ReviewStatusReport,
  type ReviewStatusState,
  summarizeReviewStatus,
  type TicketPrReviewStatus,
} from '../core/review-status.ts';
import { extractRunMetrics, type RunMetrics } from '../core/run-metrics.ts';
import { parseArgs } from '../utils/args.ts';
import { ensureGh, resolveOwnerRepo } from '../utils/git.ts';
import { probe, safeParseJson } from '../utils/process.ts';

const REVIEW_CHECK_NAME = 'AI Code Review';
const REVIEW_WORKFLOW_NAME = 'OpenCodeReview';

export const REVIEW_STATUS_USAGE = `
用法: pnpm pr-review review-status --spec-branch <branch> [--json]

单次分组列出指定规格分支下已合入 Ticket PR（决定 Ready gate）与 Closing PR（不计入 Ready gate，供合并 Spec PR 前检查）的异步评审状态（不等待、不轮询）。

选项:
  --spec-branch <branch>  目标规格分支（必填，例如 spec/my-spec）
  --json                  以 JSON 格式输出结果
  -h, --help              显示本命令帮助信息
`.trimStart();

interface RollupEntry {
  name?: string;
  context?: string;
  status?: string;
  conclusion?: string | null;
  state?: string;
  workflowName?: string;
}

interface MergedPrSummary {
  number: number;
  title: string;
  url: string;
  headRefName?: string;
}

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

function findReviewCheck(entries: RollupEntry[]): RollupEntry | undefined {
  return entries.find(
    (entry) =>
      entry.name === REVIEW_CHECK_NAME ||
      entry.context === REVIEW_CHECK_NAME ||
      entry.workflowName === REVIEW_WORKFLOW_NAME,
  );
}

function normalizeCheckState(entry: RollupEntry): ReviewCheckSnapshot['state'] {
  const status = (entry.status ?? '').toUpperCase();
  const conclusion = (entry.conclusion ?? '').toUpperCase();
  const state = (entry.state ?? '').toUpperCase();

  if (status) {
    if (status !== 'COMPLETED') return 'pending';
    if (conclusion === 'SUCCESS') return 'success';
    return 'failure';
  }
  if (state === 'SUCCESS') return 'success';
  if (state === 'PENDING' || state === 'EXPECTED') return 'pending';
  return 'failure';
}

function readLatestOcrMetrics(
  ownerRepo: string,
  prNumber: number,
  cacheDir: string,
): RunMetrics | undefined {
  const raw = probe('gh', [
    'api',
    '--paginate',
    `repos/${ownerRepo}/actions/artifacts?per_page=100`,
    '--jq',
    `.artifacts[] | select(.name | startswith("ocr-review-result-${prNumber}-") and .workflow_run != null) | [.created_at, .workflow_run.id] | @tsv`,
  ]);
  if (!raw) return undefined;

  const rows = raw
    .split('\n')
    .map((line) => line.split('\t'))
    .filter((cols) => cols.length >= 2 && /^\d+$/.test(cols[1] ?? ''));
  rows.sort((a, b) => (a[0] ?? '').localeCompare(b[0] ?? ''));
  const runId = rows.at(-1)?.[1];
  if (!runId) return undefined;

  const prCacheDir = path.join(cacheDir, String(prNumber));
  try {
    const result = fetchOcrResult(runId, prCacheDir, { quiet: true });
    return extractRunMetrics(result, { runId });
  } catch {
    return undefined;
  }
}

function readReviewStatus(
  ownerRepo: string,
  pr: MergedPrSummary,
  cacheDir: string,
): TicketPrReviewStatus {
  const rollupRaw = probe('gh', [
    'pr',
    'view',
    String(pr.number),
    '--json',
    'statusCheckRollup',
    '--jq',
    '.statusCheckRollup',
  ]);
  if (rollupRaw === null) {
    throw new Error(`查询 PR #${pr.number} 检查状态失败（gh pr view 无返回）`);
  }
  const entries = safeParseJson<RollupEntry[]>(rollupRaw);
  if (entries === null) {
    throw new Error(`解析 PR #${pr.number} 检查状态失败（输出不是有效 JSON）`);
  }
  const check = findReviewCheck(entries);
  if (!check) {
    return {
      prNumber: pr.number,
      title: pr.title,
      url: pr.url,
      headRefName: pr.headRefName,
      state: classifyReviewStatus({ check: { present: false, state: 'pending' } }),
    };
  }

  const checkState = normalizeCheckState(check);
  // 终态都要读取 OCR 产物自证覆盖度：success 也可能是 partial（例如 verify 步骤被跳过）
  const runMetrics =
    checkState === 'pending' ? undefined : readLatestOcrMetrics(ownerRepo, pr.number, cacheDir);
  return {
    prNumber: pr.number,
    title: pr.title,
    url: pr.url,
    headRefName: pr.headRefName,
    state: classifyReviewStatus({
      check: { present: true, state: checkState },
      ...(runMetrics !== undefined ? { verdict: runMetrics.verdict } : {}),
    }),
    ...(runMetrics !== undefined
      ? {
          metrics: {
            model: runMetrics.model,
            elapsedMs: runMetrics.elapsedMs,
            tokens: runMetrics.tokens,
            coverage: runMetrics.coverage,
            findingsTotal: runMetrics.findingsTotal,
            findingsBySeverity: runMetrics.findingsBySeverity,
          },
        }
      : {}),
  };
}

function formatPrStatusLine(pr: TicketPrReviewStatus): string {
  const metricsPart = pr.metrics
    ? ` — 耗时 ${formatElapsedMs(pr.metrics.elapsedMs)} · token ${formatTokensCompact(pr.metrics.tokens)} · 覆盖 ${pr.metrics.coverage.completed}/${pr.metrics.coverage.selected} · 发现 ${formatFindingsBySeverity(pr.metrics.findingsTotal, pr.metrics.findingsBySeverity)}${pr.metrics.model ? ` · ${pr.metrics.model}` : ''}`
    : ' — 指标 —';
  return `  #${pr.prNumber} ${pr.title} — ${pr.state as ReviewStatusState}${metricsPart}${pr.url ? ` — ${pr.url}` : ''}`;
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

function listMergedPrsForSpecBranch(specBranch: string): MergedPrSummary[] {
  const prsRaw = probe('gh', [
    'pr',
    'list',
    '--base',
    specBranch,
    '--state',
    'merged',
    '--json',
    'number,title,url,headRefName',
    '--limit',
    '100',
  ]);
  if (prsRaw === null) {
    throw new Error('查询已合入 PR 失败（gh pr list 无返回，请检查 gh 认证与网络）');
  }
  const prs = safeParseJson<MergedPrSummary[]>(prsRaw);
  if (prs === null) {
    throw new Error('解析已合入 PR 列表失败（gh pr list 输出不是有效 JSON）');
  }
  return prs;
}

/** 仅查询指定规格分支下已合入 Closing PR 的异步 OCR 状态（供合并 Spec PR 前提醒复用） */
export function queryClosingPrsReviewStatus(specBranch: string): TicketPrReviewStatus[] {
  ensureGh();
  const ownerRepo = resolveOwnerRepo();
  const closingPrs = listMergedPrsForSpecBranch(specBranch).filter((pr) =>
    isClosingBranch(pr.headRefName),
  );
  if (closingPrs.length === 0) return [];

  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-review-closing-'));
  try {
    return closingPrs.map((pr) => readReviewStatus(ownerRepo, pr, cacheDir));
  } finally {
    fs.rmSync(cacheDir, { recursive: true, force: true });
  }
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

  ensureGh();
  const ownerRepo = resolveOwnerRepo();
  const prs = listMergedPrsForSpecBranch(options.specBranch);

  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-review-status-'));
  try {
    const mergedStatuses = prs.map((pr) => readReviewStatus(ownerRepo, pr, cacheDir));
    const report = summarizeReviewStatus(options.specBranch, mergedStatuses);
    if (options.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(formatReviewStatusReport(report));
    }
  } finally {
    fs.rmSync(cacheDir, { recursive: true, force: true });
  }
}
