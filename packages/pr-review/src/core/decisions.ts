/**
 * 决策账本：把「这条评审建议我们是采纳还是驳回、为什么」从看板复选框里提升为
 * 可查询的权威源。
 *
 * 存在的理由（spec #103）：改造前，「已驳回」只隐含在上一轮看板 Markdown 的
 * 复选框状态里（`parseExistingDashboard`），既没有理由也没有依据，更无法统计
 * 「按严重度的真实采纳率」——而这是唯一能用来校准过滤阈值的数据（模型自评
 * severity 已被业界证明接近随机）。
 */

import fs from 'node:fs';
import path from 'node:path';
import type { HistoricalIssueState } from '../types.ts';
import { computeFingerprint } from './diff.ts';

export type DecisionVerdict = 'accepted' | 'rejected' | 'deferred';

export interface Decision {
  fingerprint: string;
  path: string;
  summary: string;
  severity: string;
  verdict: DecisionVerdict;
  reason: string;
  evidence: string;
  decidedAt: string;
  runId: string;
}

export interface DecisionLedger {
  version: 1;
  pr: number | null;
  decisions: Decision[];
}

export interface DecisionInput {
  path: string;
  summary: string;
  severity?: string;
  verdict: DecisionVerdict;
  reason?: string;
  evidence?: string;
  runId?: string;
  decidedAt?: string;
}

export interface AdoptionStat {
  accepted: number;
  rejected: number;
  deferred: number;
  total: number;
  rate: number;
}

const KNOWN_SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;

export function emptyLedger(pr: number | null): DecisionLedger {
  return { version: 1, pr, decisions: [] };
}

export function loadLedger(filePath: string, pr: number | null): DecisionLedger {
  if (!fs.existsSync(filePath)) return emptyLedger(pr);
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as Partial<DecisionLedger>;
    const decisions = Array.isArray(parsed.decisions)
      ? parsed.decisions.filter(
          (d): d is Decision =>
            typeof d?.fingerprint === 'string' &&
            typeof d?.verdict === 'string' &&
            typeof d?.path === 'string',
        )
      : [];
    return {
      version: 1,
      pr: typeof parsed.pr === 'number' ? parsed.pr : pr,
      decisions,
    };
  } catch {
    // 账本损坏不应阻断拉取：当作空账本，下一次写入会覆盖它
    return emptyLedger(pr);
  }
}

export function saveLedger(filePath: string, ledger: DecisionLedger): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(ledger, null, 2)}\n`, 'utf-8');
}

export function recordDecision(ledger: DecisionLedger, input: DecisionInput): DecisionLedger {
  const fingerprint = computeFingerprint(input.path, input.summary);
  const decision: Decision = {
    fingerprint,
    path: input.path,
    summary: input.summary,
    severity: input.severity ?? 'unknown',
    verdict: input.verdict,
    reason: input.reason ?? '',
    evidence: input.evidence ?? '',
    decidedAt: input.decidedAt ?? new Date().toISOString(),
    runId: input.runId ?? '',
  };
  // 同一指纹（含行号平移）只保留最新一次决策
  const decisions = [decision, ...ledger.decisions.filter((d) => d.fingerprint !== fingerprint)];
  return { ...ledger, decisions };
}

const CJK_STOP_BIGRAMS = new Set([
  '应该',
  '可以',
  '需要',
  '建议',
  '这里',
  '如果',
  '否则',
  '以及',
  '但是',
  '可能',
  '因为',
  '所以',
  '问题',
  '存在',
]);

function cjkBigrams(run: string): string[] {
  if (run.length < 2) return run.length === 1 ? [run] : [];
  const out: string[] = [];
  for (let i = 0; i + 1 < run.length; i++) out.push(run.slice(i, i + 2));
  return out;
}

/**
 * 「主张原子」：标识符 + 中文二元组。
 *
 * 精确指纹只能拦住逐字重复；而评审把同一条建议换个说法再提一遍是常态
 * （spec #93 的 `aborted` 建议被提了三次、三次措辞都不同）。中文没有词边界，
 * 所以用二元组近似，再叠上代码标识符——两者都无需外部依赖。
 */
export function claimAtoms(content: string): string[] {
  const ascii = (content.match(/[A-Za-z_][A-Za-z0-9_]{2,}/g) ?? []).map((s) => s.toLowerCase());
  const runs = content.match(/[\u4e00-\u9fa5]+/g) ?? [];
  const cjk = runs.flatMap(cjkBigrams).filter((b) => !CJK_STOP_BIGRAMS.has(b));
  return [...new Set([...ascii, ...cjk])].sort();
}

/** Jaccard 相似度；任一侧为空则视为不相似，避免把空主张当成同一件事 */
export function claimSimilarity(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setB = new Set(b);
  let intersection = 0;
  for (const atom of a) {
    if (setB.has(atom)) intersection += 1;
  }
  const union = a.length + b.length - intersection;
  return union === 0 ? 0 : intersection / union;
}

function normalizePath(p: string): string {
  return p.replace(/\\/g, '/').toLowerCase();
}

export const DEFAULT_CLAIM_SIMILARITY_THRESHOLD = 0.5;

export interface FoldOptions {
  /** 主张级相似度阈值；调到 0.95 附近等于关掉主张级匹配 */
  claimSimilarityThreshold?: number;
}

export interface FoldableComment {
  path: string;
  content: string;
  severity?: string;
}

export interface FoldedEntry<T extends FoldableComment> {
  comment: T;
  decision: Decision;
  /** 精确指纹命中，还是主张级相似命中 */
  matchedBy: 'fingerprint' | 'claim';
}

export interface FoldResult<T extends FoldableComment> {
  kept: T[];
  folded: FoldedEntry<T>[];
}

/**
 * 按账本折叠「已驳回」的发现。只影响展示与分诊，不改变 OCR 的输入——
 * 因此它省的是人的时间，不是 token。
 *
 * 两级匹配：先精确指纹（逐字重复），再主张级相似（换个说法）+ 同路径。
 */
export function foldRejected<T extends FoldableComment>(
  comments: T[],
  ledger: DecisionLedger,
  options: FoldOptions = {},
): FoldResult<T> {
  const threshold = options.claimSimilarityThreshold ?? DEFAULT_CLAIM_SIMILARITY_THRESHOLD;

  const byFingerprint = new Map<string, Decision>();
  const rejected: Array<{ decision: Decision; path: string; atoms: string[] }> = [];
  for (const decision of ledger.decisions) {
    if (decision.verdict !== 'rejected') continue;
    byFingerprint.set(decision.fingerprint, decision);
    rejected.push({
      decision,
      path: normalizePath(decision.path),
      atoms: claimAtoms(decision.summary),
    });
  }

  const kept: T[] = [];
  const folded: FoldedEntry<T>[] = [];
  for (const comment of comments) {
    const exact = byFingerprint.get(computeFingerprint(comment.path, comment.content));
    if (exact) {
      folded.push({ comment, decision: exact, matchedBy: 'fingerprint' });
      continue;
    }

    const commentPath = normalizePath(comment.path);
    const commentAtoms = claimAtoms(comment.content);
    let best: { decision: Decision; score: number } | null = null;
    for (const candidate of rejected) {
      if (candidate.path !== commentPath) continue;
      const score = claimSimilarity(commentAtoms, candidate.atoms);
      if (score >= threshold && (best === null || score > best.score)) {
        best = { decision: candidate.decision, score };
      }
    }
    if (best) {
      folded.push({ comment, decision: best.decision, matchedBy: 'claim' });
    } else {
      kept.push(comment);
    }
  }
  return { kept, folded };
}

/**
 * 把既有看板的勾选状态一次性迁进账本。幂等：已存在的指纹不重复写入。
 */
export function migrateFromDashboard(
  ledger: DecisionLedger,
  history: Map<string, HistoricalIssueState>,
): { ledger: DecisionLedger; migrated: number } {
  let next = ledger;
  let migrated = 0;

  for (const entry of history.values()) {
    const fingerprint = entry.fingerprint || computeFingerprint(entry.path, entry.summary);
    if (next.decisions.some((d) => d.fingerprint === fingerprint)) continue;

    next = {
      ...next,
      decisions: [
        {
          fingerprint,
          path: entry.path,
          summary: entry.summary,
          severity: 'unknown',
          verdict: entry.isIgnored ? 'rejected' : 'accepted',
          reason: entry.userNote || '从历史看板勾选迁移',
          evidence: `${entry.path}:${entry.line}`,
          decidedAt: new Date().toISOString(),
          runId: 'dashboard-migration',
        },
        ...next.decisions,
      ],
    };
    migrated += 1;
  }

  return { ledger: next, migrated };
}

/** 按严重度统计真实采纳率：唯一可以用来校准「哪些级别不值得报」的数据 */
export function adoptionBySeverity(ledger: DecisionLedger): Record<string, AdoptionStat> {
  const stats: Record<string, AdoptionStat> = {};
  for (const severity of KNOWN_SEVERITIES) {
    stats[severity] = { accepted: 0, rejected: 0, deferred: 0, total: 0, rate: 0 };
  }

  for (const decision of ledger.decisions) {
    // 未知严重度单独成桶：把它算进 low 会污染「低危不值得报」这条结论
    const key = (KNOWN_SEVERITIES as readonly string[]).includes(decision.severity)
      ? decision.severity
      : 'unknown';
    const stat = stats[key] ?? { accepted: 0, rejected: 0, deferred: 0, total: 0, rate: 0 };
    stat[decision.verdict] += 1;
    stat.total += 1;
    stat.rate = stat.total === 0 ? 0 : stat.accepted / stat.total;
    stats[key] = stat;
  }

  return stats;
}
