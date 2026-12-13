import type { ProvenanceCommit } from '../core/provenance.ts';
import { evaluateProvenance } from '../core/provenance.ts';
import { resolveOwnerRepo } from '../utils/git.ts';
import { fail, probe, safeParseJson } from '../utils/process.ts';

function parseBaseArg(args: readonly string[]): string {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--base') return args[i + 1] ?? 'origin/main';
    if (args[i].startsWith('--base=')) return args[i].slice('--base='.length) || 'origin/main';
  }
  return 'origin/main';
}

/** 读 `<base>..HEAD` 的提交（sha / 父数 / 标题），不解析 git 输出之外的任何东西 */
export function readCommits(base: string): ProvenanceCommit[] | null {
  const raw = probe('git', ['log', '--format=%H%x09%P%x09%s', `${base}..HEAD`]);
  if (raw === null) return null;

  return raw
    .split('\n')
    .filter((line) => line.trim().length > 0)
    .map((line) => {
      const [sha, parents, subject] = line.split('\t');
      return {
        sha,
        subject: subject ?? '',
        isMerge: (parents ?? '').trim().split(/\s+/).filter(Boolean).length > 1,
        pulls: [] as ProvenanceCommit['pulls'],
      };
    });
}

function pullsForCommit(ownerRepo: string, sha: string): ProvenanceCommit['pulls'] {
  const raw = probe('gh', ['api', `repos/${ownerRepo}/commits/${sha}/pulls`]);
  const parsed = raw
    ? safeParseJson<Array<{ number: number; merged_at: string | null }>>(raw)
    : null;
  if (!parsed) return [];
  return parsed.map((pull) => ({ number: pull.number, merged: pull.merged_at !== null }));
}

/**
 * 集成 PR 的来源校验：每个非合并提交都必须追溯到一个已合并的 PR。
 * 默认只报警告（退出码 0）；`--strict` 才让它阻断，等积累几次数据再决定是否升级。
 */
export function runVerifyProvenance(args: readonly string[]): void {
  const base = parseBaseArg(args);
  const strict = args.includes('--strict');
  const ownerRepo = resolveOwnerRepo();

  const commits = readCommits(base);
  if (commits === null) fail(`无法读取 \`git log ${base}..HEAD\`，请确认 base 引用存在`);

  let withPulls = 0;
  for (const commit of commits) {
    if (commit.isMerge) continue;
    commit.pulls = pullsForCommit(ownerRepo, commit.sha);
    withPulls += 1;
  }

  const { entries, suspicious } = evaluateProvenance(commits);

  console.log(
    `🔍 来源校验: ${entries.length} 个提交（查询了 ${withPulls} 个非合并提交），可疑 ${suspicious.length} 个`,
  );
  for (const entry of suspicious) {
    console.warn(`⚠️ ${entry.sha.slice(0, 7)} ${entry.subject} —— ${entry.reasons.join(', ')}`);
  }

  if (suspicious.length > 0) {
    console.warn('⚠️ 这些提交没有经过任何已合并的 PR：集成 PR 不跑 AI 评审，因此它们等于零评审。');
    if (strict) process.exitCode = 1;
  }
}
