# @app/pr-review

> OpenCodeReview (OCR) 覆盖裁决与安全合入护栏工具（零运行时依赖）。

常规 PR CRUD（创建 / 查看 / 编辑 / 评论 / 转 Ready / 关闭）直接使用原生 `gh` CLI；仓库侧流程契约见 [docs/contracts/pr-workflow.md](../../docs/contracts/pr-workflow.md)，命令配方见 [.agents/skills/pr-review/SKILL.md](../../.agents/skills/pr-review/SKILL.md)。

**环境前置**：本地使用 `merge` 与 `review-status` 需预装系统级 `gh`（GitHub CLI）并完成 `gh auth login`（`verify-run --artifact` 在 CI 中零依赖运行，不依赖 `gh`）。

## 命令速查

在项目根目录通过 `pnpm pr-review <command>` 调用（均支持 `--help` / `-h`）：

| 命令                                                            | 说明                                                                        |
| :-------------------------------------------------------------- | :-------------------------------------------------------------------------- |
| `pnpm pr-review merge [--required <name,...>] [--yes]`          | 冲突预演、等待所需检查通过后 squash 合并，并同步本地目标分支（多 worktree） |
| `pnpm pr-review review-status --spec-branch <branch> [--json]`  | 单次列出规格分支下所有已合入 Ticket PR 的异步评审状态                       |
| `pnpm pr-review verify-run [--run <RunID>] [--artifact <path>]` | CI 侧裁决单次 OCR 运行是否完整覆盖                                          |

## 架构要点

- `merge` 默认对规格分支只等待基础门禁 `typecheck / lint / test`（不等待异步 `AI Code Review`）；对默认分支读取分支保护四项必需门禁。
- `review-status` 将每个已合入 Ticket PR 归入五态：`queued`、`in progress`、`finished with full coverage`、`failed`、`partial coverage`（目标态按 `closing/*` 排除 Closing PR，跟踪见 Issue #150）。
- Closing PR（`closing/<slug>`）与单 PR 合入后的未完覆盖或 `medium+` 发现须落入 `needs-triage` 耐久 Issue（见 [pr-workflow.md](../../docs/contracts/pr-workflow.md) §2 与 [ADR-0016](../../docs/adr/0016-async-review-followup-issue.md)）。
- `verify-run` 在 GitHub Actions 中以 `npx --yes tsx packages/pr-review/src/cli.ts verify-run --artifact ... --run ...` 零依赖直接运行（含安全 `skipped` 折叠）。
- 文件数不再触发自动跳过 OCR；`SIZE_OK_MAX_FILES`（15）只作拆分提示，真源见 [docs/contracts/pr-workflow.md](../../docs/contracts/pr-workflow.md)。
