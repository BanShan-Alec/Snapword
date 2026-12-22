import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mergePr } from './commands/merge.ts';
import { runReviewStatus } from './commands/review-status.ts';
import { runVerifyRun } from './commands/verify-run.ts';
import { fail, toErrorMessage } from './utils/process.ts';

const REVIEWS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../reviews');

const TOP_LEVEL_USAGE = `
🛡️ @app/pr-review - OCR 覆盖裁决与安全合入护栏工具

用法:
  pnpm pr-review <command> [options]

命令:
  merge [--required <name,...>] [--yes]
      冲突预演、合并 Spec PR 前非阻塞提醒 Closing PR OCR 状态、等待检查后 squash 合并并同步分支
  review-status --spec-branch <branch> [--json]
      单次分组查看规格分支下已合入 Ticket PR 与 Closing PR 的异步评审状态（不等待）
  verify-run [--run <RunID>] [--artifact <path>]
      裁决单次远端评审运行是否完整覆盖（未覆盖则退出码非 0）

选项:
  -h, --help    显示帮助信息

常规 PR 操作（create / status / edit / comment / ready / close）请直接使用原生 gh CLI。
`.trimStart();

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const command = args[0];

  if (!command || command === '--help' || command === '-h') {
    console.log(TOP_LEVEL_USAGE);
    process.exit(0);
  }

  switch (command) {
    case 'merge':
      await mergePr(args.slice(1));
      break;
    case 'review-status':
      runReviewStatus(args.slice(1));
      break;
    case 'verify-run':
      runVerifyRun(args.slice(1), REVIEWS_DIR);
      break;
    default:
      console.log(TOP_LEVEL_USAGE);
      fail(`未知子命令: "${command}"`);
  }
}

main().catch((err: unknown) => {
  fail(toErrorMessage(err));
});
