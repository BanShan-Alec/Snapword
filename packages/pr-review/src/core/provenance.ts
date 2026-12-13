/**
 * 来源校验：集成 PR 里的每个提交都必须能追溯到一个**已合并的 PR**。
 *
 * 存在的理由（spec #103）：集成 PR 不再跑 OCR，它就变成了唯一的守门人——
 * 如果有人把未经工单 PR 的改动直接推到集成分支，那些改动会完全绕过评审。
 * 路径白名单不可靠（装配合法地会碰 index.ts / i18n / 迁移），而「提交有没有
 * 走过 PR」是精确、便宜、不可绕的判据。
 */

export interface ProvenanceCommit {
  sha: string;
  subject: string;
  isMerge: boolean;
  pulls: Array<{ number: number; merged: boolean }>;
}

export type ProvenanceVerdict = 'through_pr' | 'merge' | 'unreviewed';

export interface ProvenanceEntry {
  sha: string;
  subject: string;
  verdict: ProvenanceVerdict;
  reasons: string[];
}

export interface ProvenanceReport {
  entries: ProvenanceEntry[];
  suspicious: ProvenanceEntry[];
}

export function evaluateProvenance(commits: ProvenanceCommit[]): ProvenanceReport {
  const entries = commits.map((commit): ProvenanceEntry => {
    if (commit.isMerge) {
      // 合并提交本身没有 PR，来源由它的父提交承载
      return { sha: commit.sha, subject: commit.subject, verdict: 'merge', reasons: [] };
    }
    if (commit.pulls.some((pull) => pull.merged)) {
      return { sha: commit.sha, subject: commit.subject, verdict: 'through_pr', reasons: [] };
    }
    if (commit.pulls.length === 0) {
      return {
        sha: commit.sha,
        subject: commit.subject,
        verdict: 'unreviewed',
        reasons: ['no_pull_request'],
      };
    }
    return {
      sha: commit.sha,
      subject: commit.subject,
      verdict: 'unreviewed',
      reasons: ['pull_request_not_merged'],
    };
  });

  return { entries, suspicious: entries.filter((entry) => entry.verdict === 'unreviewed') };
}
