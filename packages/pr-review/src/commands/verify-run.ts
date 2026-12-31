import fs from 'node:fs';
import path from 'node:path';
import { fetchOcrResult, getLatestRunInfo } from '../core/ocr.ts';
import type { RunMetrics } from '../core/run-metrics.ts';
import {
  exitCodeForVerdict,
  extractRunMetrics,
  formatCoverageLine,
  formatVerdictLine,
} from '../core/run-metrics.ts';
import { parseArgs } from '../utils/args.ts';
import { getCurrentBranch, resolveOwnerRepo } from '../utils/git.ts';

export const VERIFY_RUN_USAGE = `
用法: pnpm pr-review verify-run [--run <RunID>] [--artifact <path>]

裁决一次远端评审运行是否完整覆盖；非全覆盖时以非 0 退出码结束。

选项:
  --run <RunID>      指定 GitHub Actions Run ID（正整数）
  --artifact <path>  直接读取本地 ocr-result.json 路径（CI 侧使用，免 gh 下载）
  -h, --help         显示本命令帮助信息
`.trimStart();

export interface VerifyRunOptions {
  help: boolean;
  runId?: string;
  artifactPath?: string;
}

/** 裁决一个评审轮次是否真的跑完了；退出码由调用方（workflow）直接复用 */
export function evaluateRun(
  rawArtifact: unknown,
  meta: { runId: string },
): { metrics: RunMetrics; exitCode: number } {
  const metrics = extractRunMetrics(rawArtifact, meta);
  return { metrics, exitCode: exitCodeForVerdict(metrics.verdict) };
}

/** 每轮一份指标文件，供长期 ROI 对比（文件名带 run id，不猜轮次序号） */
export function saveRunMetrics(dir: string, metrics: RunMetrics): string {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `run-${metrics.runId}.json`);
  fs.writeFileSync(file, `${JSON.stringify(metrics, null, 2)}\n`, 'utf-8');
  return file;
}

/** job summary 用：让「只审了 1/4」出现在 Actions 页面上，而不是只活在三段日志里 */
export function formatStepSummary(metrics: RunMetrics): string {
  const severity = metrics.findingsBySeverity;
  return [
    `### AI Review 裁决: ${metrics.verdict.toUpperCase()}`,
    '',
    `- 覆盖率：${formatCoverageLine(metrics)}`,
    `- 终态：\`${metrics.terminalState || 'unknown'}\``,
    `- token：${metrics.tokens.total}（未命中 ${metrics.tokens.uncachedInput} / 缓存读 ${metrics.tokens.cacheRead} / 输出 ${metrics.tokens.output}）`,
    `- 发现：${metrics.findingsTotal} 条（高 ${severity.critical + severity.high} / 中 ${severity.medium} / 低 ${severity.low}）`,
    '',
    metrics.verdict === 'complete'
      ? '结论：本轮覆盖已选全部文件。'
      : `结论：本轮**未**覆盖全部文件（${metrics.reason}），不得当作全量评审结论。`,
    '',
  ].join('\n');
}

/** 仅在 GitHub Actions 环境里写摘要；本地跑不产生副作用 */
export function writeStepSummary(metrics: RunMetrics, summaryPath?: string): void {
  if (!summaryPath) return;
  try {
    fs.appendFileSync(summaryPath, `${formatStepSummary(metrics)}\n`, 'utf-8');
  } catch {
    // 摘要写不进去不影响裁决
  }
}

export function parseVerifyRunArgs(args: readonly string[]): VerifyRunOptions {
  const parsed = parseArgs(args, {
    valueFlags: ['--run', '--artifact'],
  });
  if (parsed.help) {
    return { help: true };
  }
  const runId = parsed.values['--run'];
  if (runId !== undefined && !/^[1-9]\d*$/.test(runId)) {
    throw new Error('无效的 --run 参数: 需要正整数 Run ID');
  }
  return {
    help: false,
    ...(runId !== undefined ? { runId } : {}),
    ...(parsed.values['--artifact'] !== undefined
      ? { artifactPath: parsed.values['--artifact'] }
      : {}),
  };
}

/**
 * workflow 胶水：解析轮次 → 拿产物 → 裁决 → 落指标 → 用退出码表达结论。
 * 判定逻辑全部在纯函数里，这里只负责 I/O，避免把规则写进 YAML。
 */
export function runVerifyRun(args: readonly string[], reviewsDir: string): void {
  const options = parseVerifyRunArgs(args);
  if (options.help) {
    console.log(VERIFY_RUN_USAGE);
    return;
  }

  const { artifactPath, runId: runIdArg } = options;
  const cacheDir = path.join(reviewsDir, '.cache');
  const metricsDir = path.join(reviewsDir, 'metrics');

  // 显式传入 --run 时不解析当前分支与 gh 远端仓库，保证 CI detached HEAD 下可离线裁决
  let runId = runIdArg;
  if (!runId) {
    const branch = getCurrentBranch();
    if (!branch || branch === 'HEAD') {
      throw new Error('无法获取当前 Git 分支名（请显式指定 --run <RunID>）');
    }
    const ownerRepo = resolveOwnerRepo();
    runId = getLatestRunInfo(branch, null, ownerRepo).id;
  }

  let raw: unknown;
  if (artifactPath) {
    try {
      raw = JSON.parse(fs.readFileSync(artifactPath, 'utf-8'));
    } catch (err) {
      throw new Error(`读取产物失败: ${(err as Error).message}`);
    }
  } else {
    try {
      raw = fetchOcrResult(runId, cacheDir);
    } finally {
      if (fs.existsSync(cacheDir)) {
        try {
          fs.rmSync(cacheDir, { recursive: true, force: true });
        } catch {
          // 缓存清理失败不影响裁决
        }
      }
    }
  }

  const { metrics, exitCode } = evaluateRun(raw, { runId });
  const metricsFile = saveRunMetrics(metricsDir, metrics);
  writeStepSummary(metrics, process.env.GITHUB_STEP_SUMMARY);

  console.log(`🔎 评审轮次裁决: ${formatVerdictLine(metrics)}`);
  console.log(`📄 指标已保存: ${metricsFile}`);

  if (exitCode !== 0) {
    console.error(
      `::error::本轮评审未跑完（${metrics.verdict}）：覆盖 ${metrics.coverage.completed}/${metrics.coverage.selected} 文件。不要把部分覆盖当成全量评审。`,
    );
  }

  process.exitCode = exitCode;
}
