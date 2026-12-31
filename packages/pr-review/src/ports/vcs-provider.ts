export interface BranchContext {
  currentBranch: string;
  defaultBranch: string;
  isClean: boolean;
  uncommittedFiles: string[];
  /** 本地分支领先于 `origin/<currentBranch>` 的未推送提交数（不存在远端跟踪引用时为 0） */
  unpushedCommits?: number;
}

export interface PrDetails {
  number: number;
  title: string;
  url: string;
  baseRefName: string;
  headRefName: string;
  mergeable?: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN';
}

export const CI_CHECK_SUCCESS_STATE = 'SUCCESS' as const;

export const CI_CHECK_FAILURE_STATES = [
  'FAILURE',
  'ERROR',
  'CANCELLED',
  'TIMED_OUT',
  'STARTUP_FAILURE',
  'ACTION_REQUIRED',
  'SKIPPING',
  'STALE',
] as const;

export const CI_CHECK_PENDING_STATES = [
  'PENDING',
  'IN_PROGRESS',
  'QUEUED',
  'WAITING',
  'EXPECTED',
  'REQUESTED',
] as const;

export type CiCheckFailureState = (typeof CI_CHECK_FAILURE_STATES)[number];
export type CiCheckPendingState = (typeof CI_CHECK_PENDING_STATES)[number];

export interface CiCheck {
  name: string;
  state: typeof CI_CHECK_SUCCESS_STATE | CiCheckFailureState | CiCheckPendingState | (string & {});
}

export interface CheckGateResult {
  status: 'PASSED' | 'FAILED' | 'TIMEOUT';
  checks: CiCheck[];
}

export interface MergePrInput {
  branch: string;
  squash: boolean;
  deleteBranch: boolean;
}

export interface ConflictCheckResult {
  hasConflict: boolean;
  targetBranch: string;
  details?: string;
}

export interface CheckConflictOptions {
  /** 已通过 getPrForBranch 拉取到的 PR 元数据（含 null 表示无 PR），传入后跳过重复的 gh pr view */
  existingPr?: Pick<PrDetails, 'baseRefName' | 'mergeable'> | null;
}

/**
 * VCS Provider 端口：仅保留安全合入护栏所需的最小 Git 与 GitHub 契约。
 */
export interface VcsProvider {
  ensureAuth(): Promise<void> | void;
  getBranchContext(): Promise<BranchContext>;
  checkConflict(
    branch: string,
    targetBranch: string,
    options?: CheckConflictOptions,
  ): Promise<ConflictCheckResult>;
  getPrForBranch(branch: string): Promise<PrDetails | null>;
  getRequiredCheckNames(baseBranch: string): Promise<string[] | null>;
  getChecks(branch: string): Promise<CiCheck[] | null>;
  mergePr(input: MergePrInput): Promise<void>;
  syncLocalBranch(branch: string): Promise<void>;
}
