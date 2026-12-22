# @app/pr-review

> PR 生命周期与 OpenCodeReview (OCR) 评审工具链。

仓库侧流程契约见 [docs/contracts/pr-workflow.md](../../docs/contracts/pr-workflow.md)，工程术语见 [docs/engineering/GLOSSARY.md](../../docs/engineering/GLOSSARY.md)，命令使用手册见 [.agents/skills/pr-review/SKILL.md](../../.agents/skills/pr-review/SKILL.md)。

## 命令速查

在项目根目录通过 `pnpm pr-review <command>` 调用：

| 命令                                                                                                     | 说明                                                  |
| :------------------------------------------------------------------------------------------------------- | :---------------------------------------------------- |
| `pnpm pr-review create [--base <branch>] [--draft] [--title <text>] [--body-file <path>] [--ticket <n>]` | 创建 Ticket PR / Spec PR / 单 PR                      |
| `pnpm pr-review status`                                                                                  | 查看当前分支 PR、检查与冲突状态                       |
| `pnpm pr-review merge [--required <name,...>] [--yes]`                                                   | 等待所需检查通过后 squash 合并，并同步本地目标分支    |
| `pnpm pr-review review-status --spec-branch <branch> [--json]`                                           | 单次列出规格分支下所有已合入 Ticket PR 的异步评审状态 |
| `pnpm pr-review edit --pr <n> --body-file <path>`                                                        | 更新 PR 正文                                          |
| `pnpm pr-review comment --pr <n> (--body <text> \| --body-file <path>)`                                  | 评论 PR                                               |
| `pnpm pr-review ready --pr <n>`                                                                          | 将 PR 标记为 Ready                                    |
| `pnpm pr-review verify-run [--run <RunID>] [--artifact <path>]`                                          | CI 侧裁决单次 OCR 运行是否完整覆盖                    |

## PR 结构

- **Spec branch（规格分支）** `spec/<slug>`：承载全部工单，首个提交是 `.agents/specs/<slug>/spec.md` 快照。
- **Ticket PR（工单 PR）**：目标为规格分支，标题带 `（#<n>）`；逐行评审发生在这里，OCR 自动运行。
- **Spec PR（规格 PR）**：从规格分支到默认分支，Draft 进度看板；按 `spec/*` 分支名跳过 OCR，本身不做逐行评审。
- **Closing PR（收口 PR）** `closing/<slug>`：收口修复进入规格分支的唯一非工单路径；只等基础门禁，不等其异步评审；未完覆盖或合入后 `medium+` 发现落入 `needs-triage` 耐久 Issue（见 [pr-workflow.md](../../docs/contracts/pr-workflow.md) §2）。
- **单 PR（single PR）**：直接 `implement` 模式的唯一 PR，面向默认分支；本地 `code-review` + 四项必需门禁是准入门槛，OCR 仅作信息性评审。

## 评审状态

收口时使用一次 `review-status` 查询，不轮询、不等待。每个 Ticket PR 归入五种状态：`queued`、`in progress`、`finished with full coverage`、`failed`、`partial coverage`。Spec PR 仅在所有已合入 Ticket PR 均 `finished with full coverage`（或仓库无异步远端评审）时才可转 Ready（目标态按 `closing/*` 排除 Closing PR，跟踪见 Issue #150）。

## CI 与门禁

- Draft PR 不运行 `typecheck / lint / test / e2e`。
- Ticket PR / Closing PR（目标为规格分支）默认只等基础门禁 `typecheck / lint / test`。
- Spec PR / 单 PR（目标为 `main`）等待 `main` 分支保护的四项必需门禁。
- `main` push 保持四项全量运行。
- 文件数不再触发自动跳过 OCR；`SIZE_OK_MAX_FILES`（15）只作拆分提示。

## 可选本地工具

`pnpm pr-review pull`、`pnpm pr-review trigger` 以及 `reviews/` 下的看板 / 决策账本 / 折叠与采纳率统计属于旧本地治理层，保留为可选工具，不属于主流程，也不构成门禁或收口要求。
