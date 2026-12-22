import { describe, expect, it, vi } from 'vitest';
import { InMemoryVcsAdapter } from '../../src/adapters/in-memory-vcs.ts';
import { PrWorkflowEngine } from '../../src/core/workflow-engine.ts';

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
  });
});
