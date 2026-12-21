# @app/pr-review AGENTS.md — 评审工具包规则

> 全局红线与全仓任务路由见 [根 AGENTS.md](../../AGENTS.md)。仓库侧 PR 流程唯一真源见 [docs/contracts/pr-workflow.md](../../docs/contracts/pr-workflow.md)，命令使用手册见 [.agents/skills/pr-review/SKILL.md](../../.agents/skills/pr-review/SKILL.md)，工程术语见 [docs/engineering/GLOSSARY.md](../../docs/engineering/GLOSSARY.md)。

## 1. 架构分层与目录职责

| 目录/切片                | 核心职责                                                                                                                          | 依赖与可见性约束                                                                       |
| :----------------------- | :-------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------- |
| `src/cli.ts`             | 命令行入口与全局标志位解析                                                                                                        | 集中注册子命令，严禁在此写具体业务逻辑                                                 |
| `src/commands/`          | 薄命令交互适配（`create`, `status`, `pull`, `trigger`, `merge`, `edit`, `comment`, `ready`, `review-status`, `verify-run`）       | 负责终端参数提取与人机交互展示，调用 `core/`；判定逻辑一律下沉到 `core/`，这里只做 I/O |
| `src/ports/`             | 端口契约定义（`VcsProvider` 等纯领域接口与类型）                                                                                  | 纯类型与接口定义，不依赖任何外部工具                                                   |
| `src/adapters/`          | 基础设施适配器（`CliVcsAdapter` 生产、`InMemoryVcsAdapter` 测试）                                                                 | 封装 Git 与 GitHub CLI 原始交互，对外暴露强类型领域模型                                |
| `src/core/`              | 核心引擎与领域服务（`PrWorkflowEngine`、`review-status`、`run-metrics`、`ReviewStorage`、`decisions`、`finding-verification` 等） | 纯领域逻辑，依赖端口接口，具备 100% 离线确定性单元测试                                 |
| `src/utils/`             | 终端高亮、进程辅助与基础工具函数                                                                                                  | 纯工具函数                                                                             |
| `reviews/`               | 可选本地工具 `pull` 的看板产物目录（`pr-<PR>-round-<N>.md`）                                                                      | **可选本地产物，不属于主流程**；内置保留最近 10 轮历史自动轮转清理                     |
| `reviews/metrics/`       | 每次评审运行一份指标快照（`run-<RunID>.json`：覆盖 / token / 裁决）                                                               | 运行产物，供长期对比；文件名带 run id，不猜轮次序号                                    |
| `reviews/decisions.json` | 可选决策账本（旧本地治理层）                                                                                                      | **属于可选本地工具，不构成流程或门禁要求**                                             |

## 2. 核心架构与交互铁律

1. **唯一真源对齐**：修改命令逻辑或参数前，**必须先读** [docs/contracts/pr-workflow.md](../../docs/contracts/pr-workflow.md) 与 [.agents/skills/pr-review/SKILL.md](../../.agents/skills/pr-review/SKILL.md)，所有对外命令契约以此为基准。
2. **唯一调用入口**：根目录 `pnpm pr-review <command>` 是该工具包全仓唯一合法的调用方式，严禁绕过 CLI 或在业务脚本中散装拼凑 `gh` 命令。
3. **全仓 ESM-only 执行**：源码为 ES Module，直接经 `tsx` 运行，禁止引入 CommonJS 混编或引入 `ts-node`。
4. **机械判定下沉 `core/`**：`review-status` 的五种评审状态映射在 `core/review-status.ts`（纯函数、有单测）；`run-metrics` 的覆盖裁决在 `core/run-metrics.ts`。`finding-verification`、`decisions` 等旧治理逻辑保留为可选本地工具。
5. **判定逻辑不写进 workflow**：评审运行「是否完整覆盖」的裁决必须落在 `core/run-metrics.ts`，`verify-run` 只负责取退出码；Spec PR 跳过 OCR 的判据只看分支名（`spec/*` → 默认分支），不写标签或文件数判定。
6. **零运行时依赖**：本包只依赖 Node 内置模块（`dependencies` 为空）。CI 里用 `npx tsx` 直接跑 CLI，不需要 `pnpm install`；新增任何运行时依赖都会破坏这一点。

## 3. 提交前门禁（⚠️ 孤岛单测重点提醒）

```bash
# ⚠️ 关键门禁：根目录 `pnpm test` 在 vitest.config.ts 中排除了 packages/pr-review/**
# 修改本包代码后，必须显式单独执行专用单测命令：
pnpm test:pr-review

# 类型与代码风格校验（全仓门禁）：
pnpm typecheck
pnpm lint
```
