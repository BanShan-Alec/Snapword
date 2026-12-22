# PR 工作流契约（B-14）

本文是 Snapword 仓库侧 PR 交付、评审归属与门禁的唯一真源。术语见 [工程流程词汇表](../engineering/GLOSSARY.md)；`implement-spec` 的 PR 模式规则以技能自身的 `PR-MODE.md` 为准，本文只负责仓库侧命令、分支命名与 CI 适配。

## 1. 交付结构

| 类型                        | 分支             | 目标分支           | 用途                                                                     |
| :-------------------------- | :--------------- | :----------------- | :----------------------------------------------------------------------- |
| **Spec branch（规格分支）** | `spec/<slug>`    | —                  | 承载一份 spec 的全部工单；首个提交是 `.agents/specs/<slug>/spec.md` 快照 |
| **Ticket PR（工单 PR）**    | 工单分支         | 规格分支           | 单张工单逐行评审发生的地方                                               |
| **Spec PR（规格 PR）**      | 规格分支         | 默认分支（`main`） | 唯一交付 PR，同时充当 Draft 进度看板；本身不做逐行评审                   |
| **Closing PR（收口 PR）**   | `closing/<slug>` | 规格分支           | 收口修复进入规格分支的唯一非工单路径                                     |
| **单 PR（single PR）**      | 普通特性分支     | 默认分支（`main`） | 直接 `implement` 模式下的唯一 PR                                         |

- 规格分支必须在创建后立即推送；Spec PR 在其首个提交后立即以 Draft 打开，并随工单合入更新正文清单。
- Ticket PR 标题末尾带 `（#<工单号>）`，正文引用对应工单。
- Closing PR 使用 `closing/<slug>` 分支命名，标题带收口引用，正文使用 `Refs #<n>`；没有需要修复项时不开 Closing PR。
- 规格分支与单 PR 的最终合并决定属于用户。

## 2. 评审归属与 OCR 跳过

仓库已声明异步远端评审为 OpenCodeReview，并在 `.github/workflows/open-code-review.yml` 中按分支名跳过 Spec PR，无需额外平台评审设置。

- **Ticket PR**：打开、更新（`synchronize`）时自动运行 OCR；采用 `low` effort，不因文件数跳过。
- **Spec PR**：**永不做逐行评审**，不等待其异步评审，也不作为评审门禁。OCR 与 CI 的跳过判据只看分支名：`head.ref` 匹配 `spec/*` 且 `base.ref` 等于默认分支。
- **Closing PR**（`closing/*` → `spec/*`）：只等待基础门禁，不等待其自身异步评审；其未完覆盖或合入后产出的发现按下方「异步评审遗留 Issue」落盘，**不再**「留给下一次 `/implement-spec`」。
- **单 PR**（非 `spec/*` → 默认分支）：本地 `code-review` 与 `main` 四个必需门禁是准入门槛；OCR 自动运行但仅作信息性评审，不强制等待或阻断；合入后按下方「异步评审遗留 Issue」落盘。
- **异步评审遗留 Issue**（决策见 [ADR-0016](../adr/0016-async-review-followup-issue.md)）：
  - **不变式**：已合入的 Closing PR 或单 PR 出现未完整覆盖（`partial` / `failed` / 无产物）或 `>= 1` 条 `medium+` 发现时，必须落入耐久 GitHub Issue，不口头延期。
  - **触发时机**：仅在 OCR workflow 结束时检查目标 PR 是否已 `MERGED`（不新增 `pull_request: [closed]` 补检事件；若在合并前已跑出 `partial` / `failed` 后再合并，不自动触发）。
  - **门槛与粒度**：每 PR 至多 1 个 Issue，触发门槛 = 未完整覆盖 **或** 存在 `>= 1` 条 `medium` / `high` / `critical` 发现（与 CI `route_severity_below: "medium"` 对齐）；命中时顺带附 `low` 摘要，全覆盖且纯 `low` 不建单。
  - **幂等与标签**：正文携带隐藏标记 `<!-- ocr-followup:pr-<n> -->`（重跑时原地更新，不重复建单），默认贴 `needs-triage`（不新增标签），由人工或 `/triage` 对照默认分支代码复核后经**单 PR** 修复或留证关单，与下一次 `/implement-spec` 无关。
  - **过渡期（工具落地 #150 完成前）**：CI 自动落盘尚未实现；在此期间，遇到上述命中条件时由收口人或代理按同一模板（`needs-triage` + `<!-- ocr-followup:pr-<n> -->` + 来源 PR / 覆盖裁决与未审文件 / `medium+` 发现与 `low` 摘要）手工建 Issue 兜底。
- 不使用 `spec-integration` / `force-ai-review` 标签；文件数不再改变 PR 角色或跳过 OCR。`SIZE_OK_MAX_FILES`（15）只作拆分提示，见 `packages/pr-review/src/commands/pull.ts`。

## 3. 远端评审状态（单次检查）

收口时不对异步远端评审做轮询、重试或等待。使用一次命令获取所有已合入 Ticket PR 的状态（目标态按 `closing/*` 排除 Closing PR；代码实现见 #150，落地前人工注意核对列表是否混入 `closing/*` PR）：

```bash
pnpm pr-review review-status --spec-branch spec/<slug> [--json]
```

每个 Ticket PR 归入五种状态之一：

- `queued`：尚无匹配的远端评审 Check Run；
- `in progress`：Check Run 仍处于排队或运行中；
- `finished with full coverage`：Check Run 成功且 OCR 覆盖完整；
- `failed`：评审任务失败、取消或超时且无可判定覆盖产物；
- `partial coverage`：OCR 产物存在但覆盖不完整（`budget` / `timeout` / `provider` / `unknown`）。

Spec PR 的 Ready gate：所有已合入 Ticket PR 均为 `finished with full coverage`，或仓库没有声明异步远端评审。否则保持 Draft，并在 Spec PR 正文逐条披露未完成 Ticket PR 与其当前状态。

`verify-run` 保留在 CI 中裁决单次 OCR 运行是否完整覆盖（未完整覆盖时失败），它是 `review-status` 判定 `partial coverage` 的产物来源；它不影响工程流程是否等待。

## 4. CI 分层与门禁

- **Draft PR**：不运行 `typecheck / lint / test / e2e`。
- **非 Draft PR**：`typecheck / lint / test` 全部运行；`e2e` 仅在 `base.ref == 'main'` 时运行（Spec PR 与单 PR）。
- **Ticket PR / Closing PR**（目标为规格分支）：基础门禁 = `typecheck / lint / test`。
- **Spec PR / 单 PR**（目标为 `main`）：必需门禁 = `main` 分支保护的四项 `typecheck / lint / test / e2e`。
- **`main` push**：保持四项全量运行。
- 文件数只影响拆分建议，不再触发自动跳过 OCR。

## 5. 命令契约

| 命令                                                                                                     | 用途                                           |
| :------------------------------------------------------------------------------------------------------- | :--------------------------------------------- |
| `pnpm pr-review create [--base <branch>] [--draft] [--title <text>] [--body-file <path>] [--ticket <n>]` | 创建 Ticket PR / Spec PR / 单 PR               |
| `pnpm pr-review status`                                                                                  | 查看当前分支 PR 与检查状态                     |
| `pnpm pr-review merge [--required <name,...>] [--yes]`                                                   | 等待所需检查后 squash 合并，并同步本地目标分支 |
| `pnpm pr-review review-status --spec-branch <branch> [--json]`                                           | 单次列出已合入 Ticket PR 的异步评审状态        |
| `pnpm pr-review edit --pr <n> --body-file <path>`                                                        | 更新 PR 正文（Spec PR 收口）                   |
| `pnpm pr-review comment --pr <n> (--body <text> \| --body-file <path>)`                                  | 评论 PR（发布 `code-review` 报告）             |
| `pnpm pr-review ready --pr <n>`                                                                          | 将 Spec PR 转为 Ready                          |
| `pnpm pr-review verify-run [--run <RunID>] [--artifact <path>]`                                          | CI 侧裁决单次 OCR 运行是否完整覆盖             |

`merge` 的所需检查解析顺序：显式 `--required` > 目标分支为默认分支时读取保护（不可读则回退四项）> 目标为规格分支时的基础门禁三项。

## 6. 可选本地工具

`pull`、`trigger` 与 `packages/pr-review/reviews/` 下的看板 / 决策账本属于旧本地治理层，保留为可选本地工具，不属于上述主流程，也不构成任何门禁或收口要求。

## 7. 已废除

- `verify-provenance` 与“来源校验”概念：收口修复必须走 Closing PR，提交来源由流程约定与分支保护保证，不再做机器校验。
- `spec-integration`、`force-ai-review` 标签。
- 文件数 >40 自动跳过 OCR。
- 批量等待、退避、硬截止与二元 `Review coverage` 结算。
- 「Closing PR 评审发现留给下一次 `/implement-spec`」约定（由 [ADR-0016](../adr/0016-async-review-followup-issue.md) 的耐久 `needs-triage` Issue 取代）。
