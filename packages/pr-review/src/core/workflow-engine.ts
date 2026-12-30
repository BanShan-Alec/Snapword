import {
  type CheckGateResult,
  CI_CHECK_PENDING_STATES,
  CI_CHECK_SUCCESS_STATE,
  type ConflictCheckResult,
  type VcsProvider,
} from '../ports/vcs-provider.ts';
import { toErrorMessage } from '../utils/process.ts';
import {
  formatClosingPrMergeAdvice,
  isSpecPr,
  type MergedPrReviewStatus,
} from './review-status.ts';

export interface Clock {
  sleep: (ms: number) => Promise<void>;
}

export interface WorkflowLogger {
  log: (...args: unknown[]) => void;
  warn: (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
}

export interface MergeConfirmationInfo {
  branch: string;
  targetBranch: string;
}

export interface PrWorkflowEngineOptions {
  vcs: VcsProvider;
  clock?: Clock;
  logger?: WorkflowLogger;
  confirmMerge?: (info: MergeConfirmationInfo) => Promise<boolean> | boolean;
  /** 合并 Spec PR 前查询已合入 Closing PR 的异步 OCR 状态（仅用于非阻塞提醒） */
  inspectClosingPrs?: (
    specBranch: string,
  ) => Promise<MergedPrReviewStatus[]> | MergedPrReviewStatus[];
}

export interface MergeResult {
  merged: boolean;
  cancelled?: boolean;
  branch: string;
  targetBranch: string;
}

export interface MergePrOptions {
  yes?: boolean;
  maxPolls?: number;
  pollIntervalMs?: number;
  requiredChecks?: string[];
}

const DEFAULT_POLL_INTERVAL_MS = 15_000;
const DEFAULT_MAX_POLLS = 40;

/** 工单 PR / 收口 PR 合入规格分支前只需通过的基础门禁 */
export const BASELINE_CHECKS = ['typecheck', 'lint', 'test'] as const;
/** 默认分支保护不可读时的兜底必需门禁 */
export const DEFAULT_MAIN_REQUIRED_CHECKS = ['typecheck', 'lint', 'test', 'e2e'] as const;

export class PrWorkflowEngine {
  private readonly vcs: VcsProvider;
  private readonly clock: Clock;
  private readonly logger: WorkflowLogger;
  private readonly confirmMergeCallback?: (
    info: MergeConfirmationInfo,
  ) => Promise<boolean> | boolean;
  private readonly inspectClosingPrs?: (
    specBranch: string,
  ) => Promise<MergedPrReviewStatus[]> | MergedPrReviewStatus[];

  constructor(options: PrWorkflowEngineOptions) {
    this.vcs = options.vcs;
    this.clock = options.clock ?? {
      sleep: (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)),
    };
    this.logger = options.logger ?? {
      log: console.log,
      warn: console.warn,
      error: console.error,
    };
    this.confirmMergeCallback = options.confirmMerge;
    this.inspectClosingPrs = options.inspectClosingPrs;
  }

  private async preflight(): Promise<{ branch: string; defaultBranch: string }> {
    await this.vcs.ensureAuth();
    const ctx = await this.vcs.getBranchContext();
    if (!ctx.isClean) {
      const filesHint =
        ctx.uncommittedFiles.length > 0 ? ` (${ctx.uncommittedFiles.join(', ')})` : '';
      throw new Error(`工作区存在未提交变更: 先 commit 或 stash${filesHint}`);
    }

    const branch = ctx.currentBranch;
    const defaultBranch = ctx.defaultBranch;
    if (!branch || branch === defaultBranch || branch === 'HEAD') {
      throw new Error(`当前分支 "${branch || 'detached HEAD'}", 请在 feature 分支上执行`);
    }
    if ((ctx.unpushedCommits ?? 0) > 0) {
      throw new Error(
        `本地分支 "${branch}" 存在 ${ctx.unpushedCommits} 个未推送提交，请先执行 git push 后再合并`,
      );
    }

    return { branch, defaultBranch };
  }

  async checkConflict(
    branchName?: string,
    targetBranchName?: string,
  ): Promise<ConflictCheckResult> {
    const ctx = !branchName || !targetBranchName ? await this.vcs.getBranchContext() : null;
    const branch = branchName ?? ctx?.currentBranch ?? '';
    const targetBranch = targetBranchName ?? ctx?.defaultBranch ?? '';
    return this.vcs.checkConflict(branch, targetBranch);
  }

  /** 解析本次合并需要等待的检查集合：显式 > 默认分支保护 > 基础门禁 */
  private async resolveRequiredChecks(
    baseBranch: string,
    defaultBranch: string,
    explicit?: string[],
  ): Promise<string[]> {
    if (explicit && explicit.length > 0) return explicit;

    if (baseBranch === defaultBranch) {
      const protectedChecks = await this.vcs.getRequiredCheckNames(baseBranch);
      if (protectedChecks && protectedChecks.length > 0) return protectedChecks;
      this.logger.log(
        `  ⚠ 分支保护不可读，使用默认必需门禁集合 (${DEFAULT_MAIN_REQUIRED_CHECKS.join('/')})`,
      );
      return [...DEFAULT_MAIN_REQUIRED_CHECKS];
    }
    return [...BASELINE_CHECKS];
  }

  async waitForChecks(
    branch: string,
    options?: {
      maxPolls?: number;
      pollIntervalMs?: number;
      baseBranch?: string;
      defaultBranch?: string;
      requiredChecks?: string[];
    },
  ): Promise<CheckGateResult> {
    const maxPolls = options?.maxPolls ?? DEFAULT_MAX_POLLS;
    const interval = options?.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    const defaultBranch =
      options?.defaultBranch ?? (await this.vcs.getBranchContext()).defaultBranch;
    const baseBranch = options?.baseBranch ?? defaultBranch;
    const required = await this.resolveRequiredChecks(
      baseBranch,
      defaultBranch,
      options?.requiredChecks,
    );
    const isRequired = (name: string): boolean => required.includes(name);

    for (let poll = 1; poll <= maxPolls; poll++) {
      const rawChecks = await this.vcs.getChecks(branch);
      if (rawChecks === null) {
        this.logger.log(`  [${poll}/${maxPolls}] checks 尚未注册, ${interval / 1000}s 后重试…`);
        await this.clock.sleep(interval);
        continue;
      }

      const checks = rawChecks.filter((c) => isRequired(c.name));
      if (checks.length === 0) {
        this.logger.log(
          `  [${poll}/${maxPolls}] 等待检查上报: ${required.join(', ')} (${interval / 1000}s 后检查)`,
        );
        await this.clock.sleep(interval);
        continue;
      }

      const isPendingState = (state: string): boolean =>
        (CI_CHECK_PENDING_STATES as readonly string[]).includes(state);

      // 任何既非 SUCCESS 也非 PENDING 的终态（含 FAILURE / ERROR / CANCELLED / TIMED_OUT /
      // STARTUP_FAILURE / ACTION_REQUIRED / SKIPPING / STALE / NEUTRAL 等）一律视为门禁未通过
      const failed = checks.filter(
        (c) => c.state !== CI_CHECK_SUCCESS_STATE && !isPendingState(c.state),
      );
      if (failed.length > 0) {
        const detail = failed.map((c) => `${c.name} (${c.state})`).join(', ');
        throw new Error(`门禁失败: ${detail}\n修复后 push 触发重跑`);
      }

      const reportedNames = new Set(checks.map((c) => c.name));
      const missing = required.filter((name) => !reportedNames.has(name));
      const pending = checks.filter((c) => isPendingState(c.state));
      if (missing.length === 0 && pending.length === 0) {
        this.logger.log(`✓ 所有所需检查均已通过 (${checks.length} 项)`);
        return {
          status: 'PASSED',
          checks,
        };
      }

      const waitingLabels = [...pending.map((c) => c.name), ...missing.map((n) => `${n}(未上报)`)];
      this.logger.log(
        `  [${poll}/${maxPolls}] 仍在等待: ${waitingLabels.join(', ')} (${interval / 1000}s 后检查)`,
      );
      await this.clock.sleep(interval);
    }

    throw new Error(`门禁等待超时 (${(interval * maxPolls) / 1000}s), 请至 GitHub 确认状态`);
  }

  async mergePr(options?: MergePrOptions): Promise<MergeResult> {
    const { branch, defaultBranch } = await this.preflight();
    this.logger.log('→ 检查与目标分支是否存在代码冲突…');

    const pr = await this.vcs.getPrForBranch(branch);
    const targetBranch = pr?.baseRefName ?? defaultBranch;

    if (pr?.mergeable === 'CONFLICTING') {
      throw new Error(
        `检测到分支 "${branch}" 与目标分支 "${targetBranch}" 存在代码冲突: GitHub 标记该 PR 处于 CONFLICTING 状态，请在本地解决冲突并推送后再合并`,
      );
    }

    const conflict = await this.vcs.checkConflict(branch, targetBranch, { existingPr: pr });
    if (conflict.hasConflict) {
      const details = conflict.details ? `: ${conflict.details}` : '';
      throw new Error(
        `检测到分支 "${branch}" 与目标分支 "${targetBranch}" 存在代码冲突${details}，请在本地解决冲突并推送后再合并`,
      );
    }
    this.logger.log(`✓ 与 origin/${targetBranch} 无代码冲突`);

    if (isSpecPr(branch, targetBranch, defaultBranch) && this.inspectClosingPrs) {
      try {
        const closingPrs = await this.inspectClosingPrs(branch);
        for (const line of formatClosingPrMergeAdvice(closingPrs)) {
          this.logger.log(line);
        }
      } catch (err: unknown) {
        this.logger.warn(
          `⚠️ 查询 Closing PR 异步 OCR 状态失败（不阻塞合并，可手动运行 pnpm pr-review review-status --spec-branch ${branch} 确认）: ${toErrorMessage(err)}`,
        );
      }
    }

    if (!options?.yes && this.confirmMergeCallback) {
      const confirmed = await this.confirmMergeCallback({ branch, targetBranch });
      if (!confirmed) {
        this.logger.log('已取消合并操作。');
        return { merged: false, cancelled: true, branch, targetBranch };
      }
    }

    this.logger.log(`→ 等待 ${branch} 的所需检查通过…`);
    await this.waitForChecks(branch, {
      maxPolls: options?.maxPolls,
      pollIntervalMs: options?.pollIntervalMs,
      baseBranch: targetBranch,
      defaultBranch,
      requiredChecks: options?.requiredChecks,
    });

    this.logger.log('→ 检查通过, squash 合并并删除远端分支');
    await this.vcs.mergePr({
      branch,
      squash: true,
      deleteBranch: true,
    });

    try {
      await this.vcs.syncLocalBranch(targetBranch);
      this.logger.log(`✓ 已同步本地 ${targetBranch}`);
    } catch (err: unknown) {
      this.logger.warn(
        `⚠️ 远端已合并，但同步本地 ${targetBranch} 失败: ${toErrorMessage(err)}；请手动 fetch 并 fast-forward`,
      );
    }
    this.logger.log(`\n已合并并删除远端分支。清理本地分支:\n  git branch -d ${branch}`);
    return { merged: true, branch, targetBranch };
  }
}
