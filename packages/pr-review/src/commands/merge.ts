import fs from 'node:fs';
import { CliVcsAdapter } from '../adapters/cli-vcs.ts';
import { queryClosingPrsReviewStatus } from '../adapters/review-status-query.ts';
import { PrWorkflowEngine } from '../core/workflow-engine.ts';
import { parseArgs } from '../utils/args.ts';
import { fail, toErrorMessage } from '../utils/process.ts';

export const MERGE_USAGE = `
用法: pnpm pr-review merge [--required <name,...>] [--yes]

冲突预演、合并 Spec PR 前非阻塞提醒 Closing PR OCR 状态、等待所需检查通过后 squash 合并当前分支 PR，并同步本地目标分支（支持多 worktree）。

选项:
  --required <name,...>  显式指定需等待的检查名（逗号分隔，忽略重复）
  --yes                  跳过交互确认（合并 main 仅在用户明确授权时使用）
  -h, --help             显示本命令帮助信息
`.trimStart();

export interface ParsedMergeArgs {
  help: boolean;
  yes: boolean;
  requiredChecks?: string[];
}

function createEngine(): PrWorkflowEngine {
  const vcs = new CliVcsAdapter();
  return new PrWorkflowEngine({
    vcs,
    inspectClosingPrs: (specBranch) => queryClosingPrsReviewStatus(specBranch),
    confirmMerge: ({ branch, targetBranch }) => {
      process.stdout.write(`确认将 ${branch} 合并入 ${targetBranch}? (y/N): `);
      let answer = '';
      try {
        const buffer = Buffer.alloc(1024);
        const bytesRead = fs.readSync(0, buffer, 0, 1024, null);
        answer = buffer.toString('utf-8', 0, bytesRead).trim();
      } catch {
        answer = '';
      }
      return /^y(es)?$/i.test(answer);
    },
  });
}

export function parseRequiredChecks(raw: string | undefined): string[] | undefined {
  if (raw === undefined) return undefined;
  const checks = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (checks.length === 0) throw new Error('--required 不能为空');
  return [...new Set(checks)];
}

export function parseMergeArgs(args: readonly string[]): ParsedMergeArgs {
  const parsed = parseArgs(args, {
    booleanFlags: ['--yes'],
    valueFlags: ['--required'],
  });
  if (parsed.help) {
    return { help: true, yes: false };
  }
  const requiredChecks = parseRequiredChecks(parsed.values['--required']);
  return {
    help: false,
    yes: parsed.flags['--yes'],
    ...(requiredChecks ? { requiredChecks } : {}),
  };
}

export async function mergePr(args: readonly string[] = []): Promise<void> {
  try {
    const parsed = parseMergeArgs(args);
    if (parsed.help) {
      console.log(MERGE_USAGE);
      return;
    }
    const engine = createEngine();
    await engine.mergePr({
      yes: parsed.yes,
      ...(parsed.requiredChecks ? { requiredChecks: parsed.requiredChecks } : {}),
    });
  } catch (err: unknown) {
    fail(toErrorMessage(err));
  }
}
