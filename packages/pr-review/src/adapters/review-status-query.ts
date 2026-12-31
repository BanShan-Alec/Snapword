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
const ARTIFACTS_PER_PAGE = 100;
const MAX_ARTIFACT_PAGES = 10;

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
  if (state === 'PENDING' || state === 'EXPECTED' || state === 'REQUESTED') return 'pending';
  return 'failure';
}

function parseOcrArtifactLine(
  line: string,
): { prNumber: number; createdAt: string; runId: string } | null {
  const [name = '', createdAt = '', runId = ''] = line.split('\t');
  const match = /^ocr-review-result-(\d+)-/.exec(name);
  if (!match?.[1] || !/^\d+$/.test(runId)) return null;
  return { prNumber: Number(match[1]), createdAt, runId };
}

/**
 * 解析 `/actions/artifacts` 产物的 TSV 行（`<name>\t<created_at>\t<run_id>`），
 * 为每个 PR 编号选出最新一份未过期 `ocr-review-result-<prNumber>-*` 对应的 workflow run ID。
 */
export function buildLatestOcrRunIdMap(rawTsv: string | null): Map<number, string> {
  const latestByPr = new Map<number, { createdAt: string; runId: string }>();
  if (!rawTsv) return new Map();

  for (const line of rawTsv.split('\n')) {
    const parsed = parseOcrArtifactLine(line);
    if (!parsed) continue;
    const { prNumber, createdAt, runId } = parsed;
    const prev = latestByPr.get(prNumber);
    if (!prev || prev.createdAt.localeCompare(createdAt) <= 0) {
      latestByPr.set(prNumber, { createdAt, runId });
    }
  }

  return new Map([...latestByPr.entries()].map(([prNumber, entry]) => [prNumber, entry.runId]));
}

interface ArtifactPageSummary {
  count: number;
  hasActive: boolean;
  lines: string[];
}

/**
 * 按页拉取未过期的 OCR 产物索引并在以下任一条件满足时立即早停：
 * - 所有目标 PR 均已命中最新未过期 run ID；
 * - 当前页已无未过期产物（GitHub API 默认按 created_at 倒序返回，后续页均为过期记录）；
 * - 已到达最后一页或页数上限。
 */
function fetchLatestOcrRunIdsByPr(
  ownerRepo: string,
  targetPrNumbers: ReadonlySet<number>,
): Map<number, string> {
  const collectedLines: string[] = [];
  const matchedPrs = new Set<number>();

  for (let page = 1; page <= MAX_ARTIFACT_PAGES; page++) {
    const raw = probe('gh', [
      'api',
      `repos/${ownerRepo}/actions/artifacts?per_page=${ARTIFACTS_PER_PAGE}&page=${page}`,
      '--jq',
      `{count: (.artifacts | length), hasActive: ([.artifacts[] | select(.expired != true)] | length > 0), lines: [.artifacts[] | select((.expired != true) and (.name != null) and (.name | startswith("ocr-review-result-")) and .workflow_run != null) | [.name, .created_at, (.workflow_run.id | tostring)] | @tsv]}`,
    ]);
    const summary = safeParseJson<ArtifactPageSummary>(raw);
    if (!summary || summary.count === 0) break;

    for (const line of summary.lines) {
      const parsed = parseOcrArtifactLine(line);
      if (!parsed) continue;
      collectedLines.push(line);
      if (targetPrNumbers.has(parsed.prNumber)) {
        matchedPrs.add(parsed.prNumber);
      }
    }

    if (matchedPrs.size >= targetPrNumbers.size) break;
    if (!summary.hasActive) break;
    if (summary.count < ARTIFACTS_PER_PAGE) break;
  }

  return buildLatestOcrRunIdMap(collectedLines.join('\n'));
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

function buildPrStatus(
  pr: MergedPrSummary,
  checkState: ReviewCheckSnapshot['state'] | null,
  runMetrics?: RunMetrics,
): MergedPrReviewStatus {
  const state = classifyReviewStatus({
    check:
      checkState === null
        ? { present: false, state: 'pending' }
        : { present: true, state: checkState },
    ...(runMetrics !== undefined ? { verdict: runMetrics.verdict } : {}),
  });

  return {
    prNumber: pr.number,
    title: pr.title,
    url: pr.url,
    headRefName: pr.headRefName,
    state,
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

function readMergedPrsReviewStatuses(
  prs: readonly MergedPrSummary[],
  tmpPrefix: string,
): MergedPrReviewStatus[] {
  if (prs.length === 0) return [];

  const snapshots = prs.map((pr) => {
    const check = findReviewCheck(pr.statusCheckRollup ?? []);
    const checkState = check ? normalizeCheckState(check) : null;
    return { pr, checkState };
  });

  // 只有在存在至少一个终态（非 pending）评审 Check 时，才解析 ownerRepo 并按需拉取未过期 artifacts 索引
  const terminalPrNumbers = new Set(
    snapshots
      .filter((item) => item.checkState === 'success' || item.checkState === 'failure')
      .map((item) => item.pr.number),
  );
  if (terminalPrNumbers.size === 0) {
    return snapshots.map(({ pr, checkState }) => buildPrStatus(pr, checkState));
  }

  const ownerRepo = resolveOwnerRepo();
  const runIdsByPr = fetchLatestOcrRunIdsByPr(ownerRepo, terminalPrNumbers);

  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), tmpPrefix));
  try {
    return snapshots.map(({ pr, checkState }) => {
      // 终态都要读取未过期 OCR 产物自证覆盖度：success 也可能是 partial（例如 verify 步骤被跳过）
      const runMetrics =
        checkState === 'success' || checkState === 'failure'
          ? readOcrMetricsForRun(pr.number, runIdsByPr.get(pr.number), cacheDir)
          : undefined;
      return buildPrStatus(pr, checkState, runMetrics);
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
