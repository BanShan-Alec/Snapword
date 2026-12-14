import { describe, expect, it } from 'vitest';
import { formatDashboard } from '../../src/core/dashboard.ts';
import { computeFingerprint } from '../../src/core/diff.ts';
import type { CiCheckItem, HistoricalIssueState, OcrResult, RunInfo } from '../../src/types.ts';

describe('formatDashboard', () => {
  const baseRunInfo: RunInfo = {
    id: '123456',
    round: 2,
    totalRuns: 2,
    status: 'success',
  };

  it('correctly renders header with PR number, round, and run ID', () => {
    const md = formatDashboard(
      'feat/test',
      38,
      'owner/repo',
      'sha123',
      baseRunInfo,
      { comments: [] },
      new Map(),
      new Map(),
      [],
    );

    expect(md).toContain('# 🛡️ AI 代码质量评审看板 (PR #38 - 第 2 轮)');
    expect(md).toContain('[#38](https://github.com/owner/repo/pull/38)');
    expect(md).toContain('Run ID: `123456`');
  });

  it('sorts CI Checks by established priority and maps statuses', () => {
    const ciChecks: CiCheckItem[] = [
      { name: 'e2e', conclusion: 'SUCCESS', detailsUrl: 'http://e2e' },
      { name: 'lint', conclusion: 'SUCCESS', detailsUrl: 'http://lint' },
      { name: 'typecheck', conclusion: 'FAILURE', detailsUrl: 'http://typecheck' },
    ];

    const md = formatDashboard(
      'feat/test',
      38,
      'owner/repo',
      'sha123',
      baseRunInfo,
      { comments: [] },
      new Map(),
      new Map(),
      ciChecks,
    );

    const lintIndex = md.indexOf('**lint**');
    const typecheckIndex = md.indexOf('**typecheck**');
    const e2eIndex = md.indexOf('**e2e**');

    // Priority: lint (1) < typecheck (2) < e2e (4)
    expect(lintIndex).toBeLessThan(typecheckIndex);
    expect(typecheckIndex).toBeLessThan(e2eIndex);

    expect(md).toContain('**lint** | ✅ Pass');
    expect(md).toContain('**typecheck** | ❌ Fail');
  });

  it.each([
    ['CANCELLED', '', '⚪ Cancelled'],
    ['SKIPPED', '', '⏭️ Skipped'],
    ['TIMED_OUT', '', '⏰ Timed out'],
    ['', 'IN_PROGRESS', '🟡 Running'],
    ['', 'QUEUED', '⚪ Queued'],
  ])('maps CI conclusion %s / status %s to its badge', (conclusion, status, badge) => {
    const ciChecks: CiCheckItem[] = [{ name: 'test', conclusion, status, detailsUrl: '' }];

    const md = formatDashboard(
      'feat/test',
      38,
      'owner/repo',
      'sha123',
      baseRunInfo,
      { comments: [] },
      new Map(),
      new Map(),
      ciChecks,
    );

    expect(md).toContain(`| **test** | ${badge} |`);
  });

  it('renders resolved items with strikethrough when historical issue is absent in current run', () => {
    const historicalMap = new Map<string, HistoricalIssueState>();
    const resolvedFp = computeFingerprint('packages/main/old.ts', '这是上一轮报出的旧问题');
    historicalMap.set(resolvedFp, {
      path: 'packages/main/old.ts',
      line: 10,
      summary: '这是上一轮报出的旧问题',
      isIgnored: false,
      userNote: '',
      fingerprint: resolvedFp,
    });

    // 当前轮次中已无该问题
    const md = formatDashboard(
      'feat/test',
      38,
      'owner/repo',
      'sha123',
      baseRunInfo,
      { comments: [] },
      new Map(),
      new Map(historicalMap),
      [],
    );

    expect(md).toContain('### ✨ 上一轮已成功解决 (1 项)');
    expect(md).toContain('- ~~[`packages/main/old.ts`#L10] 这是上一轮报出的旧问题~~');
  });

  it('tags persisting issues as [🔄 持续存在] and inherits user notes', () => {
    const historicalMap = new Map<string, HistoricalIssueState>();
    const fp = computeFingerprint('packages/main/foo.ts', '持续存在的问题');
    historicalMap.set(fp, {
      path: 'packages/main/foo.ts',
      line: 20,
      summary: '持续存在的问题',
      isIgnored: false,
      userNote: '我的定制修改批注',
      fingerprint: fp,
    });

    const ocrResult: OcrResult = {
      comments: [
        {
          path: 'packages/main/foo.ts',
          line: 20,
          content: '持续存在的问题',
          severity: 'medium',
        },
      ],
    };

    const md = formatDashboard(
      'feat/test',
      38,
      'owner/repo',
      'sha123',
      baseRunInfo,
      ocrResult,
      new Map(),
      historicalMap,
      [],
    );

    expect(md).toContain('[⏳ 历史未决]');
    expect(md).toContain('我的定制修改批注 *(继承自上一轮批注)*');
    // Medium issue default: [x] 采纳修复
    expect(md).toContain('- [x] **采纳修复 (默认修复)**');
  });

  it('tags new issues as [🆕 本轮新增] and defaults low severity to ignored', () => {
    const ocrResult: OcrResult = {
      comments: [
        {
          path: 'packages/shared/bar.ts',
          line: 5,
          content: '这是一条低优建议',
          severity: 'low',
        },
      ],
    };

    const md = formatDashboard(
      'feat/test',
      38,
      'owner/repo',
      'sha123',
      baseRunInfo,
      ocrResult,
      new Map(),
      new Map(),
      [],
    );

    expect(md).toContain('[🆕 本轮新增]');
    expect(md).toContain('- [ ] **手动采纳修复 (默认忽略)**');
  });
});

describe('formatDashboard with run metrics', () => {
  const runInfo: RunInfo = { id: '48547737069', round: 3, totalRuns: 3, status: 'success' };

  function metricsFixture(overrides: Partial<Parameters<typeof formatDashboard>[9]> = {}) {
    return {
      metrics: {
        runId: '48547737069',
        headSha: 'abc',
        baseRef: 'main',
        mergeBase: 'base',
        terminalState: 'partial',
        status: 'partial',
        model: null,
        verdict: 'budget' as const,
        reason: 'token 预算耗尽，部分文件未审',
        elapsedMs: 1,
        budgetExceeded: true,
        coverage: { selected: 51, completed: 14, reused: 0, failed: 37 },
        tokens: { total: 1, input: 1, output: 0, cacheRead: 0, uncachedInput: 1 },
        findingsBySeverity: { critical: 0, high: 0, medium: 0, low: 0, unknown: 0 },
        findingsTotal: 0,
      },
      ...overrides,
    };
  }

  it('reports real coverage instead of the misleading selected-file count', () => {
    const data: OcrResult = { summary: { files_reviewed: 51 }, comments: [] };

    const md = formatDashboard(
      'feat/test',
      101,
      'owner/repo',
      'sha',
      runInfo,
      data,
      new Map(),
      new Map(),
      [],
      metricsFixture(),
    );

    expect(md).toContain('覆盖 14/51');
    expect(md).toContain('BUDGET');
    expect(md).not.toContain('审查文件 51 个');
  });

  it('does not claim historical issues were resolved on an incremental round', () => {
    const historical: HistoricalIssueState = {
      path: 'packages/main/src/a.ts',
      line: 10,
      summary: '上一轮的问题',
      isIgnored: false,
      userNote: '',
      fingerprint: computeFingerprint('packages/main/src/a.ts', '上一轮的问题'),
    };

    const md = formatDashboard(
      'feat/test',
      101,
      'owner/repo',
      'sha',
      runInfo,
      { comments: [] },
      new Map(),
      new Map([[historical.fingerprint, historical]]),
      [],
      metricsFixture({
        metrics: {
          ...metricsFixture().metrics,
          coverage: { selected: 51, completed: 51, reused: 3, failed: 0 },
          verdict: 'complete',
        },
      }),
    );

    expect(md).not.toContain('成功解决历史问题');
    expect(md).toContain('增量');
  });
});
