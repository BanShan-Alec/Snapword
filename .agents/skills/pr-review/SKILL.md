---

name: pr-review
description: 项目专用的 PR 生命周期与 OpenCodeReview (OCR) 评审工作流。标准 PR CRUD（创建、查看、编辑、评论、转 Ready、关闭）使用原生 `gh` CLI；合入护栏（`merge`）、单次异步评审状态（`review-status`）与 CI 覆盖裁决（`verify-run`）使用 `pnpm pr-review`；处理 OCR / 远端评审发现时必须先二次核验。
---

# PR Review 工作流指南

仓库侧唯一流程契约见 [docs/contracts/pr-workflow.md](../../../docs/contracts/pr-workflow.md)；工程术语见 [docs/engineering/GLOSSARY.md](../../../docs/engineering/GLOSSARY.md)。常规 PR 操作直接使用原生 `gh` CLI，仓库专属确定性护栏调用 `pnpm pr-review <command>`。

## 一、命令速查

### 标准 PR 操作（原生 `gh` CLI）

| 意图            | 命令                                                                                          | 说明                                                      |
| :-------------- | :-------------------------------------------------------------------------------------------- | :-------------------------------------------------------- |
| 创建 Ticket PR  | `gh pr create --base spec/<slug> --head <branch> --title "<标题>（#<n>）" --body-file <path>` | 推送工单分支后创建；目标为规格分支，标题末尾带 `（#<n>）` |
| 创建 Spec PR    | `gh pr create --base main --head spec/<slug> --draft --title "<标题>" --body-file <path>`     | 从规格分支指向默认分支，作为 Draft 进度看板               |
| 创建 Closing PR | `gh pr create --base spec/<slug> --head closing/<slug> --title "<标题>" --body-file <path>`   | 收口修复分支指向规格分支；正文使用 `Refs #<n>`            |
| 创建单 PR       | `gh pr create --base main --head <branch> --title "<标题>" --body-file <path>`                | 普通分支直提默认分支                                      |
| 查看状态        | `gh pr status` / `gh pr view [<n>]`                                                           | 查看 PR、检查与冲突状态                                   |
| 更新 PR 正文    | `gh pr edit <n> --body-file <path>`                                                           | Spec PR 进度更新或收口重写正文                            |
| 评论 PR         | `gh pr comment <n> --body-file <path>`                                                        | 发布 `code-review` 报告等                                 |
| 手动触发 OCR    | `gh pr comment <n> --body "/review"`                                                          | 仅在确需手动补跑时使用                                    |
| 转 Ready        | `gh pr ready <n>`                                                                             | 仅在 Ready gate 满足时执行                                |
| 误建补救        | `gh pr edit <n> --base <branch>` / `gh pr close <n>`                                          | 修正误填目标分支，或关闭误建 / 作废的 PR                  |

### 仓库专属工具（`pnpm pr-review`）

| 意图         | 命令                                                            | 说明                                                                           |
| :----------- | :-------------------------------------------------------------- | :----------------------------------------------------------------------------- |
| 合并 PR      | `pnpm pr-review merge [--required <name,...>] [--yes]`          | 冲突预演、合并 Spec PR 前提醒 Closing PR OCR、等待检查后 squash 合并并同步分支 |
| 单次评审状态 | `pnpm pr-review review-status --spec-branch <branch> [--json]`  | 分组列出已合入 Ticket PR 与 Closing PR 状态及 OCR 耗时/token/分级发现指标      |
| OCR 覆盖裁决 | `pnpm pr-review verify-run [--run <RunID>] [--artifact <path>]` | CI 内单次运行裁决；非全覆盖时退出码非 0                                        |

## 二、标准流程（对齐新版 `implement-spec`）

### 1. 创建 PR

- **Ticket PR**：实现子代理完成本地验证后，先 `git push -u origin <branch>`，再用 `gh pr create --base spec/<slug> --head <branch> --title "<标题>（#<n>）" --body-file <path>` 创建 PR，正文引用对应工单。
- **Spec PR**：规格分支首个提交（`.agents/specs/<slug>/spec.md` 快照）推送后，立即用 `gh pr create --base main --head spec/<slug> --draft --title "<标题>" --body-file <path>` 创建唯一 Draft Spec PR；正文包含目标、规格快照链接、全部工单清单与关闭关键词。
- **Closing PR**：使用 `closing/<slug>` 分支推送后，用 `gh pr create --base spec/<slug> --head closing/<slug> --title "<标题>" --body-file <path>` 创建，正文使用 `Refs #<n>`。
- **单 PR**：普通分支推送后，用 `gh pr create --base main --head <branch> --title "<标题>" --body-file <path>` 创建。

### 2. 合入 Ticket PR / Closing PR

1. 运行 `pnpm pr-review merge`（Ticket PR / Closing PR 默认只等待 `typecheck / lint / test`，不会阻塞在异步 `AI Code Review` 上；目标为 `main` 时读取分支保护的四项必需门禁；合并后自动感知多 worktree 并 fast-forward 本地目标分支）。
2. 合并后把工单行更新到 Spec PR 正文：`gh pr edit <spec-pr> --body-file <path>`。
3. 收口修复使用 `closing/<slug>` 分支开 Closing PR（目标为规格分支），只等待基础门禁、不等待其自身异步评审；待人工验收完准备**合并 Spec PR 前**再做一次检查（未完/失败直接抛弃，已完成则核实评论发现，见 [pr-workflow.md](../../../docs/contracts/pr-workflow.md) §2）。

### 3. 收口与评审状态

1. 所有工单合入规格分支后，在规格分支运行本地 `code-review`，把报告评论到 Spec PR：`gh pr comment <spec-pr> --body-file <report>`。
2. 需要修复的已验证问题由单个修复子代理处理，使用 `closing/<slug>` 分支通过 Closing PR 进入规格分支。
3. 做一次远端评审状态检查，**不要轮询、不要等待**：

   ```bash
   pnpm pr-review review-status --spec-branch spec/<slug>
   ```

   每个 PR 的状态为：`queued`、`in progress`、`finished with full coverage`、`failed` 或 `partial coverage`（Ticket PR 与 Closing PR 分组展示，Closing PR 不计入 Ready gate）。产物未过期时一并输出模型、耗时、token 与按等级拆分的 OCR 发现数。
4. 在 Spec PR 发布或原地更新一条独立的 `<!-- ocr-spec-rollup -->` 核实汇总评论（有 Closing PR 时在合入后写入，无 Closing PR 时在步骤 3 后直接写入；收口时尚未完成的 Ticket PR 先只注明状态与链接，跑完并二次核验后再原地更新）：
   - 主统计表仅收录 **Ticket PR**（若合并 Spec PR 前已核实 Closing PR，可在末尾附一句简短结论），与本地 `code-review` 报告评论并存；
   - 汇总每张 PR 的模型、耗时、token（未命中 / 缓存读 / 输出）、覆盖文件数、OCR 发现总数（`C / H / M / L`）与最终采纳数（`X / Y`，含 `已修改` / `已缓解` / `未采纳`）；
   - 明细仅列经核实的「已修改」或「核实成立/已缓解（附理由）」项，不贴未核实的原始 OCR 发现（契约见 [pr-workflow.md](../../../docs/contracts/pr-workflow.md) §3）。
5. Spec PR Ready gate：所有已合入 Ticket PR 均为 `finished with full coverage`，或仓库没有异步远端评审，才执行 `gh pr ready <n>`；否则保持 Draft，并在 Spec PR 正文逐条披露未完成 Ticket PR 与状态。
6. **合并 Spec PR 前检查 Closing PR**：
   - 执行一次 `pnpm pr-review review-status --spec-branch spec/<slug>`（执行 `pnpm pr-review merge` 合并 Spec PR 时也会自动打印非阻塞提醒）；
   - 若 Closing PR 的 OCR 为 `queued` / `in progress` / `failed` / `partial coverage`，**直接抛弃**，不阻塞合并、不建遗留 Issue；
   - 若已完成评审，读取其 PR 评论（`gh pr view <n> --comments`）按下方第 4 节二次核实；确认有真实问题时提示修复（新开 `closing/<slug>-2` 或复用 `closing/<slug>` 开新 Closing PR 合入 `spec/<slug>`，修完不再递归等待新 Closing PR 的 OCR），无真实问题即可合并 Spec PR。
7. **合并单 PR 前检查自身异步 OCR**：
   - 单 PR 不经过 `spec/<slug>`，不需要调用 `review-status`；合并前用 `gh pr view <n> --comments` 查看自身异步 OCR 状态；
   - 若已完成评审，按下方第 4 节二次核实发现，确认有真实问题则直接在当前分支提交修复并推送后再合并；
   - 若合并时仍未跑完或失败，**直接抛弃**，不等待、不阻塞合并、不建遗留 Issue。

### 4. 评审发现处理纪律（OCR 结论默认不可信，必须二次核验）

- **默认不可信**：OCR / 远端评审发现（含 `Suggested Change`）只是未验证的调查线索，不是变更指令；**严禁直接照抄 `Suggested Change`**。
- **采纳前沿完整调用链二次核验**：必须回到真实代码确认调用链、上下游约束与运行时语义（不能只盯单行 diff），附上 `file:line` 或可复现命令 / 单测证据后才可采纳或派发修复。
- **驳回须有事实依据**：驳回时同样给出代码事实（`file:line`）或规格 / 契约原文依据。
- 不得把未验证的推断作为指令下发给子代理。
- 评审建议与规格冲突时以规格为准，不要为消警偏离规格。
- Spec PR（`spec/*` → 默认分支）按分支名跳过 OCR，不做逐行评审；不要为它补跑或等待远端评审。

### 5. 合并约束

- 合并 `main` 属于不可逆操作：只有用户明确下达合并指令时才能执行 `pnpm pr-review merge`。
- 目标分支无保护时也不得把 `AI Code Review` 当必需门禁；所需检查解析顺序为：显式 `--required` > 默认分支保护 > 规格分支基础门禁。
