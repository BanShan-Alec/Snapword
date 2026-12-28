import { describe, expect, it, vi } from 'vitest';
import { InMemoryVcsAdapter } from '../../src/adapters/in-memory-vcs.ts';
import {
  BASELINE_CHECKS,
  DEFAULT_MAIN_REQUIRED_CHECKS,
  PrWorkflowEngine,
} from '../../src/core/workflow-engine.ts';

describe('PrWorkflowEngine', () => {
  const dummyClock = {
    sleep: vi.fn().mockResolvedValue(undefined),
  };

  describe('conflict preflight', () => {
    it('detects when conflict exists with target branch', async () => {
      const vcs = new InMemoryVcsAdapter({
        currentBranch: 'feat/conflict',
        hasConflict: true,
      });
      const engine = new PrWorkflowEngine({ vcs, clock: dummyClock });

      const check = await engine.checkConflict();
      expect(check.hasConflict).toBe(true);
      expect(check.targetBranch).toBe('main');
    });

    it('detects clean mergeable state', async () => {
      const vcs = new InMemoryVcsAdapter({
        currentBranch: 'feat/clean',
        hasConflict: false,
      });
      const engine = new PrWorkflowEngine({ vcs, clock: dummyClock });

      const check = await engine.checkConflict();
      expect(check.hasConflict).toBe(false);
    });
  });

  describe('waitForChecks', () => {
    it('succeeds immediately if all checks pass on first poll', async () => {
      const vcs = new InMemoryVcsAdapter({
        currentBranch: 'feat/checks',
        requiredChecks: ['typecheck', 'lint'],
        checksPollSequence: [
          [
            { name: 'typecheck', state: 'SUCCESS' },
            { name: 'lint', state: 'SUCCESS' },
          ],
        ],
      });
      const engine = new PrWorkflowEngine({ vcs, clock: dummyClock });

      const res = await engine.waitForChecks('feat/checks');
      expect(res.status).toBe('PASSED');
      expect(res.checks).toHaveLength(2);
    });

    it('polls multiple times when pending then passes', async () => {
      const clock = { sleep: vi.fn().mockResolvedValue(undefined) };
      const vcs = new InMemoryVcsAdapter({
        currentBranch: 'feat/checks',
        requiredChecks: ['typecheck'],
        checksPollSequence: [
          [{ name: 'typecheck', state: 'PENDING' }],
          [{ name: 'typecheck', state: 'SUCCESS' }],
        ],
      });
      const engine = new PrWorkflowEngine({ vcs, clock });

      const res = await engine.waitForChecks('feat/checks');
      expect(res.status).toBe('PASSED');
      expect(clock.sleep).toHaveBeenCalledTimes(1);
    });

    it('fails fast when a required check fails', async () => {
      const vcs = new InMemoryVcsAdapter({
        currentBranch: 'feat/checks',
        requiredChecks: ['typecheck'],
        checksPollSequence: [[{ name: 'typecheck', state: 'FAILURE' }]],
      });
      const engine = new PrWorkflowEngine({ vcs, clock: dummyClock });

      await expect(engine.waitForChecks('feat/checks')).rejects.toThrow(
        '门禁失败: typecheck (FAILURE)',
      );
    });

    it('throws timeout error when exceeding maxPolls', async () => {
      const vcs = new InMemoryVcsAdapter({
        currentBranch: 'feat/checks',
        requiredChecks: ['typecheck'],
        checksPollSequence: [[{ name: 'typecheck', state: 'PENDING' }]],
      });
      const engine = new PrWorkflowEngine({ vcs, clock: dummyClock });

      await expect(
        engine.waitForChecks('feat/checks', { maxPolls: 3, pollIntervalMs: 10 }),
      ).rejects.toThrow('门禁等待超时');
    });

    it('waits until all required checks have reported before passing', async () => {
      const clock = { sleep: vi.fn().mockResolvedValue(undefined) };
      const vcs = new InMemoryVcsAdapter({
        currentBranch: 'feat/partial-report',
        requiredChecks: ['typecheck', 'lint', 'test'],
        checksPollSequence: [
          [{ name: 'lint', state: 'SUCCESS' }],
          [
            { name: 'lint', state: 'SUCCESS' },
            { name: 'typecheck', state: 'SUCCESS' },
            { name: 'test', state: 'SUCCESS' },
          ],
        ],
      });
      const engine = new PrWorkflowEngine({ vcs, clock });

      const res = await engine.waitForChecks('feat/partial-report');
      expect(res.status).toBe('PASSED');
      expect(res.checks).toHaveLength(3);
      expect(clock.sleep).toHaveBeenCalledTimes(1);
    });

    it('fails on non-success terminal states such as SKIPPING or STARTUP_FAILURE', async () => {
      const vcs = new InMemoryVcsAdapter({
        currentBranch: 'feat/skipped-check',
        requiredChecks: ['typecheck', 'e2e'],
        checksPollSequence: [
          [
            { name: 'typecheck', state: 'SUCCESS' },
            { name: 'e2e', state: 'SKIPPING' },
          ],
        ],
      });
      const engine = new PrWorkflowEngine({ vcs, clock: dummyClock });

      await expect(engine.waitForChecks('feat/skipped-check')).rejects.toThrow(
        '门禁失败: e2e (SKIPPING)',
      );
    });

    it('treats EXPECTED and REQUESTED check states as pending instead of failing', async () => {
      const clock = { sleep: vi.fn().mockResolvedValue(undefined) };
      const vcs = new InMemoryVcsAdapter({
        currentBranch: 'feat/requested-check',
        requiredChecks: ['typecheck', 'e2e'],
        checksPollSequence: [
          [
            { name: 'typecheck', state: 'EXPECTED' },
            { name: 'e2e', state: 'REQUESTED' },
          ],
          [
            { name: 'typecheck', state: 'SUCCESS' },
            { name: 'e2e', state: 'SUCCESS' },
          ],
        ],
      });
      const engine = new PrWorkflowEngine({ vcs, clock });

      const res = await engine.waitForChecks('feat/requested-check');
      expect(res.status).toBe('PASSED');
      expect(clock.sleep).toHaveBeenCalledTimes(1);
    });

    it('keeps docs out of baseline and default main required checks', () => {
      expect(BASELINE_CHECKS).toEqual(['typecheck', 'lint', 'test']);
      expect(DEFAULT_MAIN_REQUIRED_CHECKS).toEqual(['typecheck', 'lint', 'test', 'e2e']);
      expect(BASELINE_CHECKS).not.toContain('docs');
      expect(DEFAULT_MAIN_REQUIRED_CHECKS).not.toContain('docs');
    });
  });

  describe('mergePr', () => {
    it('throws if workspace is dirty', async () => {
      const vcs = new InMemoryVcsAdapter({
        isClean: false,
        uncommittedFiles: ['packages/pr-review/src/cli.ts'],
      });
      const engine = new PrWorkflowEngine({ vcs, clock: dummyClock });

      await expect(engine.mergePr({ yes: true })).rejects.toThrow('工作区存在未提交变更');
    });

    it('throws if current branch is main', async () => {
      const vcs = new InMemoryVcsAdapter({
        currentBranch: 'main',
        defaultBranch: 'main',
      });
      const engine = new PrWorkflowEngine({ vcs, clock: dummyClock });

      await expect(engine.mergePr({ yes: true })).rejects.toThrow('请在 feature 分支上执行');
    });

    it('throws if local branch has unpushed commits', async () => {
      const vcs = new InMemoryVcsAdapter({
        currentBranch: 'feat/unpushed',
        defaultBranch: 'main',
        unpushedCommits: 2,
      });
      const engine = new PrWorkflowEngine({ vcs, clock: dummyClock });

      await expect(engine.mergePr({ yes: true })).rejects.toThrow('存在 2 个未推送提交');
      expect(vcs.mergedPrs).toHaveLength(0);
    });

    it('aborts immediately before prompt if conflict exists', async () => {
      const vcs = new InMemoryVcsAdapter({
        currentBranch: 'feat/conflict',
        hasConflict: true,
      });
      const confirmMerge = vi.fn();
      const engine = new PrWorkflowEngine({ vcs, clock: dummyClock, confirmMerge });

      await expect(engine.mergePr()).rejects.toThrow('存在代码冲突');
      expect(confirmMerge).not.toHaveBeenCalled();
      expect(vcs.mergedPrs).toHaveLength(0);
    });

    it('fails fast on GitHub CONFLICTING mergeable without running local conflict check', async () => {
      const vcs = new InMemoryVcsAdapter({
        currentBranch: 'feat/gh-conflict',
        existingPr: {
          number: 9,
          title: 'feat: conflict',
          url: 'https://example.com/9',
          baseRefName: 'spec/demo',
          headRefName: 'feat/gh-conflict',
          mergeable: 'CONFLICTING',
        },
      });
      const checkConflictSpy = vi.spyOn(vcs, 'checkConflict');
      const engine = new PrWorkflowEngine({ vcs, clock: dummyClock });

      await expect(engine.mergePr({ yes: true })).rejects.toThrow('CONFLICTING');
      expect(checkConflictSpy).not.toHaveBeenCalled();
      expect(vcs.mergedPrs).toHaveLength(0);
    });

    it('cancels merge gracefully if user rejects prompt', async () => {
      const vcs = new InMemoryVcsAdapter({
        currentBranch: 'feat/cancel',
        hasConflict: false,
      });
      const confirmMerge = vi.fn().mockResolvedValue(false);
      const engine = new PrWorkflowEngine({ vcs, clock: dummyClock, confirmMerge });

      const result = await engine.mergePr();
      expect(result.cancelled).toBe(true);
      expect(vcs.mergedPrs).toHaveLength(0);
    });

    it('waits for checks and squash merges when confirmed', async () => {
      const vcs = new InMemoryVcsAdapter({
        currentBranch: 'feat/merge',
        hasConflict: false,
        requiredChecks: ['typecheck'],
        checksPollSequence: [[{ name: 'typecheck', state: 'SUCCESS' }]],
      });
      const confirmMerge = vi.fn().mockResolvedValue(true);
      const engine = new PrWorkflowEngine({ vcs, clock: dummyClock, confirmMerge });

      const result = await engine.mergePr();
      expect(result.merged).toBe(true);
      expect(vcs.mergedPrs).toHaveLength(1);
      expect(vcs.mergedPrs[0]).toEqual({
        branch: 'feat/merge',
        squash: true,
        deleteBranch: true,
      });
      expect(vcs.syncedBranches).toEqual(['main']);
    });

    it('still reports merge success when syncing the local branch fails', async () => {
      const vcs = new InMemoryVcsAdapter({
        currentBranch: 'feat/merge-sync-fail',
        hasConflict: false,
        requiredChecks: ['typecheck'],
        checksPollSequence: [[{ name: 'typecheck', state: 'SUCCESS' }]],
      });
      vi.spyOn(vcs, 'syncLocalBranch').mockRejectedValue(new Error('network down'));
      const warn = vi.fn();
      const logger = { log: vi.fn(), warn, error: vi.fn() };
      const engine = new PrWorkflowEngine({ vcs, clock: dummyClock, logger });

      const result = await engine.mergePr({ yes: true });
      expect(result.merged).toBe(true);
      expect(vcs.mergedPrs).toHaveLength(1);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('同步本地 main 失败'));
    });

    it('waits only for baseline checks when merging into a Spec branch', async () => {
      const vcs = new InMemoryVcsAdapter({
        currentBranch: 'feat/ticket-1',
        hasConflict: false,
        existingPr: {
          number: 7,
          title: 'feat: ticket',
          url: 'http://pr/7',
          baseRefName: 'spec/demo',
          headRefName: 'feat/ticket-1',
        },
        requiredChecks: ['typecheck', 'lint', 'test', 'e2e'],
        checksPollSequence: [
          [
            { name: 'typecheck', state: 'SUCCESS' },
            { name: 'lint', state: 'SUCCESS' },
            { name: 'test', state: 'SUCCESS' },
          ],
        ],
      });
      const engine = new PrWorkflowEngine({ vcs, clock: dummyClock });

      await engine.mergePr({ yes: true });

      expect(vcs.mergedPrs).toHaveLength(1);
      expect(vcs.syncedBranches).toEqual(['spec/demo']);
    });

    it('honours an explicit --required check list', async () => {
      const vcs = new InMemoryVcsAdapter({
        currentBranch: 'feat/ticket-2',
        hasConflict: false,
        existingPr: {
          number: 8,
          title: 'feat: ticket 2',
          url: 'http://pr/8',
          baseRefName: 'spec/demo',
          headRefName: 'feat/ticket-2',
        },
        requiredChecks: ['typecheck'],
        checksPollSequence: [[{ name: 'typecheck', state: 'SUCCESS' }]],
      });
      const engine = new PrWorkflowEngine({ vcs, clock: dummyClock });

      await engine.mergePr({ yes: true, requiredChecks: ['typecheck'] });

      expect(vcs.mergedPrs).toHaveLength(1);
    });

    it('prints closing PR review advice before confirmation when merging a Spec PR', async () => {
      const vcs = new InMemoryVcsAdapter({
        currentBranch: 'spec/demo',
        defaultBranch: 'main',
        hasConflict: false,
        existingPr: {
          number: 20,
          title: 'spec: demo',
          url: 'https://example.com/20',
          baseRefName: 'main',
          headRefName: 'spec/demo',
        },
        requiredChecks: ['typecheck'],
        checksPollSequence: [[{ name: 'typecheck', state: 'SUCCESS' }]],
      });
      const events: string[] = [];
      const log = vi.fn((...args: unknown[]) => {
        events.push(`log:${String(args[0])}`);
      });
      const inspectClosingPrs = vi.fn().mockResolvedValue([
        {
          prNumber: 19,
          title: 'closing: fix issues',
          url: 'https://example.com/19',
          headRefName: 'closing/demo',
          state: 'finished with full coverage' as const,
          metrics: {
            model: 'qwen',
            elapsedMs: 45_000,
            tokens: { total: 800, input: 600, output: 200, cacheRead: 0, uncachedInput: 600 },
            coverage: { selected: 2, completed: 2, reused: 0, failed: 0 },
            findingsTotal: 1,
            findingsBySeverity: { critical: 0, high: 0, medium: 1, low: 0, unknown: 0 },
          },
        },
      ]);
      const confirmMerge = vi.fn(() => {
        events.push('confirm');
        return false;
      });
      const engine = new PrWorkflowEngine({
        vcs,
        clock: dummyClock,
        logger: { log, warn: vi.fn(), error: vi.fn() },
        inspectClosingPrs,
        confirmMerge,
      });

      const result = await engine.mergePr();
      expect(result.cancelled).toBe(true);
      expect(inspectClosingPrs).toHaveBeenCalledWith('spec/demo');
      const adviceIndex = events.findIndex((e) => e.includes('合并 Spec PR 前检查'));
      const confirmIndex = events.indexOf('confirm');
      expect(adviceIndex).toBeGreaterThan(-1);
      expect(adviceIndex).toBeLessThan(confirmIndex);
      expect(log).toHaveBeenCalledWith(expect.stringContaining('请核实 PR 评论'));
    });

    it('warns and continues merging a Spec PR when inspecting closing PRs fails', async () => {
      const vcs = new InMemoryVcsAdapter({
        currentBranch: 'spec/demo',
        defaultBranch: 'main',
        hasConflict: false,
        existingPr: {
          number: 20,
          title: 'spec: demo',
          url: 'https://example.com/20',
          baseRefName: 'main',
          headRefName: 'spec/demo',
        },
        requiredChecks: ['typecheck'],
        checksPollSequence: [[{ name: 'typecheck', state: 'SUCCESS' }]],
      });
      const warn = vi.fn();
      const inspectClosingPrs = vi.fn().mockRejectedValue(new Error('gh rate limit'));
      const engine = new PrWorkflowEngine({
        vcs,
        clock: dummyClock,
        logger: { log: vi.fn(), warn, error: vi.fn() },
        inspectClosingPrs,
      });

      const result = await engine.mergePr({ yes: true });
      expect(result.merged).toBe(true);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('查询 Closing PR 异步 OCR 状态失败'),
      );
    });

    it('does not inspect closing PRs when merging non-Spec PRs', async () => {
      const vcs = new InMemoryVcsAdapter({
        currentBranch: 'feat/single-pr',
        defaultBranch: 'main',
        hasConflict: false,
        requiredChecks: ['typecheck'],
        checksPollSequence: [[{ name: 'typecheck', state: 'SUCCESS' }]],
      });
      const inspectClosingPrs = vi.fn();
      const engine = new PrWorkflowEngine({
        vcs,
        clock: dummyClock,
        inspectClosingPrs,
      });

      const result = await engine.mergePr({ yes: true });
      expect(result.merged).toBe(true);
      expect(inspectClosingPrs).not.toHaveBeenCalled();
    });
  });
});
