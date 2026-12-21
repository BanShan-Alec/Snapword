import { describe, expect, it } from 'vitest';
import { parseReviewStatusArgs } from '../../src/commands/review-status.ts';
import { classifyReviewStatus, summarizeReviewStatus } from '../../src/core/review-status.ts';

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
      specBranch: 'spec/demo',
      json: true,
    });
    expect(parseReviewStatusArgs(['--spec-branch=spec/demo'])).toEqual({
      specBranch: 'spec/demo',
      json: false,
    });
  });

  it('rejects unknown flags instead of silently ignoring them', () => {
    expect(() => parseReviewStatusArgs(['--specBranch', 'spec/demo'])).toThrow('未知参数');
  });
});
