# @app/pr-review AGENTS.md — OCR 裁决与合入护栏工具包规则

> 全局红线与全仓任务路由见 [根 AGENTS.md](../../AGENTS.md)。仓库侧 PR 流程唯一真源见 [docs/contracts/pr-workflow.md](../../docs/contracts/pr-workflow.md)（PR 术语与禁用叫法见其 §1），命令使用手册见 [.agents/skills/pr-review/SKILL.md](../../.agents/skills/pr-review/SKILL.md)。

## 1. 架构分层与目录职责

本包只保留原生 `gh` CLI 难以替代的 3 项确定性能力：`merge`、`review-status`、`verify-run`。通用 PR CRUD（创建 / 编辑 / 评论 / 转 Ready / 关闭 / 状态查询）统一直接使用原生 `gh` CLI。

| 目录/切片          | 核心职责                                                                                                     | 依赖与可见性约束                                                                                                                                         |
| :----------------- | :----------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/cli.ts`       | 命令行入口，集中注册 `merge`、`review-status`、`verify-run` 与 `--help` / `-h`                               | 严禁在此写具体业务逻辑；未知子命令明确报错退出非 0                                                                                                       |
| `src/commands/`    | 薄命令交互适配（`merge.ts`、`review-status.ts`、`verify-run.ts`）                                            | 负责参数解析（复用 `src/utils/args.ts`）与终端展示，判定逻辑下沉 `core/`                                                                                 |
| `src/ports/`       | 端口契约定义（`VcsProvider`：仅保留 `merge` 所需最小接口）                                                   | 纯类型与接口定义，不依赖任何外部工具                                                                                                                     |
| `src/adapters/`    | 基础设施适配器（`CliVcsAdapter` 生产、`InMemoryVcsAdapter` 测试、`review-status-query.ts` 批量评审状态查询） | 封装 `git merge-tree`、worktree 感知 `ff-only` 同步（优先本地远端引用快进）、`gh pr list/checks/merge` 与按页拉取未过期 `actions/artifacts` 索引（早停） |
| `src/core/`        | 核心引擎与领域服务（`workflow-engine.ts`、`ocr.ts`、`review-status.ts`、`run-metrics.ts`）                   | 纯领域逻辑或产物拉取，具备离线确定性单元测试                                                                                                             |
| `src/utils/`       | 零依赖参数解析（`args.ts`）、Git 辅助（`git.ts`）与进程封装（`process.ts`）                                  | 纯工具函数，严禁引入外部依赖                                                                                                                             |
| `reviews/metrics/` | `verify-run` 每次运行产出的指标快照（`run-<RunID>.json`：覆盖 / token / 裁决）                               | 运行产物，供长期对比；文件名带 run id，不猜轮次序号                                                                                                      |

## 2. 核心架构与交互铁律

1. **唯一真源对齐**：修改命令逻辑或参数前，**必须先读** [docs/contracts/pr-workflow.md](../../docs/contracts/pr-workflow.md) 与 [.agents/skills/pr-review/SKILL.md](../../.agents/skills/pr-review/SKILL.md)，所有对外命令契约以此为基准。
2. **职责边界清晰**：本包只承载 `merge` / `review-status` / `verify-run`；不要再往本包加回 `create` / `edit` / `comment` / `ready` / `status` 等标准 `gh` CRUD 封装。
3. **严格参数校验与 `--help`**：所有命令共用 `src/utils/args.ts`，严格拒绝未知 `--*`/`-*` 标志位、多余位置参数、重复赋值与缺值/空值；顶层与各子命令 `--help` / `-h` 零副作用输出用法并退出 `0`。
4. **全仓 ESM-only 执行**：源码为 ES Module，直接经 `tsx` 运行，禁止引入 CommonJS 混编或 `ts-node`。
5. **机械判定下沉 `core/`**：`review-status` 的五种评审状态映射、Ticket PR / Closing PR（`closing/*`）分组逻辑、`ticketTotals` 纯函数累计汇总（`summarizeTicketMetrics`，同时进报告对象与 `--json`）、合并 Spec PR 前的 Closing PR 非阻塞提醒与耗时/token/分级发现格式化在 `core/review-status.ts`（产物未过期时随状态一并透出 `metrics`：`model`、`elapsedMs`、`tokens`、`coverage`、`findingsTotal`、`findingsBySeverity`，过期降级为 `—`）；基础门禁与默认必需检查集合严禁加入 `'docs'`；`run-metrics` 的覆盖裁决在 `core/run-metrics.ts`；`verify-run` 只负责取退出码。Spec PR 跳过 OCR 的判据只看分支名（`spec/*` → 默认分支），不写标签或文件数判定。
6. **零运行时依赖**：本包只依赖 Node 内置模块（`dependencies` 为空）。CI 里用 `npx --yes tsx packages/pr-review/src/cli.ts verify-run --artifact "$result" --run "${{ github.run_id }}"` 直接跑 CLI，不需要 `pnpm install`；新增任何运行时依赖都会破坏这一点。

## 3. 提交前门禁（⚠️ 孤岛单测重点提醒）

```bash
# ⚠️ 关键门禁：根目录 `pnpm test` 在 vitest.config.ts 中排除了 packages/pr-review/**
# 修改本包代码后，必须显式单独执行专用单测命令：
pnpm test:pr-review

# 类型与代码风格校验（全仓门禁）：
pnpm typecheck
pnpm lint
```
