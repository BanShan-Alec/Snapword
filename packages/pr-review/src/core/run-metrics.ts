/**
 * 评审轮次指标：把 OCR 产物里散落的「覆盖 / token / 终态」收敛成一个可断言的形状。
 *
 * 存在的理由（spec #103）：本轮改造前，一次评审到底覆盖了多少文件只能靠翻 artifact
 * 的 `manifest.coverage` 才知道——而 `summary.files_reviewed` 写的是 selected 数，
 * 看起来像「51 个文件都审了」。绿灯掩盖 partial 就是这样发生的。
 */

export type RunVerdict = 'complete' | 'budget' | 'timeout' | 'provider' | 'unknown';

export interface RunCoverage {
  selected: number;
  completed: number;
  reused: number;
  failed: number;
}

export interface RunTokens {
  total: number;
  input: number;
  output: number;
  cacheRead: number;
  /** 未命中缓存的输入 = input - cacheRead，真正的增量成本 */
  uncachedInput: number;
}

export interface SeverityCounts {
  critical: number;
  high: number;
  medium: number;
  low: number;
  unknown: number;
}

export interface RunMetrics {
  runId: string;
  headSha: string;
  baseRef: string;
  mergeBase: string;
  terminalState: string;
  status: string;
  model: string | null;
  verdict: RunVerdict;
  reason: string;
  elapsedMs: number | null;
  budgetExceeded: boolean;
  coverage: RunCoverage;
  tokens: RunTokens;
  findingsBySeverity: SeverityCounts;
  findingsTotal: number;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function listLength(value: unknown): number {
  return Array.isArray(value) ? value.length : 0;
}

/** 把 warnings / errors 里的 type 与 message 摊平成一段可搜索的文本 */
function collectSignals(artifact: Record<string, unknown>): string {
  const parts: string[] = [text(artifact.status), text(artifact.message)];
  for (const key of ['warnings', 'errors', 'groups']) {
    const entries = artifact[key];
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      const record = asRecord(entry);
      parts.push(
        text(record.type),
        text(record.message),
        text(record.status),
        text(record.classification),
      );
    }
  }
  return parts.join(' ').toLowerCase();
}

function isSafeSkipped(
  terminalState: string,
  budgetExceeded: boolean,
  coverage: Record<string, unknown>,
  findingsTotal: number,
): boolean {
  if (terminalState !== 'skipped' || budgetExceeded || findingsTotal > 0) return false;
  if (!Array.isArray(coverage.selected) || !Array.isArray(coverage.failed)) return false;
  return coverage.selected.length === 0 && coverage.failed.length === 0;
}

function classifyVerdict(
  terminalState: string,
  budgetExceeded: boolean,
  signals: string,
  safeSkipped: boolean,
): RunVerdict {
  if (terminalState === 'complete' || safeSkipped) return 'complete';
  if (budgetExceeded) return 'budget';
  if (signals.includes('token_budget') || signals.includes('review_limit_reached')) return 'budget';
  if (
    signals.includes('timeout') ||
    signals.includes('timed out') ||
    signals.includes('timed_out')
  ) {
    return 'timeout';
  }
  if (
    signals.includes('provider') ||
    signals.includes('rate limit') ||
    signals.includes('429') ||
    signals.includes('llm')
  ) {
    return 'provider';
  }
  return 'unknown';
}

const VERDICT_REASON: Record<RunVerdict, string> = {
  complete: '本轮覆盖已选全部文件，检查点可写入',
  budget: 'token 预算耗尽，部分文件未审',
  timeout: '超时中断，部分文件未审',
  provider: '模型提供方异常，部分文件未审',
  unknown: '终态不可判定，视为未审完',
};

/**
 * 从 OCR 产物中提取指标。对结构缺失保持沉默降级，绝不抛错——
 * 调用方（`verify-run`）靠 verdict 决定退出码，靠 reason 决定提示。
 */
export function extractRunMetrics(raw: unknown, meta: { runId: string }): RunMetrics {
  const artifact = asRecord(raw);
  const manifest = asRecord(artifact.manifest);
  const input = asRecord(manifest.input);
  const coverage = asRecord(manifest.coverage);
  const execution = asRecord(manifest.execution);
  const summary = asRecord(artifact.summary);

  const terminalState = text(manifest.terminal_state);
  const budgetExceeded = summary.budget_exceeded === true;
  const signals = collectSignals(artifact);
  const comments = artifact.comments;
  const findingsTotal = Array.isArray(comments) ? comments.length : 0;
  const safeSkipped = isSafeSkipped(terminalState, budgetExceeded, coverage, findingsTotal);
  const verdict = classifyVerdict(terminalState, budgetExceeded, signals, safeSkipped);

  const inputTokens = num(summary.input_tokens);
  const cacheRead = num(summary.cache_read_tokens);

  const findingsBySeverity: SeverityCounts = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    unknown: 0,
  };
  if (Array.isArray(comments)) {
    for (const comment of comments) {
      const severity = text(asRecord(comment).severity) as keyof SeverityCounts;
      if (severity in findingsBySeverity) {
        findingsBySeverity[severity] += 1;
      } else {
        findingsBySeverity.unknown += 1;
      }
    }
  }

  return {
    runId: meta.runId,
    headSha: text(input.resolved_head) || text(input.requested_head),
    baseRef: text(input.base_ref),
    mergeBase: text(input.merge_base) || text(input.resolved_base),
    terminalState,
    status: text(artifact.status),
    model: text(execution.model) || null,
    verdict,
    reason: VERDICT_REASON[verdict],
    elapsedMs: manifest.elapsed_ms === undefined ? null : num(manifest.elapsed_ms),
    budgetExceeded,
    coverage: {
      selected: listLength(coverage.selected),
      completed: listLength(coverage.completed),
      reused: listLength(coverage.reused),
      failed: listLength(coverage.failed),
    },
    tokens: {
      total: num(summary.total_tokens),
      input: inputTokens,
      output: num(summary.output_tokens),
      cacheRead,
      uncachedInput: Math.max(0, inputTokens - cacheRead),
    },
    findingsBySeverity,
    findingsTotal,
  };
}

/** 只有 complete 允许退出码 0；其余一律让 CI 显式失败，不再伪绿灯 */
export function exitCodeForVerdict(verdict: RunVerdict): number {
  return verdict === 'complete' ? 0 : 1;
}

export function formatCoverageLine(metrics: RunMetrics): string {
  const { selected, completed, reused, failed } = metrics.coverage;
  const parts = [`覆盖 ${completed}/${selected} 文件`];
  if (failed > 0) parts.push(`未审 ${failed}`);
  if (reused > 0) parts.push(`复用 ${reused}`);
  return parts.join('，');
}

export function formatVerdictLine(metrics: RunMetrics): string {
  const tokens = metrics.tokens;
  return [
    `${metrics.verdict.toUpperCase()}（${metrics.reason}）`,
    formatCoverageLine(metrics),
    `token ${tokens.total}（未命中 ${tokens.uncachedInput} / 缓存读 ${tokens.cacheRead} / 输出 ${tokens.output}）`,
    `发现 ${metrics.findingsTotal} 条（高 ${metrics.findingsBySeverity.critical + metrics.findingsBySeverity.high} / 中 ${metrics.findingsBySeverity.medium} / 低 ${metrics.findingsBySeverity.low}）`,
  ].join(' | ');
}
