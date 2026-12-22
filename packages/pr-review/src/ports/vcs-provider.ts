export interface BranchContext {
  currentBranch: string;
  defaultBranch: string;
  isClean: boolean;
  uncommittedFiles: string[];
}

export interface PrDetails {
  number: number;
  title: string;
  url: string;
  baseRefName: string;
  headRefName: string;
  mergeable?: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN';
}

export const CI_CHECK_FAILURE_STATES = ['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT'] as const;

export const CI_CHECK_PENDING_STATES = ['PENDING', 'IN_PROGRESS', 'QUEUED', 'WAITING'] as const;

export type CiCheckFailureState = (typeof CI_CHECK_FAILURE_STATES)[number];
export type CiCheckPendingState = (typeof CI_CHECK_PENDING_STATES)[number];

export interface CiCheck {
  name: string;
  state: 'SUCCESS' | CiCheckFailureState | CiCheckPendingState;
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

/**
 * VCS Provider 端口：仅保留安全合入护栏所需的最小 Git 与 GitHub 契约。
 */
export interface VcsProvider {
  ensureAuth(): Promise<void> | void;
  getBranchContext(): Promise<BranchContext>;
  checkConflict(branch: string, targetBranch: string): Promise<ConflictCheckResult>;
  getPrForBranch(branch: string): Promise<PrDetails | null>;
  getRequiredCheckNames(baseBranch: string): Promise<string[] | null>;
  getChecks(branch: string): Promise<CiCheck[] | null>;
  mergePr(input: MergePrInput): Promise<void>;
  syncLocalBranch(branch: string): Promise<void>;
}
