import type {
  BranchContext,
  CheckConflictOptions,
  CiCheck,
  ConflictCheckResult,
  MergePrInput,
  PrDetails,
  VcsProvider,
} from '../ports/vcs-provider.ts';

export interface InMemoryVcsOptions {
  currentBranch?: string;
  defaultBranch?: string;
  isClean?: boolean;
  uncommittedFiles?: string[];
  unpushedCommits?: number;
  hasConflict?: boolean;
  existingPr?: PrDetails | null;
  requiredChecks?: string[] | null;
  checksPollSequence?: Array<CiCheck[] | null>;
}

export class InMemoryVcsAdapter implements VcsProvider {
  currentBranch: string;
  defaultBranch: string;
  isClean: boolean;
  uncommittedFiles: string[];
  unpushedCommits: number;
  hasConflict: boolean;
  existingPr: PrDetails | null;
  requiredChecks: string[] | null;
  checksPollSequence: Array<CiCheck[] | null>;
  currentPollIndex = 0;

  mergedPrs: MergePrInput[] = [];
  syncedBranches: string[] = [];

  constructor(options: InMemoryVcsOptions = {}) {
    this.currentBranch = options.currentBranch ?? 'feat/test';
    this.defaultBranch = options.defaultBranch ?? 'main';
    this.isClean = options.isClean ?? true;
    this.uncommittedFiles = options.uncommittedFiles ?? [];
    this.unpushedCommits = options.unpushedCommits ?? 0;
    this.hasConflict = options.hasConflict ?? false;
    this.existingPr = options.existingPr ?? null;
    this.requiredChecks = options.requiredChecks ?? null;
    this.checksPollSequence = options.checksPollSequence ? [...options.checksPollSequence] : [];
  }

  ensureAuth(): void {}

  reset(): void {
    this.currentPollIndex = 0;
    this.mergedPrs = [];
    this.syncedBranches = [];
  }

  getBranchContext(): Promise<BranchContext> {
    return Promise.resolve({
      currentBranch: this.currentBranch,
      defaultBranch: this.defaultBranch,
      isClean: this.isClean,
      uncommittedFiles: this.uncommittedFiles,
      unpushedCommits: this.unpushedCommits,
    });
  }

  checkConflict(
    branch: string,
    targetBranch: string,
    options?: CheckConflictOptions,
  ): Promise<ConflictCheckResult> {
    const existing =
      options && 'existingPr' in options
        ? options.existingPr
        : this.existingPr && this.existingPr.headRefName === branch
          ? this.existingPr
          : null;
    const resolvedTarget = existing?.baseRefName ?? targetBranch;

    return Promise.resolve({
      hasConflict: this.hasConflict,
      targetBranch: resolvedTarget,
      details: this.hasConflict ? `Branch ${branch} conflicts with ${resolvedTarget}` : undefined,
    });
  }

  getPrForBranch(branch: string): Promise<PrDetails | null> {
    if (this.existingPr && this.existingPr.headRefName === branch) {
      return Promise.resolve(this.existingPr);
    }
    return Promise.resolve(null);
  }

  getRequiredCheckNames(_baseBranch: string): Promise<string[] | null> {
    return Promise.resolve(this.requiredChecks);
  }

  getChecks(_branch: string): Promise<CiCheck[] | null> {
    if (this.checksPollSequence.length > 0) {
      const idx = Math.min(this.currentPollIndex, this.checksPollSequence.length - 1);
      const res = this.checksPollSequence[idx] ?? null;
      this.currentPollIndex++;
      return Promise.resolve(res);
    }
    return Promise.resolve(null);
  }

  mergePr(input: MergePrInput): Promise<void> {
    this.mergedPrs.push(input);
    return Promise.resolve();
  }

  syncLocalBranch(branch: string): Promise<void> {
    this.syncedBranches.push(branch);
    return Promise.resolve();
  }
}
