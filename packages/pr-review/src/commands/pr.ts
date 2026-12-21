import fs from 'node:fs';
import { CliVcsAdapter } from '../adapters/cli-vcs.ts';
import { type CreatePrOptions, PrWorkflowEngine } from '../core/workflow-engine.ts';
import { fail, toErrorMessage } from '../utils/process.ts';

function createEngine(): PrWorkflowEngine {
  const vcs = new CliVcsAdapter();
  return new PrWorkflowEngine({
    vcs,
    confirmMerge: ({ branch, targetBranch }) => {
      if (process.argv.includes('--yes')) {
        return true;
      }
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

async function handleCommand(
  action: (engine: PrWorkflowEngine) => Promise<unknown>,
): Promise<void> {
  try {
    const engine = createEngine();
    await action(engine);
  } catch (err: unknown) {
    fail(toErrorMessage(err));
  }
}

function readFlagValue(args: readonly string[], flag: string): string | undefined {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === flag) {
      const value = args[i + 1];
      if (value === undefined) throw new Error(`${flag} 需要提供值`);
      return value;
    }
    if (arg.startsWith(`${flag}=`)) return arg.slice(flag.length + 1);
  }
  return undefined;
}

export function parseCreateOptions(args: readonly string[]): CreatePrOptions {
  const options: CreatePrOptions = {};
  const base = readFlagValue(args, '--base');
  if (base !== undefined) {
    if (!base) throw new Error('--base 不能为空');
    options.base = base;
  }
  if (args.includes('--draft')) options.draft = true;
  const title = readFlagValue(args, '--title');
  if (title !== undefined) options.title = title;
  const ticket = readFlagValue(args, '--ticket');
  if (ticket !== undefined) {
    if (!/^[1-9][0-9]*$/.test(ticket)) {
      throw new Error('无效的 --ticket 参数: 请提供正整数工单编号');
    }
    options.ticket = Number.parseInt(ticket, 10);
  }
  const bodyFile = readFlagValue(args, '--body-file');
  if (bodyFile !== undefined) {
    if (!bodyFile) throw new Error('--body-file 不能为空');
    options.body = fs.readFileSync(bodyFile, 'utf-8');
  }
  return options;
}

export function parseRequiredChecks(args: readonly string[]): string[] | undefined {
  const raw = readFlagValue(args, '--required');
  if (raw === undefined) return undefined;
  const checks = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (checks.length === 0) throw new Error('--required 不能为空');
  return [...new Set(checks)];
}

function readBodyFromArgs(args: readonly string[]): string {
  const bodyFile = readFlagValue(args, '--body-file');
  if (bodyFile !== undefined) {
    if (!bodyFile) throw new Error('--body-file 不能为空');
    return fs.readFileSync(bodyFile, 'utf-8');
  }
  const body = readFlagValue(args, '--body');
  if (body !== undefined) return body;
  throw new Error('需要 --body 或 --body-file 提供正文');
}

function parsePrTarget(args: readonly string[]): string {
  const pr = readFlagValue(args, '--pr');
  if (!pr) throw new Error('缺少 --pr 参数，例如 --pr 123');
  if (!/^[1-9][0-9]*$/.test(pr)) throw new Error('无效的 --pr 参数: 请提供正整数 PR 编号');
  return pr;
}

export async function createPr(args: readonly string[] = process.argv.slice(2)): Promise<void> {
  await handleCommand((engine) => engine.createPr(parseCreateOptions(args)));
}

export async function mergePr(args: readonly string[] = process.argv.slice(2)): Promise<void> {
  const requiredChecks = parseRequiredChecks(args);
  await handleCommand((engine) =>
    engine.mergePr({
      yes: args.includes('--yes'),
      ...(requiredChecks ? { requiredChecks } : {}),
    }),
  );
}

export async function statusPr(): Promise<void> {
  await handleCommand((engine) => engine.statusPr());
}

async function runPrBodyCommand(
  args: readonly string[],
  action: (engine: PrWorkflowEngine, target: string, body: string) => Promise<void>,
): Promise<void> {
  try {
    const target = parsePrTarget(args);
    const body = readBodyFromArgs(args);
    await handleCommand((engine) => action(engine, target, body));
  } catch (err: unknown) {
    fail(toErrorMessage(err));
  }
}

export async function editPr(args: readonly string[] = process.argv.slice(2)): Promise<void> {
  await runPrBodyCommand(args, (engine, target, body) => engine.editPrBody(target, body));
}

export async function commentPr(args: readonly string[] = process.argv.slice(2)): Promise<void> {
  await runPrBodyCommand(args, (engine, target, body) => engine.commentPr(target, body));
}

export async function readyPr(args: readonly string[] = process.argv.slice(2)): Promise<void> {
  try {
    const target = parsePrTarget(args);
    await handleCommand((engine) => engine.readyPr(target));
  } catch (err: unknown) {
    fail(toErrorMessage(err));
  }
}

export async function triggerReview(): Promise<void> {
  await handleCommand(async (engine) => {
    const pr = await engine.triggerReview();
    if (pr.url) {
      console.log(`  PR 链接: ${pr.url}`);
    }
    console.log('  提示: OpenCodeReview 已在后台启动，可稍后查看 PR checks。');
  });
}
