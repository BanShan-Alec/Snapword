import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fetchOcrResult } from '../core/ocr.ts';
import {
  classifyReviewStatus,
  type ReviewCheckSnapshot,
  type ReviewStatusReport,
  type ReviewStatusState,
  summarizeReviewStatus,
  type TicketPrReviewStatus,
} from '../core/review-status.ts';
import { extractRunMetrics, type RunVerdict } from '../core/run-metrics.ts';
import { ensureGh, resolveOwnerRepo } from '../utils/git.ts';
import { probe, safeParseJson } from '../utils/process.ts';

const REVIEW_CHECK_NAME = 'AI Code Review';
const REVIEW_WORKFLOW_NAME = 'OpenCodeReview';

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
  specBranch?: string;
  json: boolean;
}

export function parseReviewStatusArgs(args: readonly string[]): ReviewStatusOptions {
  let specBranch: string | undefined;
  let json = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--json') {
      json = true;
      continue;
    }
    if (arg === '--spec-branch') {
      specBranch = args[i + 1];
      i++;
      continue;
    }
    if (arg.startsWith('--spec-branch=')) {
      specBranch = arg.slice('--spec-branch='.length);
      continue;
    }
    if (arg.startsWith('--')) {
      throw new Error(`未知参数: ${arg}`);
    }
  }
  return { specBranch, json };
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

function readLatestOcrVerdict(
  ownerRepo: string,
  prNumber: number,
  cacheDir: string,
): RunVerdict | undefined {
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
    return extractRunMetrics(result, { runId }).verdict;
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
  const verdict =
    checkState === 'pending' ? undefined : readLatestOcrVerdict(ownerRepo, pr.number, cacheDir);
  return {
    prNumber: pr.number,
    title: pr.title,
    url: pr.url,
    headRefName: pr.headRefName,
    state: classifyReviewStatus({
      check: { present: true, state: checkState },
      ...(verdict !== undefined ? { verdict } : {}),
    }),
  };
}

export function formatReviewStatusReport(report: ReviewStatusReport): string {
  const lines = [
    `🔍 规格分支 ${report.specBranch} 的已合入 Ticket PR 评审状态（共 ${report.ticketPrs.length} 个）`,
  ];
  for (const pr of report.ticketPrs) {
    lines.push(
      `  #${pr.prNumber} ${pr.title} — ${pr.state as ReviewStatusState}${pr.url ? ` — ${pr.url}` : ''}`,
    );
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
  if (!options.specBranch) {
    throw new Error(
      '缺少 --spec-branch 参数，例如 pnpm pr-review review-status --spec-branch spec/my-spec',
    );
  }

  ensureGh();
  const ownerRepo = resolveOwnerRepo();
  const prsRaw = probe('gh', [
    'pr',
    'list',
    '--base',
    options.specBranch,
    '--state',
    'merged',
    '--json',
    'number,title,url,headRefName',
    '--limit',
    '100',
  ]);
  if (prsRaw === null) {
    throw new Error(`查询已合入 Ticket PR 失败（gh pr list 无返回，请检查 gh 认证与网络）`);
  }
  const prs = safeParseJson<MergedPrSummary[]>(prsRaw);
  if (prs === null) {
    throw new Error('解析已合入 Ticket PR 列表失败（gh pr list 输出不是有效 JSON）');
  }

  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-review-status-'));
  try {
    const ticketPrs = prs.map((pr) => readReviewStatus(ownerRepo, pr, cacheDir));
    const report = summarizeReviewStatus(options.specBranch, ticketPrs);
    if (options.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(formatReviewStatusReport(report));
    }
  } finally {
    fs.rmSync(cacheDir, { recursive: true, force: true });
  }
}
