import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatDashboard } from '../core/dashboard.ts';
import {
  adoptionBySeverity,
  foldRejected,
  loadLedger,
  migrateFromDashboard,
  saveLedger,
} from '../core/decisions.ts';
import { findLatestReviewFile, parseExistingDashboard } from '../core/diff.ts';
import { fetchOcrResult, fetchPrComments, getLatestRunInfo, getRunHeadSha } from '../core/ocr.ts';
import { cleanOldReviewFiles } from '../core/review-storage.ts';
import { extractRunMetrics, formatVerdictLine } from '../core/run-metrics.ts';
import type { CiCheckItem, OcrResult, RunInfo } from '../types.ts';
import {
  ensureGh,
  getCurrentBranch,
  getHeadSha,
  getRepoRoot,
  resolveOwnerRepo,
} from '../utils/git.ts';
import { fail, probe, safeParseJson } from '../utils/process.ts';
import { saveRunMetrics } from './verify-run.ts';

// 产物收敛到 packages/pr-review/reviews 目录
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PACK_ROOT = path.resolve(__dirname, '../..');
const REVIEWS_DIR = path.join(PACK_ROOT, 'reviews');
const ARTIFACT_CACHE_DIR = path.join(REVIEWS_DIR, '.cache');
const METRICS_DIR = path.join(REVIEWS_DIR, 'metrics');
const DECISIONS_FILE = path.join(REVIEWS_DIR, 'decisions.json');

/** 超阈值就提醒拆 PR：评审成本 ≈ 待审文件数 × 每文件 agent 循环，与改动行数几乎无关 */
export const SIZE_HINT_MAX_FILES = 20;
export const SIZE_HINT_MAX_LINES = 400;

export function formatSizeHint(changed: { files: number; lines: number }): string | null {
  const tooManyFiles = changed.files > SIZE_HINT_MAX_FILES;
  const tooManyLines = changed.lines > SIZE_HINT_MAX_LINES;
  if (!tooManyFiles && !tooManyLines) return null;
  return `⚠️ 本次改动 ${changed.files} 个文件 / ${changed.lines} 行，超出评审友好尺寸（参考 Google eng-practices：100 行合理、1000+ 过大、跨 50 个文件通常太大）。建议拆分为更小的 PR，否则覆盖率会被预算截断。`;
}

/** 拉到的轮次必须对应 PR 当前 head，否则很可能在拿旧看板给新代码开药 */
export function shouldWarnHeadMismatch(
  runHeadSha: string | undefined | null,
  prHeadSha: string | undefined | null,
): boolean {
  if (!runHeadSha || !prHeadSha) return false;
  return runHeadSha !== prHeadSha;
}

export function parsePrNumberArg(args: readonly string[]): number | undefined {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--pr') {
      const val = args[i + 1];
      if (!val || !/^[1-9][0-9]*$/.test(val)) {
        fail('无效的 --pr 参数: 请提供正整数 PR 编号，例如 pnpm pr-review pull --pr 93');
      }
      return Number.parseInt(val, 10);
    }
    if (arg.startsWith('--pr=')) {
      const val = arg.slice('--pr='.length);
      if (!/^[1-9][0-9]*$/.test(val)) {
        fail('无效的 --pr 参数: 请提供正整数 PR 编号，例如 pnpm pr-review pull --pr=93');
      }
      return Number.parseInt(val, 10);
    }
  }
  return undefined;
}

export function runPull(prNumberOverride?: number): void {
  ensureGh();

  const currentBranch = getCurrentBranch();
  if (!prNumberOverride && !currentBranch) {
    fail('无法获取当前 Git 分支名');
  }

  const ownerRepo = resolveOwnerRepo();
  const prLookupTarget = prNumberOverride ? String(prNumberOverride) : currentBranch!;

  const prInfoRaw = probe('gh', [
    'pr',
    'view',
    prLookupTarget,
    '--json',
    'number,headRefName,headRefOid,statusCheckRollup,changedFiles,additions,deletions',
  ]);
  const prInfo = safeParseJson<{
    number?: number;
    headRefName?: string;
    headRefOid?: string;
    changedFiles?: number;
    additions?: number;
    deletions?: number;
    statusCheckRollup?: Array<{
      name?: string;
      context?: string;
      status?: string;
      conclusion?: string | null;
      detailsUrl?: string;
      workflowName?: string;
    }>;
  }>(prInfoRaw);

  if (prNumberOverride && !prInfo?.number) {
    fail(`未能找到 PR #${prNumberOverride}`);
  }

  const prNumber: number | null = prInfo?.number ?? prNumberOverride ?? null;
  const branch = prInfo?.headRefName || currentBranch || `pr-${prNumberOverride}`;
  const headSha = prInfo?.headRefOid || getHeadSha();
  const ciChecks: CiCheckItem[] = (prInfo?.statusCheckRollup ?? []).map((c) => ({
    name: c.name ?? c.context ?? 'unknown',
    status: c.status ?? '',
    conclusion: c.conclusion ?? null,
    detailsUrl: c.detailsUrl,
    workflowName: c.workflowName,
  }));

  console.log(`🔍 目标 PR/分支: ${branch} ${prNumber ? `(PR #${prNumber})` : ''}`);

  const sizeHint = formatSizeHint({
    files: prInfo?.changedFiles ?? 0,
    lines: (prInfo?.additions ?? 0) + (prInfo?.deletions ?? 0),
  });
  if (sizeHint) console.warn(sizeHint);

  const runInfo = getLatestRunInfo(branch, prNumber, ownerRepo);

  const runHeadSha = getRunHeadSha(runInfo.id);
  if (shouldWarnHeadMismatch(runHeadSha, headSha)) {
    console.warn(
      `[WARN] 拉到的评审轮次不对应 PR 当前 head（run head ${runHeadSha ?? '未知'} vs ${headSha}）—— 看板可能对应旧提交。`,
    );
  }

  try {
    if (!fs.existsSync(REVIEWS_DIR)) {
      fs.mkdirSync(REVIEWS_DIR, { recursive: true });
    }

    console.log('→ 正在获取 GitHub PR 评论讨论链接映射...');
    const commentMap = fetchPrComments(ownerRepo, prNumber);

    const safeBranch = branch.replace(/[^a-zA-Z0-9_-]/g, '_');

    // 若检测到属于该 PR 的历史轮次尚未落盘，自动按序号同步历史看板，确保最新轮次能正确比对 diff
    if (runInfo.allPrRunIds && runInfo.allPrRunIds.length > 1) {
      for (let i = 0; i < runInfo.allPrRunIds.length - 1; i++) {
        const histRunId = runInfo.allPrRunIds[i];
        const histRound = i + 1;
        const histFileName = prNumber
          ? `pr-${prNumber}-round-${histRound}.md`
          : `branch-${safeBranch}-round-${histRound}.md`;
        const histOutputFile = path.join(REVIEWS_DIR, histFileName);

        let needGenerate = !fs.existsSync(histOutputFile);
        if (!needGenerate) {
          const content = fs.readFileSync(histOutputFile, 'utf-8');
          if (!content.includes(`(Run ID: \`${histRunId}\`)`)) {
            needGenerate = true;
          }
        }

        if (needGenerate) {
          try {
            console.log(`→ 同步第 ${histRound} 轮历史看板产物 (Run ID: ${histRunId})...`);
            const histData = fetchOcrResult(histRunId, ARTIFACT_CACHE_DIR);
            const histRunInfo: RunInfo = {
              id: histRunId,
              round: histRound,
              totalRuns: runInfo.totalRuns,
              status: 'success',
            };
            const histMarkdown = formatDashboard(
              branch,
              prNumber,
              ownerRepo,
              headSha,
              histRunInfo,
              histData,
              commentMap,
              new Map(),
              [], // 历史轮次 CI 状态不与当前最新 checks 混淆
            );
            fs.writeFileSync(histOutputFile, histMarkdown, 'utf-8');
          } catch (histErr) {
            console.warn(`[WARN] 拉取历史第 ${histRound} 轮看板失败:`, histErr);
          }
        }
      }
    }

    let data: OcrResult;
    try {
      data = fetchOcrResult(runInfo.id, ARTIFACT_CACHE_DIR);
    } catch (err) {
      fail((err as Error).message);
    }

    // 目标文件名：按真实轮次保存 pr-<PR>-round-<N>.md
    const fileName = prNumber
      ? `pr-${prNumber}-round-${runInfo.round}.md`
      : `branch-${safeBranch}-round-${runInfo.round}.md`;
    const outputFile = path.join(REVIEWS_DIR, fileName);

    // 查找上一轮最近生成的看板（排除当前待生成的 outputFile，确保即使重复 pull 也能准确定位次新的上一轮次）
    const previousFilePath = findLatestReviewFile(REVIEWS_DIR, prNumber, branch, outputFile);
    const historicalMap = previousFilePath ? parseExistingDashboard(previousFilePath) : new Map();

    // 轮次指标：覆盖 / token / 裁决，落盘供长期 ROI 对比
    const metrics = extractRunMetrics(data, { runId: runInfo.id });
    saveRunMetrics(METRICS_DIR, metrics);
    console.log(`🧮 ${formatVerdictLine(metrics)}`);

    // 决策账本：看板勾选状态一次性迁入（幂等），并以账本折叠已驳回项
    const { ledger, migrated } = migrateFromDashboard(
      loadLedger(DECISIONS_FILE, prNumber),
      historicalMap,
    );
    const { kept, folded } = foldRejected(data.comments ?? [], ledger);
    saveLedger(DECISIONS_FILE, ledger);
    if (migrated > 0) console.log(`🗂️ 已从历史看板迁移 ${migrated} 条决策进账本`);
    if (folded.length > 0) {
      console.log(`🙈 已按账本折叠 ${folded.length} 条历史驳回项（不影响 OCR 输入，只省分诊）`);
    }

    const markdown = formatDashboard(
      branch,
      prNumber,
      ownerRepo,
      headSha,
      runInfo,
      { ...data, comments: kept },
      commentMap,
      historicalMap,
      ciChecks,
      { metrics, foldedCount: folded.length, adoption: adoptionBySeverity(ledger) },
    );
    fs.writeFileSync(outputFile, markdown, 'utf-8');

    // 触发清理机制：只保留最近 10 个 review md 文件
    cleanOldReviewFiles(REVIEWS_DIR);

    console.log(`\n\x1b[32m✔ 成功拉取并保存第 ${runInfo.round} 轮 Review 看板！\x1b[0m`);
    console.log(`📄 看板路径: \x1b[36m${outputFile}\x1b[0m\n`);

    // 简报与看板必须口径一致：都用折叠后的列表，否则会报出已驳回的条数
    const comments = kept;
    const highCount = comments.filter(
      (c) => c.severity === 'critical' || c.severity === 'high',
    ).length;
    const mediumCount = comments.filter((c) => c.severity === 'medium').length;
    const lowCount = comments.filter((c) => c.severity === 'low').length;

    console.log(
      `📊 简报概览: 🔴 高危 ${highCount} 项 (默认修) | 🟡 中度 ${mediumCount} 项 (默认修) | 🟢 低优 ${lowCount} 项 (需手动勾选)`,
    );
    const rootDir = getRepoRoot();
    console.log(
      `👉 可在编辑器中打开 ${path.relative(rootDir, outputFile)} 审阅批注，随后交由 AI Agent 自动闭环修复。\n`,
    );
  } finally {
    // 确保清理临时下载缓存
    if (fs.existsSync(ARTIFACT_CACHE_DIR)) {
      try {
        fs.rmSync(ARTIFACT_CACHE_DIR, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  }
}
