# PR 工作流契约（B-14）

本文是 Snapword 仓库侧 PR 交付、评审归属与门禁的唯一真源。PR 流程术语与禁用叫法见本文 §1，产品领域术语见根目录 [GLOSSARY.md](../../GLOSSARY.md)；`implement-spec` 的 PR 模式规则以技能自身的 `PR-MODE.md` 为准，本文只负责仓库侧命令、分支命名与 CI 适配。

## 1. 交付结构

| 类型                        | 分支             | 目标分支           | 用途                                                           |
| :-------------------------- | :--------------- | :----------------- | :------------------------------------------------------------- |
| **Spec branch（规格分支）** | `spec/<slug>`    | —                  | 承载一份 spec 的全部工单（Spec 正文存于 Issue 跟踪器，不入库） |
| **Ticket PR（工单 PR）**    | 工单分支         | 规格分支           | 单张工单逐行评审发生的地方                                     |
| **Spec PR（规格 PR）**      | 规格分支         | 默认分支（`main`） | 唯一交付 PR，同时充当 Draft 进度看板；本身不做逐行评审         |
| **Closing PR（收口 PR）**   | `closing/<slug>` | 规格分支           | 收口修复进入规格分支的唯一非工单路径                           |
| **单 PR（single PR）**      | 普通特性分支     | 默认分支（`main`） | 直接 `implement` 模式下的唯一 PR                               |

- 规格分支必须在创建后立即推送；**不向仓库提交 `spec.md` 快照**（Spec 存于 Issue 跟踪器，超长担心截断时可临时落盘到未追踪目录供子代理读取）。**首个 Ticket PR 合入 `spec/<slug>` 后**立即以 Draft 打开 Spec PR，并随工单合入更新正文清单。
- Ticket PR 标题末尾带 `（#<工单号>）`，正文引用对应工单。
- Closing PR 使用 `closing/<slug>` 分支命名，标题带收口引用，正文使用 `Refs #<n>`；没有需要修复项时不开 Closing PR。
- 规格分支与单 PR 的最终合并决定属于用户。

### PR 流程术语与禁用叫法（`_Avoid_`）

| 概念名                 | 禁用叫法（`_Avoid_`）            |
| :--------------------- | :------------------------------- |
| Spec branch            | 集成分支、integration branch     |
| Ticket PR              | 普通 PR、子 PR                   |
| Spec PR                | 集成 PR、spec-integration PR     |
| Closing PR             | fallback PR、收口豁免提交        |
| 单 PR                  | Direct PR                        |
| 进度看板               | 本地看板、pull 看板              |
| 本地评审               | Code Review（裸用）              |
| 异步远端评审           | AI 评审（不分本地与远端）        |
| 评审状态               | 覆盖率、verdict、Review coverage |
| 基础门禁               | baseline checks（裸用）          |
| 必需门禁               | required checks（裸用）          |
| 就绪工单集（frontier） | ready list、待办队列             |

已废除的流程概念与黑名单统一见本文 §6，不在此重复维护。

## 2. 评审归属与 OCR 跳过

仓库已声明异步远端评审为 OpenCodeReview，并在 `.github/workflows/open-code-review.yml` 中按分支名跳过 Spec PR，无需额外平台评审设置。

- **Ticket PR**：非 Draft 时打开、更新（`synchronize`）自动运行 OCR；Draft PR 跳过自动评审，转 Ready（`ready_for_review`）时补跑；采用 `low` effort，不因文件数跳过。
- **Spec PR**：**永不做逐行评审**，不等待其异步评审，也不作为评审门禁。OCR 与 CI 的跳过判据只看分支名：`head.ref` 匹配 `spec/*` 且 `base.ref` 等于默认分支。
- **Closing PR**（`closing/*` → `spec/*`）：只等待基础门禁，不等待其自身异步评审。利用 Closing PR 合入与最终合并 Spec PR 之间的人工验收窗口，在**合并 Spec PR 前**做一次检查（决策见 [ADR-0017](../adr/0017-drop-async-review-followup-issue.md)）：
  - 若此时 Closing PR 的 OCR 已跑完，经代码二次核实其 PR 评论发现；确认有真实问题则提示修复（沿用新的 Closing PR，如新开 `closing/<slug>-2` 或复用 `closing/<slug>` 合入 `spec/<slug>`，修完后再合并 Spec PR，不递归等待新 Closing PR 的 OCR）；
  - 若此时 OCR 仍未跑完或已失败（`queued` / `in progress` / `failed` / `partial coverage`），直接抛弃，不等待、不阻塞合并 Spec PR，也不创建遗留 Issue。
- **单 PR**（非 `spec/*` → 默认分支）：本地 `code-review` 与 `main` 四个必需门禁是准入门槛；OCR 自动运行但仅作信息性评审，不强制等待或阻断。与 Closing PR 采用同一口径：合并前若 OCR 已跑完就核实其发现（有真问题先修），未跑完或失败直接抛弃，不创建遗留 Issue。
- 不使用 `spec-integration` / `force-ai-review` 标签；文件数不再改变 PR 角色或跳过 OCR。单张 PR 建议拆分阈值 `SIZE_OK_MAX_FILES` = `15`（仅作拆分提示，不作硬门禁）。

## 3. 远端评审状态（单次检查）

收口与合并 Spec PR 前不对异步远端评审做轮询、重试或等待。使用一次命令按分支名分组获取已合入 **Ticket PR**（决定 Ready gate）与 **Closing PR**（`closing/*`，不计入 Ready gate，供合并 Spec PR 前核对）的状态：

```bash
pnpm pr-review review-status --spec-branch spec/<slug> [--json]
```

每个已合入 PR（Ticket PR 与 Closing PR 分组展示）均归入五种状态之一：

- `queued`：尚无匹配的远端评审 Check Run；
- `in progress`：Check Run 仍处于排队或运行中；
- `finished with full coverage`：Check Run 成功且 OCR 覆盖完整；
- `failed`：评审任务失败、取消或超时且无可判定覆盖产物；
- `partial coverage`：OCR 产物存在但覆盖不完整（`budget` / `timeout` / `provider` / `unknown`）。

Spec PR 的 Ready gate：所有已合入 Ticket PR 均为 `finished with full coverage`，或仓库没有声明异步远端评审（Closing PR 不计入 Ready gate）。否则保持 Draft，并在 Spec PR 正文逐条披露未完成 Ticket PR 与其当前状态。

`review-status` 在 OCR 产物（保留 1 天）未过期时，会复用单次拉取的 `extractRunMetrics` 结果一并输出每张已合入 PR（含 Ticket PR 与 Closing PR）的 `metrics`（`model`、`elapsedMs`、`tokens`、`coverage`、`findingsTotal`、`findingsBySeverity`）以及 Ticket PR 累计汇总 `ticketTotals`（字段为 `elapsedMs`、`tokens`、`findingsTotal`、`findingsBySeverity`；文本模式的「累计」行与 `--json` 的 `ticketTotals` 口径一致。产物缺失或已过期时降级为 `—` / 省略 `metrics`，不报错；全部 Ticket PR 均无有效 `metrics` 时省略 `ticketTotals` 且不输出累计行，仅有部分有效耗时则 `elapsedMs` 累加有效值、全无效时 `elapsedMs` 为 `null` 且文本显示 `—`）。产物索引按页拉取并过滤已过期（`.expired`）产物，命中全部目标 PR、当前页无未过期产物、到达最后一页或页数上限（10 页）时早停。

### Spec PR 上的 `<!-- ocr-spec-rollup -->` 核实汇总评论

因原始 OCR 发现未经人工/代码核实不可直接信任，**不由 CI 自动向 Spec PR 转发原始 `<!-- ocr-summary -->`**。由收口人/代理在以下时机向 Spec PR 独立维护一条带隐藏标记 `<!-- ocr-spec-rollup -->` 的评论（原地更新，与本地 `code-review` 报告并存）：

- **触发时机**：
  - **主触发（有 Closing PR）**：核实并合入 Closing PR 后、执行当次 `review-status` 之后写入；
  - **主触发（无 Closing PR）**：没有已核实问题可修时，在完成单次 `review-status` 与已有 OCR 发现核实后直接写入；
  - **补更新（收口后才跑完）**：若收口时某张 Ticket PR 仍为 `queued` / `in progress`，先仅注明状态与链接（不贴未核实发现），待其完成并经二次核验后，按 `<!-- ocr-spec-rollup -->` 原地更新同一条评论。
- **范围**：主统计表仅包含 **Ticket PR**（保持与 Ready gate 及信噪比口径一致）；若合并 Spec PR 前已核实 Closing PR，可在评论末尾附一句简短结论。
- **发现与采纳统计**：逐 PR 与汇总行同时列出 **OCR 发现总数（按等级 `C / H / M / L` 拆分）** 与 **最终采纳数（`X / Y`，含 `已修改` / `已缓解` / `未采纳`）**，便于评估 OCR 信噪比。
- **准入**：明细仅展示经代码与规格核实为「已修改」或「核实成立/已缓解（附一句理由）」的发现，过滤误报噪音；若某张 Ticket PR 在收口时尚未完成评审，仅注明状态与链接，不贴未核实发现。
- **成本指标**：从当次 `review-status` 输出记录各 Ticket PR 的模型、耗时、token（未命中 / 缓存读 / 输出）、覆盖文件数与累计合计（趁 1 天产物未过期永久留档）。

`verify-run` 保留在 CI 中裁决单次 OCR 运行是否完整覆盖（未完整覆盖时失败），它是 `review-status` 判定 `partial coverage` 的产物来源；它不影响工程流程是否等待。

## 4. CI 分层与门禁

- **Draft PR**：不运行 `typecheck / lint / test / e2e`。
- **非 Draft PR**：`typecheck / lint / test` 全部运行；`e2e` 仅在 `base.ref == 'main'` 时运行（Spec PR 与单 PR）。
- **Ticket PR / Closing PR**（目标为规格分支）：基础门禁 = `typecheck / lint / test`。
- **Spec PR / 单 PR**（目标为 `main`）：必需门禁 = `main` 分支保护的四项 `typecheck / lint / test / e2e`。
- **`main` push**：保持四项全量运行。
- 文件数只影响拆分建议，不再触发自动跳过 OCR。

## 5. 命令契约

常规 PR CRUD 统一使用原生 `gh` CLI；仅仓库专属的确定性校验与合入护栏由 `@app/pr-review`（`pnpm pr-review`）承担。

### 标准 PR 操作（原生 `gh` CLI）

| 意图            | 命令                                                                                          | 说明                                        |
| :-------------- | :-------------------------------------------------------------------------------------------- | :------------------------------------------ |
| 创建 Ticket PR  | `gh pr create --base spec/<slug> --head <branch> --title "<标题>（#<n>）" --body-file <path>` | 先 `git push -u origin <branch>`；引用工单  |
| 创建 Spec PR    | `gh pr create --base main --head spec/<slug> --draft --title "<标题>" --body-file <path>`     | 首个 Ticket PR 合入后立即以 Draft 打开      |
| 创建 Closing PR | `gh pr create --base spec/<slug> --head closing/<slug> --title "<标题>" --body-file <path>`   | 正文使用 `Refs #<n>`                        |
| 创建单 PR       | `gh pr create --base main --head <branch> --title "<标题>" --body-file <path>`                | 普通分支直提默认分支                        |
| 查看状态        | `gh pr status` / `gh pr view [<n>]`                                                           | 查看 PR、检查与冲突状态                     |
| 编辑 / 误建补救 | `gh pr edit <n> [--base <branch>] [--title <text>] [--body-file <path>]`                      | Spec PR 正文更新或修正误建 PR               |
| 关闭误建 PR     | `gh pr close <n>`                                                                             | 关闭误建或作废的 PR                         |
| 评论 PR         | `gh pr comment <n> (--body <text> \| --body-file <path>)`                                     | 发布 `code-review` 报告或手动评论 `/review` |
| 转 Ready        | `gh pr ready <n>`                                                                             | 仅在 Ready gate 满足时执行                  |

### 仓库专属工具（`pnpm pr-review`）

所有子命令与顶层入口均支持 `--help` / `-h`（零副作用、退出码 `0`），并严格拒绝未知标志位、多余位置参数、重复赋值与缺值/空值。

| 命令                                                            | 用途                                                                                          |
| :-------------------------------------------------------------- | :-------------------------------------------------------------------------------------------- |
| `pnpm pr-review merge [--required <name,...>] [--yes]`          | 冲突预演、合并 Spec PR 前非阻塞提醒 Closing PR OCR 状态、等待所需检查后 squash 合并并同步分支 |
| `pnpm pr-review review-status --spec-branch <branch> [--json]`  | 单次分组列出已合入 Ticket PR（Ready gate）与 Closing PR 的异步评审状态                        |
| `pnpm pr-review verify-run [--run <RunID>] [--artifact <path>]` | CI 侧裁决单次 OCR 运行是否完整覆盖                                                            |

`merge` 的所需检查解析顺序：显式 `--required` > 目标分支为默认分支时读取保护（不可读则回退四项）> 目标为规格分支时的基础门禁三项。

## 6. 已废除

- `verify-provenance` 与“来源校验”概念（禁用叫法：provenance、溯源、来源审计）：收口修复必须走 Closing PR，提交来源由流程约定与分支保护保证，不再做机器校验。
- `spec-integration`、`force-ai-review` 标签。
- 文件数 >40 自动跳过 OCR。
- 批量等待、退避、硬截止与二元 `Review coverage` 结算。
- 旧本地多轮看板治理层：`pull`、`trigger`、`dashboard`、`decisions`、`finding-verification`、`diff`、`review-storage` 及 `packages/pr-review/reviews/` 看板 / 决策账本。
- `@app/pr-review` 对通用 PR CRUD 的薄封装：`create`、`edit`、`comment`、`ready`、`status`（全面回归原生 `gh` CLI）。
- 「Closing PR 评审发现留给下一次 `/implement-spec`」约定。
- 异步评审遗留 `needs-triage` Issue（`<!-- ocr-followup:pr-<n> -->`）自动/手工落盘机制（已被 [ADR-0017](../adr/0017-drop-async-review-followup-issue.md) 取代，改为合并前一次性核实，未完或失败即抛弃）。
