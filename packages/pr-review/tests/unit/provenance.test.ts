import { describe, expect, it } from 'vitest';
import { evaluateProvenance } from '../../src/core/provenance.ts';

describe('evaluateProvenance', () => {
  it('accepts a commit that came through a merged pull request', () => {
    const { entries, suspicious } = evaluateProvenance([
      {
        sha: 'a1',
        subject: 'feat: 工单实现',
        isMerge: false,
        pulls: [{ number: 94, merged: true }],
      },
    ]);

    expect(entries[0].verdict).toBe('through_pr');
    expect(suspicious).toHaveLength(0);
  });

  it('treats merge commits as provenance-neutral, since their parents carry it', () => {
    const { entries, suspicious } = evaluateProvenance([
      { sha: 'm1', subject: "Merge branch 'ticket-1'", isMerge: true, pulls: [] },
    ]);

    expect(entries[0].verdict).toBe('merge');
    expect(suspicious).toHaveLength(0);
  });

  it('flags a commit that never went through a pull request at all', () => {
    const { suspicious } = evaluateProvenance([
      { sha: 'b2', subject: 'fix: 直接推到集成分支', isMerge: false, pulls: [] },
    ]);

    expect(suspicious).toHaveLength(1);
    expect(suspicious[0].reasons).toContain('no_pull_request');
  });

  it('flags a commit whose pull request never merged', () => {
    const { suspicious } = evaluateProvenance([
      { sha: 'c3', subject: 'wip', isMerge: false, pulls: [{ number: 200, merged: false }] },
    ]);

    expect(suspicious[0].reasons).toContain('pull_request_not_merged');
  });

  it('keeps the order it received so the report reads like the log', () => {
    const { entries } = evaluateProvenance([
      { sha: 'x1', subject: 'one', isMerge: false, pulls: [{ number: 1, merged: true }] },
      { sha: 'x2', subject: 'two', isMerge: true, pulls: [] },
    ]);

    expect(entries.map((e) => e.sha)).toEqual(['x1', 'x2']);
  });
});
