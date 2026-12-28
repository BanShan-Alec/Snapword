import { afterEach, describe, expect, it, vi } from 'vitest';
import { CliVcsAdapter } from '../../src/adapters/cli-vcs.ts';
import { InMemoryVcsAdapter } from '../../src/adapters/in-memory-vcs.ts';
import * as processUtils from '../../src/utils/process.ts';

describe('InMemoryVcsAdapter', () => {
  it('provides configured branch context and existing PR lookup', async () => {
    const vcs = new InMemoryVcsAdapter({
      currentBranch: 'feat/test-branch',
      defaultBranch: 'main',
      isClean: true,
      existingPr: {
        number: 2,
        title: 'feat: add feature 2',
        url: 'https://github.com/owner/repo/pull/2',
        baseRefName: 'spec/demo',
        headRefName: 'feat/test-branch',
      },
    });

    const ctx = await vcs.getBranchContext();
    expect(ctx.currentBranch).toBe('feat/test-branch');
    expect(ctx.isClean).toBe(true);

    const pr = await vcs.getPrForBranch('feat/test-branch');
    expect(pr?.number).toBe(2);
    expect(pr?.baseRefName).toBe('spec/demo');

    const conflict = await vcs.checkConflict('feat/test-branch', 'main');
    expect(conflict.targetBranch).toBe('spec/demo');
  });

  it('resets internal state when reset() is called', async () => {
    const vcs = new InMemoryVcsAdapter({
      checksPollSequence: [[{ name: 'test', state: 'PENDING' }]],
    });

    await vcs.getChecks('feat/test');
    expect(vcs.currentPollIndex).toBe(1);

    vcs.reset();
    expect(vcs.currentPollIndex).toBe(0);
    expect(vcs.mergedPrs).toHaveLength(0);
    expect(vcs.syncedBranches).toHaveLength(0);
  });

  it('reports conflict according to preset status', async () => {
    const vcs = new InMemoryVcsAdapter({
      currentBranch: 'feat/conflict',
      defaultBranch: 'main',
      hasConflict: true,
    });

    const conflict = await vcs.checkConflict('feat/conflict', 'main');
    expect(conflict.hasConflict).toBe(true);
  });
});

describe('CliVcsAdapter.checkConflict', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns hasConflict=false when git merge-tree exits with 0', async () => {
    vi.spyOn(processUtils, 'runOrThrow').mockImplementation(() => {});
    vi.spyOn(processUtils, 'probe').mockReturnValue(
      JSON.stringify({ baseRefName: 'main', mergeable: 'MERGEABLE' }),
    );
    vi.spyOn(processUtils, 'probeRaw').mockReturnValue({
      status: 0,
      stdout: 'tree-sha',
      stderr: '',
    });

    const vcs = new CliVcsAdapter();
    const result = await vcs.checkConflict('feat/clean', 'main');

    expect(result).toEqual({
      hasConflict: false,
      targetBranch: 'main',
    });
  });

  it('resolves PR baseRefName before fetching and fetches the resolved target branch', async () => {
    const runSpy = vi.spyOn(processUtils, 'runOrThrow').mockImplementation(() => {});
    vi.spyOn(processUtils, 'probe').mockReturnValue(
      JSON.stringify({ baseRefName: 'spec/demo', mergeable: 'MERGEABLE' }),
    );
    const rawSpy = vi.spyOn(processUtils, 'probeRaw').mockReturnValue({
      status: 0,
      stdout: 'tree-sha',
      stderr: '',
    });

    const vcs = new CliVcsAdapter();
    const result = await vcs.checkConflict('feat/clean', 'main');

    expect(result).toEqual({ hasConflict: false, targetBranch: 'spec/demo' });
    expect(runSpy).toHaveBeenCalledTimes(1);
    expect(runSpy).toHaveBeenCalledWith('git', ['fetch', 'origin', 'spec/demo']);
    expect(rawSpy).toHaveBeenCalledWith('git', [
      'merge-tree',
      '--write-tree',
      'feat/clean',
      'origin/spec/demo',
    ]);
  });

  it('returns hasConflict=true without fetching when GitHub already reports CONFLICTING', async () => {
    const runSpy = vi.spyOn(processUtils, 'runOrThrow').mockImplementation(() => {});
    vi.spyOn(processUtils, 'probe').mockReturnValue(
      JSON.stringify({ baseRefName: 'spec/demo', mergeable: 'CONFLICTING' }),
    );
    const rawSpy = vi.spyOn(processUtils, 'probeRaw');

    const vcs = new CliVcsAdapter();
    const result = await vcs.checkConflict('feat/gh-conflict', 'main');

    expect(result.hasConflict).toBe(true);
    expect(result.targetBranch).toBe('spec/demo');
    expect(runSpy).not.toHaveBeenCalled();
    expect(rawSpy).not.toHaveBeenCalled();
  });

  it('returns hasConflict=true when git merge-tree exits with 1', async () => {
    vi.spyOn(processUtils, 'runOrThrow').mockImplementation(() => {});
    vi.spyOn(processUtils, 'probe').mockReturnValue(
      JSON.stringify({ baseRefName: 'main', mergeable: 'UNKNOWN' }),
    );
    vi.spyOn(processUtils, 'probeRaw').mockReturnValue({
      status: 1,
      stdout: 'CONFLICT (content): Merge conflict in foo.ts',
      stderr: '',
    });

    const vcs = new CliVcsAdapter();
    const result = await vcs.checkConflict('feat/conflict', 'main');

    expect(result.hasConflict).toBe(true);
    expect(result.targetBranch).toBe('main');
    expect(result.details).toContain('git merge-tree');
  });

  it('throws when git merge-tree fails with unexpected exit code such as 128', async () => {
    vi.spyOn(processUtils, 'runOrThrow').mockImplementation(() => {});
    vi.spyOn(processUtils, 'probe').mockReturnValue(null);
    vi.spyOn(processUtils, 'probeRaw').mockReturnValue({
      status: 128,
      stdout: '',
      stderr: 'fatal: Not a valid object name origin/main',
    });

    const vcs = new CliVcsAdapter();
    await expect(vcs.checkConflict('feat/invalid', 'main')).rejects.toThrow(
      'git merge-tree 冲突检测异常失败 (退出码 128)',
    );
  });

  it('throws when git merge-tree cannot be spawned', async () => {
    vi.spyOn(processUtils, 'runOrThrow').mockImplementation(() => {});
    vi.spyOn(processUtils, 'probe').mockReturnValue(null);
    vi.spyOn(processUtils, 'probeRaw').mockReturnValue({
      status: null,
      stdout: '',
      stderr: '',
      error: new Error('spawnSync git ENOENT'),
    });

    const vcs = new CliVcsAdapter();
    await expect(vcs.checkConflict('feat/enoent', 'main')).rejects.toThrow(
      '无法执行 git merge-tree 冲突检测: spawnSync git ENOENT',
    );
  });
});

describe('CliVcsAdapter.syncLocalBranch', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('fast-forwards a branch checked out in another worktree', async () => {
    vi.spyOn(processUtils, 'probe').mockImplementation((cmd, args) => {
      if (cmd === 'git' && args[0] === 'rev-parse') return 'feat/current';
      if (cmd === 'git' && args[0] === 'worktree') {
        return [
          'worktree "H:/repo with space"',
          'HEAD abc',
          'branch refs/heads/spec/demo',
          '',
          'worktree H:/repo-wt',
          'HEAD def',
          'branch refs/heads/feat/current',
        ].join('\n');
      }
      return null;
    });
    const runSpy = vi.spyOn(processUtils, 'runOrThrow').mockImplementation(() => {});

    const vcs = new CliVcsAdapter();
    await vcs.syncLocalBranch('spec/demo');

    expect(runSpy).toHaveBeenCalledWith('git', ['fetch', 'origin', 'spec/demo']);
    expect(runSpy).toHaveBeenCalledWith('git', [
      '-C',
      'H:/repo with space',
      'merge',
      '--ff-only',
      'origin/spec/demo',
    ]);
  });

  it('updates non-checked-out target branch via local remote-tracking ref without a second remote fetch', async () => {
    vi.spyOn(processUtils, 'probe').mockImplementation((cmd, args) => {
      if (cmd === 'git' && args[0] === 'rev-parse') return 'feat/current';
      if (cmd === 'git' && args[0] === 'worktree') {
        return 'worktree H:/repo\nHEAD abc\nbranch refs/heads/feat/current\n';
      }
      return null;
    });
    const runSpy = vi.spyOn(processUtils, 'runOrThrow').mockImplementation(() => {});

    const vcs = new CliVcsAdapter();
    await vcs.syncLocalBranch('main');

    expect(runSpy).toHaveBeenCalledTimes(2);
    expect(runSpy).toHaveBeenNthCalledWith(1, 'git', ['fetch', 'origin', 'main']);
    expect(runSpy).toHaveBeenNthCalledWith(2, 'git', [
      'fetch',
      '.',
      'refs/remotes/origin/main:refs/heads/main',
    ]);
  });
});

describe('CliVcsAdapter.getBranchContext', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('counts unpushed commits when origin/<branch> exists', async () => {
    vi.spyOn(processUtils, 'probe').mockImplementation((cmd, args) => {
      if (cmd === 'git' && args[0] === 'rev-parse' && args[1] === '--abbrev-ref') {
        return 'feat/local-commits';
      }
      if (cmd === 'git' && args[0] === 'symbolic-ref') return 'origin/main';
      if (cmd === 'git' && args[0] === 'status') return '';
      if (cmd === 'git' && args[0] === 'rev-parse' && args[1] === '--verify') {
        return 'abc123';
      }
      if (cmd === 'git' && args[0] === 'rev-list') return '3';
      return null;
    });

    const vcs = new CliVcsAdapter();
    const ctx = await vcs.getBranchContext();
    expect(ctx.currentBranch).toBe('feat/local-commits');
    expect(ctx.isClean).toBe(true);
    expect(ctx.unpushedCommits).toBe(3);
  });
});
