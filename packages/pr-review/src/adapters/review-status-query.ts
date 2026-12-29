import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fetchOcrResult } from '../core/ocr.ts';
import {
  classifyReviewStatus,
  isClosingBranch,
  type MergedPrReviewStatus,
  type ReviewCheckSnapshot,
} from '../core/review-status.ts';
import { extractRunMetrics, type RunMetrics } from '../core/run-metrics.ts';
import { ensureGh, resolveOwnerRepo } from '../utils/git.ts';
import { probe, safeParseJson } from '../utils/process.ts';

const REVIEW_CHECK_NAME = 'AI Code Review';
const REVIEW_WORKFLOW_NAME = 'OpenCodeReview';

export interface RollupEntry {
  name?: string;
  context?: string;
  status?: string;
  conclusion?: string | null;
  state?: string;
  workflowName?: string;
}

export interface MergedPrSummary {
  number: number;
  title: string;
  url: string;
  headRefName?: string;
  statusCheckRollup?: RollupEntry[];
}

export function findReviewCheck(entries: readonly RollupEntry[]): RollupEntry | undefined {
  return entries.find(
    (entry) =>
      entry.name === REVIEW_CHECK_NAME ||
      entry.context === REVIEW_CHECK_NAME ||
      entry.workflowName === REVIEW_WORKFLOW_NAME,
  );
}

export function normalizeCheckState(entry: RollupEntry): ReviewCheckSnapshot['state'] {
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

/**
 * 解析 `gh api --paginate .../actions/artifacts` 的 TSV 行（`<name>\t<created_at>\t<run_id>`），
 * 为每个 PR 编号选出最新一份 `ocr-review-result-<prNumber>-*` 对应的 workflow run ID。
 */
export function buildLatestOcrRunIdMap(rawTsv: string | null): Map<number, string> {
  const latestByPr = new Map<number, { createdAt: string; runId: string }>();
  if (!rawTsv) return new Map();

  for (const line of rawTsv.split('\n')) {
    const [name = '', createdAt = '', runId = ''] = line.split('\t');
    const match = name.match(/^ocr-review-result-(\d+)-/);
    if (!match?.[1] || !/^\d+$/.test(runId)) continue;
    const prNumber = Number(match[1]);
    const prev = latestByPr.get(prNumber);
    if (!prev || prev.createdAt.localeCompare(createdAt) <= 0) {
      latestByPr.set(prNumber, { createdAt, runId });
    }
  }

  return new Map([...latestByPr.entries()].map(([prNumber, entry]) => [prNumber, entry.runId]));
}

function fetchLatestOcrRunIdsByPr(ownerRepo: string): Map<number, string> {
  const raw = probe('gh', [
    'api',
    '--paginate',
    `repos/${ownerRepo}/actions/artifacts?per_page=100`,
    '--jq',
    `.artifacts[] | select((.name != null) and (.name | startswith("ocr-review-result-")) and .workflow_run != null) | [.name, .created_at, .workflow_run.id] | @tsv`,
  ]);
  return buildLatestOcrRunIdMap(raw);
}

function readOcrMetricsForRun(
  prNumber: number,
  runId: string | undefined,
  cacheDir: string,
): RunMetrics | undefined {
  if (!runId) return undefined;
  const prCacheDir = path.join(cacheDir, String(prNumber));
  try {
    const result = fetchOcrResult(runId, prCacheDir, { quiet: true });
    return extractRunMetrics(result, { runId });
  } catch {
    return undefined;
  }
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
    'number,title,url,headRefName,statusCheckRollup',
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

function readMergedPrsReviewStatuses(
  prs: readonly MergedPrSummary[],
  tmpPrefix: string,
): MergedPrReviewStatus[] {
  if (prs.length === 0) return [];

  const snapshots = prs.map((pr) => {
    const check = findReviewCheck(pr.statusCheckRollup ?? []);
    const checkState = check ? normalizeCheckState(check) : null;
    return { pr, check, checkState };
  });

  // 只有在存在至少一个终态（非 pending）评审 Check 时，才解析 ownerRepo 并一次性拉取 artifacts 索引
  const hasTerminalReviewCheck = snapshots.some(
    (item) => item.checkState === 'success' || item.checkState === 'failure',
  );
  if (!hasTerminalReviewCheck) {
    return snapshots.map(({ pr, checkState }) => ({
      prNumber: pr.number,
      title: pr.title,
      url: pr.url,
      headRefName: pr.headRefName,
      state: classifyReviewStatus({
        check: { present: checkState !== null, state: checkState ?? 'pending' },
      }),
    }));
  }

  const ownerRepo = resolveOwnerRepo();
  const runIdsByPr = fetchLatestOcrRunIdsByPr(ownerRepo);

  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), tmpPrefix));
  try {
    return snapshots.map(({ pr, checkState }) => {
      if (checkState === null) {
        return {
          prNumber: pr.number,
          title: pr.title,
          url: pr.url,
          headRefName: pr.headRefName,
          state: classifyReviewStatus({ check: { present: false, state: 'pending' } }),
        };
      }
      // 终态都要读取 OCR 产物自证覆盖度：success 也可能是 partial（例如 verify 步骤被跳过）
      const runMetrics =
        checkState === 'pending'
          ? undefined
          : readOcrMetricsForRun(pr.number, runIdsByPr.get(pr.number), cacheDir);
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
    });
  } finally {
    fs.rmSync(cacheDir, { recursive: true, force: true });
  }
}

/** 查询指定规格分支下全部已合入 PR（Ticket PR + Closing PR）的异步 OCR 状态 */
export function querySpecBranchReviewStatus(specBranch: string): MergedPrReviewStatus[] {
  ensureGh();
  const prs = listMergedPrsForSpecBranch(specBranch);
  return readMergedPrsReviewStatuses(prs, 'pr-review-status-');
}

/**
 * 仅查询指定规格分支下已合入 Closing PR 的异步 OCR 状态（供合并 Spec PR 前非阻塞提醒使用）。
 * 任意失败均以 Error 抛出而非调用 process.exit，确保调用方 try/catch 可安全降级为警告。
 */
export function queryClosingPrsReviewStatus(specBranch: string): MergedPrReviewStatus[] {
  const closingPrs = listMergedPrsForSpecBranch(specBranch).filter((pr) =>
    isClosingBranch(pr.headRefName),
  );
  return readMergedPrsReviewStatuses(closingPrs, 'pr-review-closing-');
}
