import { describe, expect, it } from 'vitest';
import {
  formatReviewStatusReport,
  parseReviewStatusArgs,
} from '../../src/commands/review-status.ts';
import {
  classifyReviewStatus,
  formatClosingPrMergeAdvice,
  formatElapsedMs,
  formatFindingsBySeverity,
  formatTokensCompact,
  isClosingBranch,
  isSpecPr,
  summarizeReviewStatus,
  summarizeTicketMetrics,
} from '../../src/core/review-status.ts';

describe('classifyReviewStatus', () => {
  it('reports queued when no review check exists', () => {
    expect(classifyReviewStatus({ check: { present: false, state: 'pending' } })).toBe('queued');
  });

  it('reports in progress while the review check is pending', () => {
    expect(classifyReviewStatus({ check: { present: true, state: 'pending' } })).toBe(
      'in progress',
    );
  });

  it('reports full coverage when the check succeeded and verdict is complete', () => {
    expect(
      classifyReviewStatus({ check: { present: true, state: 'success' }, verdict: 'complete' }),
    ).toBe('finished with full coverage');
    expect(classifyReviewStatus({ check: { present: true, state: 'success' } })).toBe(
      'finished with full coverage',
    );
  });

  it('reports partial coverage when the run succeeded but verdict is not complete', () => {
    expect(
      classifyReviewStatus({ check: { present: true, state: 'success' }, verdict: 'budget' }),
    ).toBe('partial coverage');
  });

  it('distinguishes failed from partial coverage using the OCR verdict', () => {
    expect(classifyReviewStatus({ check: { present: true, state: 'failure' } })).toBe('failed');
    expect(
      classifyReviewStatus({ check: { present: true, state: 'failure' }, verdict: 'timeout' }),
    ).toBe('partial coverage');
  });
});

describe('summarizeReviewStatus', () => {
  it('marks allFinishedWithFullCoverage only when every ticket PR is fully covered', () => {
    const complete = summarizeReviewStatus('spec/demo', [
      {
        prNumber: 1,
        title: 't1',
        url: 'u1',
        state: 'finished with full coverage',
      },
      {
        prNumber: 2,
        title: 't2',
        url: 'u2',
        state: 'finished with full coverage',
      },
    ]);
    expect(complete.allFinishedWithFullCoverage).toBe(true);

    const gaps = summarizeReviewStatus('spec/demo', [
      {
        prNumber: 1,
        title: 't1',
        url: 'u1',
        state: 'finished with full coverage',
      },
      { prNumber: 2, title: 't2', url: 'u2', state: 'in progress' },
    ]);
    expect(gaps.allFinishedWithFullCoverage).toBe(false);
  });

  it('separates closing/* PRs into closingPrs and excludes them from Ready gate', () => {
    const report = summarizeReviewStatus('spec/demo', [
      {
        prNumber: 1,
        title: 't1',
        url: 'https://example.com/1',
        headRefName: 'feat/ticket-1',
        state: 'finished with full coverage',
      },
      {
        prNumber: 2,
        title: 'closing fixes',
        url: 'https://example.com/2',
        headRefName: 'closing/demo',
        state: 'partial coverage',
      },
      {
        prNumber: 3,
        title: 'closing fixes 2',
        url: 'https://example.com/3',
        headRefName: 'closing/demo-2',
        state: 'failed',
      },
    ]);

    expect(report.ticketPrs.map((pr) => pr.prNumber)).toEqual([1]);
    expect(report.closingPrs.map((pr) => pr.prNumber)).toEqual([2, 3]);
    expect(report.allFinishedWithFullCoverage).toBe(true);
  });
});

describe('branch role helpers', () => {
  it('identifies closing/* branches and Spec PRs by branch name', () => {
    expect(isClosingBranch('closing/demo')).toBe(true);
    expect(isClosingBranch('closing/demo-2')).toBe(true);
    expect(isClosingBranch('feat/closing-helper')).toBe(false);
    expect(isClosingBranch(undefined)).toBe(false);

    expect(isSpecPr('spec/demo', 'main', 'main')).toBe(true);
    expect(isSpecPr('spec/demo', 'develop', 'main')).toBe(false);
    expect(isSpecPr('feat/demo', 'main', 'main')).toBe(false);
  });
});

describe('formatClosingPrMergeAdvice', () => {
  it('returns empty lines when there are no closing PRs', () => {
    expect(formatClosingPrMergeAdvice([])).toEqual([]);
  });

  it('distinguishes finished-with-findings, zero-findings, expired-metrics, and incomplete states', () => {
    const lines = formatClosingPrMergeAdvice([
      {
        prNumber: 149,
        title: 'closing: fix review items',
        url: 'https://example.com/149',
        headRefName: 'closing/ext',
        state: 'finished with full coverage',
        metrics: {
          model: 'qwen',
          elapsedMs: 60_000,
          tokens: { total: 1000, input: 800, output: 200, cacheRead: 0, uncachedInput: 800 },
          coverage: { selected: 2, completed: 2, reused: 0, failed: 0 },
          findingsTotal: 2,
          findingsBySeverity: { critical: 0, high: 1, medium: 1, low: 0, unknown: 0 },
        },
      },
      {
        prNumber: 150,
        title: 'closing: clean',
        url: 'https://example.com/150',
        headRefName: 'closing/ext-2',
        state: 'finished with full coverage',
        metrics: {
          model: 'qwen',
          elapsedMs: 30_000,
          tokens: { total: 500, input: 400, output: 100, cacheRead: 0, uncachedInput: 400 },
          coverage: { selected: 1, completed: 1, reused: 0, failed: 0 },
          findingsTotal: 0,
          findingsBySeverity: { critical: 0, high: 0, medium: 0, low: 0, unknown: 0 },
        },
      },
      {
        prNumber: 151,
        title: 'closing: expired metrics',
        url: 'https://example.com/151',
        headRefName: 'closing/ext-3',
        state: 'finished with full coverage',
      },
      {
        prNumber: 152,
        title: 'closing: timed out',
        url: 'https://example.com/152',
        headRefName: 'closing/ext-4',
        state: 'partial coverage',
      },
    ]);

    const joined = lines.join('\n');
    expect(joined).toContain('规格分支存在 4 个已合入 Closing PR');
    expect(joined).toContain(
      '#149 closing: fix review items — 已完成评审（发现 2（C 0 / H 1 / M 1 / L 0））：请核实 PR 评论',
    );
    expect(joined).toContain('#150 closing: clean — 已完成评审（0 条发现）');
    expect(joined).toContain('#151 closing: expired metrics — 已完成评审（OCR 产物已过期');
    expect(joined).toContain(
      '#152 closing: timed out — partial coverage（按约定直接抛弃，不阻塞合并 Spec PR）',
    );
  });
});

describe('parseReviewStatusArgs', () => {
  it('parses --spec-branch and --json', () => {
    expect(parseReviewStatusArgs(['--spec-branch', 'spec/demo', '--json'])).toEqual({
      help: false,
      specBranch: 'spec/demo',
      json: true,
    });
    expect(parseReviewStatusArgs(['--spec-branch=spec/demo'])).toEqual({
      help: false,
      specBranch: 'spec/demo',
      json: false,
    });
  });

  it('returns help=true for --help and -h', () => {
    expect(parseReviewStatusArgs(['--help']).help).toBe(true);
    expect(parseReviewStatusArgs(['-h']).help).toBe(true);
  });

  it('rejects unknown flags, positional args, duplicates and missing values', () => {
    expect(() => parseReviewStatusArgs(['--specBranch', 'spec/demo'])).toThrow('未知参数');
    expect(() => parseReviewStatusArgs(['extra'])).toThrow('不支持的位置参数');
    expect(() => parseReviewStatusArgs(['--json', '--json'])).toThrow('重复参数: --json');
    expect(() => parseReviewStatusArgs(['--spec-branch'])).toThrow('--spec-branch 需要提供值');
  });
});

describe('review-status metrics formatting', () => {
  it('formats elapsedMs safely', () => {
    expect(formatElapsedMs(null)).toBe('—');
    expect(formatElapsedMs(-1)).toBe('—');
    expect(formatElapsedMs(0)).toBe('0s');
    expect(formatElapsedMs(45_200)).toBe('45s');
    expect(formatElapsedMs(124_389)).toBe('2m 04s');
    expect(formatElapsedMs(60_000)).toBe('1m 00s');
  });

  it('formats token breakdown with thousands separators', () => {
    expect(
      formatTokensCompact({
        total: 153163,
        input: 144589,
        output: 8574,
        cacheRead: 114432,
        uncachedInput: 30157,
      }),
    ).toBe('153,163（未命中 30,157 / 缓存读 114,432 / 输出 8,574）');
  });

  it('formats findings count by severity', () => {
    expect(
      formatFindingsBySeverity(5, { critical: 0, high: 1, medium: 2, low: 2, unknown: 0 }),
    ).toBe('5（C 0 / H 1 / M 2 / L 2）');
    expect(
      formatFindingsBySeverity(2, { critical: 0, high: 0, medium: 0, low: 1, unknown: 1 }),
    ).toBe('2（C 0 / H 0 / M 0 / L 1 / U 1）');
  });

  it('renders per-PR metrics, cumulative totals, and degrades gracefully when missing', () => {
    const report = summarizeReviewStatus('spec/demo', [
      {
        prNumber: 159,
        title: 't1',
        url: 'https://example.com/159',
        state: 'finished with full coverage',
        metrics: {
          model: 'qwen3.8-flash',
          elapsedMs: 124_389,
          tokens: {
            total: 153163,
            input: 144589,
            output: 8574,
            cacheRead: 114432,
            uncachedInput: 30157,
          },
          coverage: { selected: 4, completed: 4, reused: 0, failed: 0 },
          findingsTotal: 1,
          findingsBySeverity: { critical: 0, high: 0, medium: 0, low: 1, unknown: 0 },
        },
      },
      {
        prNumber: 160,
        title: 't2',
        url: 'https://example.com/160',
        state: 'finished with full coverage',
      },
    ]);

    const output = formatReviewStatusReport(report);
    expect(output).toContain('耗时 2m 04s');
    expect(output).toContain('token 153,163（未命中 30,157 / 缓存读 114,432 / 输出 8,574）');
    expect(output).toContain('覆盖 4/4');
    expect(output).toContain('发现 1（C 0 / H 0 / M 0 / L 1）');
    expect(output).toContain('qwen3.8-flash');
    expect(output).toContain('#160 t2 — finished with full coverage — 指标 —');
    expect(output).toContain('累计：耗时 2m 04s · token 153,163');
    expect(output).toContain('· 发现 1（C 0 / H 0 / M 0 / L 1）');
    expect(report.ticketTotals).toEqual({
      elapsedMs: 124_389,
      tokens: {
        total: 153163,
        input: 144589,
        output: 8574,
        cacheRead: 114432,
        uncachedInput: 30157,
      },
      findingsTotal: 1,
      findingsBySeverity: { critical: 0, high: 0, medium: 0, low: 1, unknown: 0 },
    });
    expect(JSON.parse(JSON.stringify(report)).ticketTotals).toEqual(report.ticketTotals);
  });

  it('omits ticketTotals when no ticket PR has metrics or metrics are invalid-only', () => {
    expect(summarizeTicketMetrics([])).toBeUndefined();

    const report = summarizeReviewStatus('spec/demo', [
      {
        prNumber: 10,
        title: 't1',
        url: 'https://example.com/10',
        headRefName: 'feat/t1',
        state: 'finished with full coverage',
      },
      {
        prNumber: 11,
        title: 'closing',
        url: 'https://example.com/11',
        headRefName: 'closing/demo',
        state: 'finished with full coverage',
        metrics: {
          model: 'qwen',
          elapsedMs: 30_000,
          tokens: { total: 500, input: 400, output: 100, cacheRead: 0, uncachedInput: 400 },
          coverage: { selected: 1, completed: 1, reused: 0, failed: 0 },
          findingsTotal: 2,
          findingsBySeverity: { critical: 0, high: 1, medium: 1, low: 0, unknown: 0 },
        },
      },
    ]);

    expect(report.ticketTotals).toBeUndefined();
    expect(formatReviewStatusReport(report)).not.toContain('累计：');
  });

  it('sets ticketTotals.elapsedMs to null when all metrics have missing/negative elapsedMs and renders —', () => {
    const report = summarizeReviewStatus('spec/demo', [
      {
        prNumber: 10,
        title: 't1',
        url: 'https://example.com/10',
        headRefName: 'feat/t1',
        state: 'finished with full coverage',
        metrics: {
          model: null,
          elapsedMs: null,
          tokens: { total: 200, input: 150, output: 50, cacheRead: 0, uncachedInput: 150 },
          coverage: { selected: 1, completed: 1, reused: 0, failed: 0 },
          findingsTotal: 0,
          findingsBySeverity: { critical: 0, high: 0, medium: 0, low: 0, unknown: 0 },
        },
      },
      {
        prNumber: 11,
        title: 't2',
        url: 'https://example.com/11',
        headRefName: 'feat/t2',
        state: 'finished with full coverage',
        metrics: {
          model: null,
          elapsedMs: -5,
          tokens: { total: 300, input: 250, output: 50, cacheRead: 0, uncachedInput: 250 },
          coverage: { selected: 1, completed: 1, reused: 0, failed: 0 },
          findingsTotal: 1,
          findingsBySeverity: { critical: 1, high: 0, medium: 0, low: 0, unknown: 0 },
        },
      },
    ]);

    expect(report.ticketTotals?.elapsedMs).toBeNull();
    expect(report.ticketTotals?.tokens.total).toBe(500);
    expect(report.ticketTotals?.findingsTotal).toBe(1);
    expect(formatReviewStatusReport(report)).toContain('累计：耗时 — · token 500');
  });

  it('renders closing PRs in a separate section without affecting ticket totals or Ready gate', () => {
    const report = summarizeReviewStatus('spec/demo', [
      {
        prNumber: 159,
        title: 't1',
        url: 'https://example.com/159',
        headRefName: 'feat/t1',
        state: 'finished with full coverage',
        metrics: {
          model: 'qwen',
          elapsedMs: 60_000,
          tokens: { total: 1000, input: 800, output: 200, cacheRead: 0, uncachedInput: 800 },
          coverage: { selected: 2, completed: 2, reused: 0, failed: 0 },
          findingsTotal: 1,
          findingsBySeverity: { critical: 0, high: 0, medium: 1, low: 0, unknown: 0 },
        },
      },
      {
        prNumber: 165,
        title: 'closing fix',
        url: 'https://example.com/165',
        headRefName: 'closing/demo',
        state: 'in progress',
      },
    ]);

    const output = formatReviewStatusReport(report);
    expect(output).toContain('已合入 Ticket PR 评审状态（共 1 个）');
    expect(output).toContain('已合入 Closing PR 评审状态（共 1 个，不计入 Ready gate');
    expect(output).toContain('#165 closing fix — in progress — 指标 — — https://example.com/165');
    expect(output).toContain('结论：所有已合入 Ticket PR 均为 finished with full coverage');
  });
});
