import { describe, expect, it } from 'vitest';
import {
  exitCodeForVerdict,
  extractRunMetrics,
  formatCoverageLine,
} from '../../src/core/run-metrics.ts';

/** 夹具取自 spec #93 收口 PR #101 第三轮的真实产物结构（partial + 预算耗尽） */
function partialArtifact() {
  return {
    status: 'partial',
    manifest: {
      terminal_state: 'partial',
      elapsed_ms: 575044,
      input: {
        requested_head: 'head1234',
        resolved_base: 'base1234',
        resolved_head: 'head1234',
        base_ref: 'main',
        merge_base: 'base1234',
      },
      coverage: {
        selected: Array.from({ length: 51 }, () => ({})),
        completed: Array.from({ length: 14 }, () => ({})),
        reused: [],
        failed: Array.from({ length: 37 }, () => ({})),
      },
    },
    summary: {
      // 上游把 selected 数写进 files_reviewed，不能当成覆盖率证据
      files_reviewed: 51,
      comments: 11,
      total_tokens: 2214701,
      input_tokens: 2198718,
      output_tokens: 15983,
      cache_read_tokens: 1916800,
      elapsed: '9m35s',
      budget_exceeded: true,
    },
    warnings: [{ type: 'token_budget_reached', message: 'stopped dispatch' }],
    comments: [
      { severity: 'high' },
      { severity: 'high' },
      { severity: 'high' },
      { severity: 'medium' },
      { severity: 'medium' },
      { severity: 'medium' },
      { severity: 'medium' },
      { severity: 'low' },
      { severity: 'low' },
      { severity: 'low' },
      { severity: 'low' },
    ],
  };
}

function completeArtifact() {
  const base = partialArtifact();
  return {
    ...base,
    status: 'complete',
    manifest: {
      ...base.manifest,
      terminal_state: 'complete',
      coverage: {
        selected: Array.from({ length: 3 }, () => ({})),
        completed: Array.from({ length: 3 }, () => ({})),
        reused: [{}, {}],
        failed: [],
      },
    },
    summary: { ...base.summary, budget_exceeded: false, files_reviewed: 3 },
    warnings: [],
    comments: [{ severity: 'low' }],
  };
}

describe('extractRunMetrics', () => {
  it('takes coverage from the manifest, not from summary.files_reviewed', () => {
    const metrics = extractRunMetrics(partialArtifact(), { runId: '48547737069' });

    expect(metrics.coverage).toEqual({ selected: 51, completed: 14, reused: 0, failed: 37 });
    expect(metrics.headSha).toBe('head1234');
    expect(metrics.mergeBase).toBe('base1234');
    expect(metrics.baseRef).toBe('main');
  });

  it('judges a budget-exhausted run as partial with reason budget', () => {
    const metrics = extractRunMetrics(partialArtifact(), { runId: '48547737069' });

    expect(metrics.verdict).toBe('budget');
    expect(metrics.terminalState).toBe('partial');
    expect(metrics.budgetExceeded).toBe(true);
  });

  it('keeps token accounting separated so cached reads are not billed as fresh input', () => {
    const metrics = extractRunMetrics(partialArtifact(), { runId: '48547737069' });

    expect(metrics.tokens.total).toBe(2214701);
    expect(metrics.tokens.output).toBe(15983);
    expect(metrics.tokens.cacheRead).toBe(1916800);
    expect(metrics.tokens.uncachedInput).toBe(2198718 - 1916800);
  });

  it('counts findings by severity', () => {
    const metrics = extractRunMetrics(partialArtifact(), { runId: '48547737069' });

    expect(metrics.findingsBySeverity.high).toBe(3);
    expect(metrics.findingsBySeverity.medium).toBe(4);
    expect(metrics.findingsBySeverity.low).toBe(4);
    expect(metrics.findingsTotal).toBe(11);
  });

  it('judges a complete run as complete and reports reused groups', () => {
    const metrics = extractRunMetrics(completeArtifact(), { runId: '48740251248' });

    expect(metrics.verdict).toBe('complete');
    expect(metrics.coverage.reused).toBe(2);
    expect(exitCodeForVerdict(metrics.verdict)).toBe(0);
  });

  it('judges a timed-out run as timeout rather than silently passing', () => {
    const artifact = partialArtifact();
    artifact.manifest.terminal_state = 'failed';
    artifact.warnings = [{ type: 'review_timeout', message: 'task exceeded 20m' }];
    artifact.summary.budget_exceeded = false;

    const metrics = extractRunMetrics(artifact, { runId: '1' });

    expect(metrics.verdict).toBe('timeout');
    expect(exitCodeForVerdict(metrics.verdict)).toBe(1);
  });

  it('degrades to unknown on a malformed artifact instead of throwing', () => {
    const metrics = extractRunMetrics({ nope: true }, { runId: '1' });

    expect(metrics.verdict).toBe('unknown');
    expect(metrics.coverage.selected).toBe(0);
    expect(metrics.findingsTotal).toBe(0);
    expect(exitCodeForVerdict(metrics.verdict)).toBe(1);
  });

  it('folds a safe skipped run (0 selected, 0 failed, all excluded) into complete', () => {
    const artifact = {
      status: 'skipped',
      message: 'Review skipped: no items were selected.',
      manifest: {
        terminal_state: 'skipped',
        elapsed_ms: 20,
        input: { resolved_base: 'base', resolved_head: 'head' },
        coverage: {
          selected: [],
          completed: [],
          reused: [],
          failed: [],
          excluded: [{ path: 'docs/README.md', exclude_reason: 'unsupported_ext' }],
        },
      },
      summary: { total_tokens: 0, input_tokens: 0, output_tokens: 0 },
      comments: [],
    };

    const metrics = extractRunMetrics(artifact, { runId: '50981914892' });

    expect(metrics.verdict).toBe('complete');
    expect(metrics.terminalState).toBe('skipped');
    expect(metrics.coverage).toEqual({ selected: 0, completed: 0, reused: 0, failed: 0 });
    expect(exitCodeForVerdict(metrics.verdict)).toBe(0);
  });

  it('keeps skipped as unknown when coverage is missing or non-empty', () => {
    const missingCoverage = extractRunMetrics(
      { manifest: { terminal_state: 'skipped' }, comments: [] },
      { runId: '2' },
    );
    expect(missingCoverage.verdict).toBe('unknown');
    expect(exitCodeForVerdict(missingCoverage.verdict)).toBe(1);

    const withSelected = extractRunMetrics(
      {
        manifest: {
          terminal_state: 'skipped',
          coverage: { selected: [{}], completed: [], reused: [], failed: [] },
        },
        comments: [],
      },
      { runId: '3' },
    );
    expect(withSelected.verdict).toBe('unknown');
    expect(exitCodeForVerdict(withSelected.verdict)).toBe(1);

    const withFailed = extractRunMetrics(
      {
        manifest: {
          terminal_state: 'skipped',
          coverage: { selected: [], completed: [], reused: [], failed: [{}] },
        },
        comments: [],
      },
      { runId: '4' },
    );
    expect(withFailed.verdict).toBe('unknown');
    expect(exitCodeForVerdict(withFailed.verdict)).toBe(1);
  });
});

describe('formatCoverageLine', () => {
  it('states how much of the selection was actually covered', () => {
    const line = formatCoverageLine(extractRunMetrics(partialArtifact(), { runId: '48547737069' }));

    expect(line).toContain('14/51');
    expect(line).toContain('37');
  });

  it('marks reused groups when a run was incremental', () => {
    const line = formatCoverageLine(
      extractRunMetrics(completeArtifact(), { runId: '48740251248' }),
    );

    expect(line).toContain('3/3');
    expect(line).toContain('复用 2');
  });
});
