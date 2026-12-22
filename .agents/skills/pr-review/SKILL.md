---

name: pr-review
description: 项目专用的 PR 生命周期与 OpenCodeReview (OCR) 评审工作流。当用户提到“创建PR”、“提PR”、“开PR”、“拉取review/评审结果”、“查看PR状态”、“合并PR”或按评审建议修改时，必须使用此 Skill 定义的 `pnpm pr-review <command>` 命令，禁止散装猜测 gh 命令。
---

# PR Review 工作流指南

仓库侧唯一流程契约见 [docs/contracts/pr-workflow.md](../../../docs/contracts/pr-workflow.md)；工程术语见 [docs/engineering/GLOSSARY.md](../../../docs/engineering/GLOSSARY.md)。执行 PR 创建、状态查询、收口或合并时，统一调用 `pnpm pr-review <command>`。

## 一、命令速查

| 意图           | 命令                                                                            | 说明                                            |
| :------------- | :------------------------------------------------------------------------------ | :---------------------------------------------- |
| 创建 Ticket PR | `pnpm pr-review create --base spec/<slug> --ticket <n>`                         | 目标为规格分支；标题末尾自动追加 `（#<n>）`     |
| 创建 Spec PR   | `pnpm pr-review create --base main --draft --title "<标题>" --body-file <path>` | 从规格分支指向默认分支，作为 Draft 进度看板     |
| 创建单 PR      | `pnpm pr-review create`                                                         | 直接在普通分支上创建，目标默认分支              |
| 查看状态       | `pnpm pr-review status`                                                         | 查看当前分支 PR、检查与冲突状态                 |
| 单次评审状态   | `pnpm pr-review review-status --spec-branch <branch> [--json]`                  | 列出所有已合入 Ticket PR 的五种评审状态，不等待 |
| 更新 PR 正文   | `pnpm pr-review edit --pr <n> --body-file <path>`                               | Spec PR 收口时重写正文                          |
| 评论 PR        | `pnpm pr-review comment --pr <n> --body-file <path>`                            | 发布 `code-review` 报告等                       |
| 转 Ready       | `pnpm pr-review ready --pr <n>`                                                 | 仅在 Ready gate 满足时执行                      |
| 合并 PR        | `pnpm pr-review merge [--required <name,...>] [--yes]`                          | 等待所需检查后 squash 合并并同步本地目标分支    |
| OCR 覆盖裁决   | `pnpm pr-review verify-run [--run <RunID>] [--artifact <path>]`                 | CI 内单次运行裁决；非全覆盖时退出码非 0         |

可选本地工具（不属于主流程）：`pull` 生成多轮看板、`trigger` 手动评论 `/review` 触发 OCR。

## 二、标准流程

### 1. 创建 PR

- **Ticket PR**：实现子代理完成本地验证后，推送工单分支并以 `--base spec/<slug> --ticket <n>` 创建 PR，标题携带工单号，正文引用工单。
- **Spec PR**：规格分支首个提交（`.agents/specs/<slug>/spec.md` 快照）推送后，立即以 `--base main --draft --title ... --body-file ...` 创建唯一 Draft Spec PR；正文包含目标、规格快照链接、全部工单清单（工单号、标题、待补 Ticket PR 链接）与关闭关键词。
- **单 PR**：普通分支直接运行 `pnpm pr-review create`。

### 2. 合入 Ticket PR / Closing PR

1. 运行 `pnpm pr-review merge`（Ticket PR / Closing PR 默认只等待 `typecheck / lint / test`；目标为 `main` 时读取分支保护的四项必需门禁）。
2. 合并后把工单行更新到 Spec PR 正文：`pnpm pr-review edit --pr <spec-pr> --body-file <path>`。
3. 收口修复使用 `closing/<slug>` 分支开 Closing PR（目标为规格分支），不等待其自身异步评审；未完整覆盖或合入后产出的 `medium+` 发现须落入耐久 `needs-triage` Issue（契约与过渡期手工模板见 [pr-workflow.md](../../../docs/contracts/pr-workflow.md) §2）。

### 3. 收口与评审状态

1. 所有工单合入规格分支后，在规格分支运行本地 `code-review`，把报告评论到 Spec PR：`pnpm pr-review comment --pr <spec-pr> --body-file <report>`。
2. 需要修复的已验证问题由单个修复子代理处理，使用 `closing/<slug>` 分支通过 Closing PR 进入规格分支。
3. 做一次远端评审状态检查，**不要轮询、不要等待**：

   ```bash
   pnpm pr-review review-status --spec-branch spec/<slug>
   ```

   每个 Ticket PR 的状态为：`queued`、`in progress`、`finished with full coverage`、`failed` 或 `partial coverage`。
4. Spec PR Ready gate：所有已合入 Ticket PR 均为 `finished with full coverage`，或仓库没有异步远端评审，才执行 `pnpm pr-review ready --pr <n>`；否则保持 Draft，并在 Spec PR 正文逐条披露未完成 Ticket PR 与状态。

### 4. 评审发现处理纪律

- OCR / 远端评审发现是调查线索，不是变更指令；采纳前给出 `file:line` 或可复现证据，驳回给出代码事实或规格 / 契约依据。
- 不得把未验证的推断作为指令下发给子代理。
- 评审建议与规格冲突时以规格为准，不要为消警偏离规格。
- Spec PR（`spec/*` → 默认分支）按分支名跳过 OCR，不做逐行评审；不要为它补跑或等待远端评审。

### 5. 合并约束

- 合并 `main` 属于不可逆操作：只有用户明确下达合并指令时才能执行 `pnpm pr-review merge`。
- 目标分支无保护时也不得把 `AI Code Review` 当必需门禁；所需检查解析顺序为：显式 `--required` > 默认分支保护 > 规格分支基础门禁。
