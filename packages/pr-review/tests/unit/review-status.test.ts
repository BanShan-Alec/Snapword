import { describe, expect, it } from 'vitest';
import {
  formatReviewStatusReport,
  parseReviewStatusArgs,
} from '../../src/commands/review-status.ts';
import {
  classifyReviewStatus,
  formatElapsedMs,
  formatFindingsBySeverity,
  formatTokensCompact,
  summarizeReviewStatus,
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
  });
});
