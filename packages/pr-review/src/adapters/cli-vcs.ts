import type {
  BranchContext,
  CheckConflictOptions,
  CiCheck,
  ConflictCheckResult,
  MergePrInput,
  PrDetails,
  VcsProvider,
} from '../ports/vcs-provider.ts';
import { ensureGhAuth, getCurrentBranch, getDefaultBranch } from '../utils/git.ts';
import { probe, probeRaw, runOrThrow, safeParseJson } from '../utils/process.ts';

function unquoteGitPath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('"') || !trimmed.endsWith('"')) return trimmed;
  try {
    return JSON.parse(trimmed) as string;
  } catch {
    return trimmed.slice(1, -1);
  }
}

function findWorktreePathForBranch(branch: string): string | null {
  const raw = probe('git', ['worktree', 'list', '--porcelain']);
  if (!raw) return null;

  let currentPath: string | null = null;
  for (const line of raw.split('\n')) {
    if (line.startsWith('worktree ')) {
      currentPath = unquoteGitPath(line.slice('worktree '.length));
    } else if (line.trim() === `branch refs/heads/${branch}`) {
      return currentPath;
    }
  }
  return null;
}

export class CliVcsAdapter implements VcsProvider {
  ensureAuth(): void {
    ensureGhAuth();
  }

  getBranchContext(): Promise<BranchContext> {
    const currentBranch = getCurrentBranch();
    const defaultBranch = process.env.DEFAULT_BRANCH || getDefaultBranch();
    const statusOutput = probe('git', ['status', '--porcelain']) ?? '';
    const uncommittedFiles = statusOutput
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => line.slice(3).trim());

    let unpushedCommits = 0;
    if (currentBranch && currentBranch !== 'HEAD') {
      const remoteRef = `refs/remotes/origin/${currentBranch}`;
      if (probe('git', ['rev-parse', '--verify', remoteRef]) !== null) {
        const aheadRaw = probe('git', ['rev-list', '--count', `${remoteRef}..HEAD`]);
        const ahead = aheadRaw ? Number.parseInt(aheadRaw, 10) : 0;
        if (Number.isFinite(ahead) && ahead > 0) {
          unpushedCommits = ahead;
        }
      }
    }

    return Promise.resolve({
      currentBranch,
      defaultBranch,
      isClean: uncommittedFiles.length === 0,
      uncommittedFiles,
      unpushedCommits,
    });
  }

  checkConflict(
    branch: string,
    targetBranch: string,
    options?: CheckConflictOptions,
  ): Promise<ConflictCheckResult> {
    const prData =
      options && 'existingPr' in options
        ? options.existingPr
        : safeParseJson<{ baseRefName?: string; mergeable?: string }>(
            probe('gh', ['pr', 'view', branch, '--json', 'baseRefName,mergeable']),
          );
    const resolvedTarget = prData?.baseRefName ?? targetBranch;

    if (prData?.mergeable === 'CONFLICTING') {
      return Promise.resolve({
        hasConflict: true,
        targetBranch: resolvedTarget,
        details: 'GitHub 标记该 PR 处于 CONFLICTING 状态',
      });
    }

    runOrThrow('git', ['fetch', 'origin', resolvedTarget]);

    const mergeTreeResult = probeRaw('git', [
      'merge-tree',
      '--write-tree',
      branch,
      `origin/${resolvedTarget}`,
    ]);
    if (mergeTreeResult.error) {
      return Promise.reject(
        new Error(`无法执行 git merge-tree 冲突检测: ${mergeTreeResult.error.message}`),
      );
    }
    if (mergeTreeResult.status === 1) {
      return Promise.resolve({
        hasConflict: true,
        targetBranch: resolvedTarget,
        details: `git merge-tree 预演检测到与 origin/${resolvedTarget} 存在冲突`,
      });
    }
    if (mergeTreeResult.status !== 0) {
      const reason = mergeTreeResult.stderr || mergeTreeResult.stdout || '未知错误';
      return Promise.reject(
        new Error(
          `git merge-tree 冲突检测异常失败 (退出码 ${mergeTreeResult.status ?? 'null'}): ${reason}`,
        ),
      );
    }

    return Promise.resolve({
      hasConflict: false,
      targetBranch: resolvedTarget,
    });
  }

  getPrForBranch(branch: string): Promise<PrDetails | null> {
    const raw = probe('gh', [
      'pr',
      'view',
      branch,
      '--json',
      'number,title,url,baseRefName,headRefName,mergeable',
    ]);
    if (!raw) return Promise.resolve(null);

    const parsed = safeParseJson<{
      number?: number;
      title?: string;
      url?: string;
      baseRefName?: string;
      headRefName?: string;
      mergeable?: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN';
    }>(raw);

    if (!parsed?.number) return Promise.resolve(null);

    return Promise.resolve({
      number: parsed.number,
      title: parsed.title || '',
      url: parsed.url || '',
      baseRefName: parsed.baseRefName || '',
      headRefName: parsed.headRefName || branch,
      mergeable: parsed.mergeable,
    });
  }

  getRequiredCheckNames(baseBranch: string): Promise<string[] | null> {
    const encodedBranch = encodeURIComponent(baseBranch);
    const raw = probe('gh', [
      'api',
      `repos/{owner}/{repo}/branches/${encodedBranch}/protection`,
      '--jq',
      '.required_status_checks.contexts[]',
    ]);

    if (raw === null) return Promise.resolve(null);
    const contexts = raw
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    return Promise.resolve(contexts);
  }

  getChecks(branch: string): Promise<CiCheck[] | null> {
    const raw = probe('gh', ['pr', 'checks', branch, '--json', 'name,state']);
    if (raw === null) return Promise.resolve(null);

    try {
      const parsed = JSON.parse(raw) as Array<{
        name?: string;
        context?: string;
        state?: string;
        status?: string;
        conclusion?: string;
      }>;

      return Promise.resolve(
        parsed.map((c) => ({
          name: c.name ?? c.context ?? '',
          state: (
            c.state ||
            c.conclusion ||
            c.status ||
            'PENDING'
          ).toUpperCase() as CiCheck['state'],
        })),
      );
    } catch {
      return Promise.resolve([]);
    }
  }

  mergePr(input: MergePrInput): Promise<void> {
    const args = ['pr', 'merge', input.branch];
    if (input.squash) args.push('--squash');
    if (input.deleteBranch) args.push('--delete-branch');
    runOrThrow('gh', args);
    return Promise.resolve();
  }

  syncLocalBranch(branch: string): Promise<void> {
    runOrThrow('git', ['fetch', 'origin', branch]);
    if (getCurrentBranch() === branch) {
      runOrThrow('git', ['merge', '--ff-only', `origin/${branch}`]);
      return Promise.resolve();
    }

    // 目标分支可能已在另一个 worktree 检出；此时直接 fetch 进 refs/heads 会被 git 拒绝，
    // 改为在该 worktree 内做 fast-forward。
    const worktreePath = findWorktreePathForBranch(branch);
    if (worktreePath) {
      runOrThrow('git', ['-C', worktreePath, 'merge', '--ff-only', `origin/${branch}`]);
    } else {
      // 复用上面已 fetch 的本地远端跟踪引用做快进，避免第二次远端 fetch
      runOrThrow('git', ['fetch', '.', `refs/remotes/origin/${branch}:refs/heads/${branch}`]);
    }
    return Promise.resolve();
  }
}
