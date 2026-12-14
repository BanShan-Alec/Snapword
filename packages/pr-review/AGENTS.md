# @app/pr-review AGENTS.md — 评审工具包规则

> 全局红线与全仓任务路由见 [根 AGENTS.md](../../AGENTS.md)。工具链契约唯一真源见 [.agents/skills/pr-review/SKILL.md](../../.agents/skills/pr-review/SKILL.md)。

## 1. 架构分层与目录职责

本包为 Pull Request 生命周期管理与 OpenCodeReview (OCR) 自动化审查工具链，代码结构如下：

| 目录/切片                | 核心职责                                                                                                                       | 依赖与可见性约束                                                                                  |
| :----------------------- | :----------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------ |
| `src/cli.ts`             | 命令行入口与全局标志位解析                                                                                                     | 集中注册子命令，严禁在此写具体业务逻辑                                                            |
| `src/commands/`          | 薄命令交互适配（`create`, `status`, `pull`, `trigger`, `merge`, `verify-run`）                                                 | 负责终端参数提取与人机交互展示，调用 `core/` 工作流引擎；判定逻辑一律下沉到 `core/`，这里只做 I/O |
| `src/ports/`             | 端口契约定义（`VcsProvider` 等纯领域接口与类型）                                                                               | 纯类型与接口定义，不依赖任何外部工具                                                              |
| `src/adapters/`          | 基础设施适配器（`CliVcsAdapter` 生产、`InMemoryVcsAdapter` 测试）                                                              | 封装 Git 与 GitHub CLI 原始交互，对外暴露强类型领域模型                                           |
| `src/core/`              | 核心引擎与领域服务（`PrWorkflowEngine`、`ReviewStorage`、`run-metrics`、`decisions`、`finding-verification`、`provenance` 等） | 纯领域逻辑，依赖端口接口，具备 100% 离线确定性单元测试                                            |
| `src/utils/`             | 终端高亮、进程辅助与基础工具函数                                                                                               | 纯工具函数                                                                                        |
| `reviews/`               | OCR 审查看板产物目录（`pr-<PR>-round-<N>.md`）                                                                                 | **纯运行产物，严禁手改**；内置保留最近 10 轮历史自动轮转清理                                      |
| `reviews/metrics/`       | 每个评审轮次一份指标快照（`run-<RunID>.json`：覆盖 / token / 裁决）                                                            | 运行产物，供长期 ROI 对比；文件名带 run id，不猜轮次序号                                          |
| `reviews/decisions.json` | 评审建议的决策账本（采纳 / 驳回 / 待定 + 理由 + 依据）                                                                         | **需要手改**：这是人维护的记录。`pull` 会把旧看板勾选状态一次性迁入，此后以账本为准               |

## 2. 核心架构与交互铁律

1. **唯一真源对齐**：修改命令逻辑或参数前，**必须先读** [.agents/skills/pr-review/SKILL.md](../../.agents/skills/pr-review/SKILL.md)，所有对外命令契约与 OCR 提示词口径以此为基准。
2. **唯一调用入口**：根目录 `pnpm pr-review <command>` 是该工具包全仓唯一合法的调用方式，严禁绕过 CLI 或在业务脚本中散装拼凑 `gh` 命令。
3. **全仓 ESM-only 执行**：源码为 ES Module，直接经 `tsx` 运行，禁止引入 CommonJS 混编或引入 `ts-node`。
4. **两层匹配、两条守门**：`decisions` 先按精确指纹再按「主张相似度」折叠历史驳回；`finding-verification` 只证伪「引用的代码在提交里不存在」，**不判断值不值得修**（价值判断留给人）；`provenance` 校验集成 PR 的提交是否都走了 PR。这三者都只做机械可判定的事。
5. **判定逻辑不写进 workflow**：评审轮次「跑完没跑完」的裁决必须落在 `core/run-metrics.ts`（纯函数、有单测），`verify-run` 只负责取退出码。写进 YAML 的判定无法测试，只能靠一次真实 CI 才暴露——这正是绿灯掩盖 partial 的成因。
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
