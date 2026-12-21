import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  commentPr,
  createPr,
  editPr,
  mergePr,
  readyPr,
  statusPr,
  triggerReview,
} from './commands/pr.ts';
import { parsePrNumberArg, runPull } from './commands/pull.ts';
import { runReviewStatus } from './commands/review-status.ts';
import { runVerifyRun } from './commands/verify-run.ts';
import { fail, toErrorMessage } from './utils/process.ts';

const REVIEWS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../reviews');

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const command = args[0];

  switch (command) {
    case 'pull':
      runPull(parsePrNumberArg(args.slice(1)));
      break;
    case 'trigger':
    case 'review':
      await triggerReview();
      break;
    case 'create':
    case 'pr':
      await createPr(args.slice(1));
      break;
    case 'merge':
      await mergePr(args.slice(1));
      break;
    case 'status':
      await statusPr();
      break;
    case 'edit':
      await editPr(args.slice(1));
      break;
    case 'comment':
      await commentPr(args.slice(1));
      break;
    case 'ready':
      await readyPr(args.slice(1));
      break;
    case 'review-status':
      runReviewStatus(args.slice(1));
      break;
    case 'verify-run':
      runVerifyRun(args.slice(1), REVIEWS_DIR);
      break;
    default:
      console.log(`
🛡️ @app/pr-review - PR 生命周期与评审工具

主流程:
  pnpm pr-review create [--base <branch>] [--draft] [--title <text>] [--body-file <path>] [--ticket <n>]
                           创建 PR（Ticket PR 用 --base <spec-branch> --ticket <n>；Spec PR 用 --base main --draft）
  pnpm pr-review status    查看当前仓库/分支的 PR 与 checks 状态
  pnpm pr-review merge [--required <name,...>] [--yes]
                           等待所需检查通过后 squash 合并，并同步本地目标分支
  pnpm pr-review review-status --spec-branch <branch> [--json]
                           一次性查看规格分支下所有已合入 Ticket PR 的异步评审状态（不等待）
  pnpm pr-review edit --pr <n> --body-file <path>
  pnpm pr-review comment --pr <n> (--body <text> | --body-file <path>)
  pnpm pr-review ready --pr <n>
  pnpm pr-review verify-run [--run <RunID>] [--artifact <path>]
                           裁决一次远端评审运行是否完整覆盖（未覆盖则退出码非 0）

可选本地工具（不属于主流程）:
  pnpm pr-review pull [--pr <PR号>]  拉取最新 AI Review 产物生成多轮看板（保留最近 10 轮）
  pnpm pr-review trigger   为当前 PR 评论 /review，手动触发 OpenCodeReview
`);
      if (command) {
        fail(`未知子命令: "${command}"`);
      }
      process.exit(0);
  }
}

main().catch((err: unknown) => {
  fail(toErrorMessage(err));
});
