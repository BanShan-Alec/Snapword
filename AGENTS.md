# AGENTS.md — 全局架构守则与全仓任务路由

> 本文件是全仓架构红线与任务路由入口：全局硬红线 + 包级规则索引 + 开发流门禁。
> 进入任何 `packages/` 目录工作前，先读该包的 `AGENTS.md`；包级架构与日常规则以该文件为准，明确链接的专项规则或流程文档承载对应细则。项目总览与架构见 [README.md](README.md)。

## 1. 技术栈速览

Electron 45（`contextIsolation` + `sandbox`）· React 19 + TypeScript · Vite 8（Rolldown 内核）·
Biome 2（格式化 + Lint）· LinguiJS 6（中文优先 Source-as-Key）· Vitest（单元）+
Playwright（E2E，真实 Electron 窗口）· pnpm 12 monorepo · Node >= 24

## 2. 全局红线（包无关，一句话可判定）

1. **根目录禁增业务依赖**：根 `package.json` 的 `dependencies` 只能包含 `@app/main`。（门禁：CI `verify:prebuild`）
2. **禁止桶文件**：不得新增只做重导出的 `index.ts`，严禁 `export *`；Biome `noBarrelFile` /
   `noReExportAll` 为 error，不设白名单。组件 `Xxx/index.tsx`（一组件一文件夹的本体实现）不是桶文件，除外。（例外澄清见 [CONTRIBUTING.md](CONTRIBUTING.md) §一「代码风格与工具链」）
3. **路径推导最佳实践（非阻断门禁）**：Node 脚本与构建配置推荐优先基于 `__dirname` / `import.meta.dirname` 推导绝对路径，避免依赖 `process.cwd()` 产生工作目录偏移风险；作为工程指导原则遵循，非硬性机械阻断门禁。（事由：桌面快捷方式启动时工作目录偏移；规范见 [CONTRIBUTING.md](CONTRIBUTING.md) §五「Node 脚本与构建配置」）
4. **配置与依赖归属**：有归属包的配置与运行时依赖进该包；跨包编排工具进 `.config/` 与根 `devDependencies`；只有工具解析机制强制才能留在根，且须在 CONTRIBUTING 的机制强制清单内备案。判定规则见 [CONTRIBUTING.md](CONTRIBUTING.md) §三「配置与依赖归属」。
5. **文档与代码同 PR 同步**：新增 / 删除目录、模块、导出、脚本或依赖时，同一 PR 内更新对应包 `AGENTS.md`；规则表述与代码冲突时先改文档使其可执行。（细则见 [CONTRIBUTING.md](CONTRIBUTING.md) §六「文档同步纪律」）

## 3. 包索引（包级入口在 AGENTS.md，专项细则按指针）

| 包                       | 职责                                                                 | 规则入口 / 专项细则                                                                                                  |
| ------------------------ | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `@app/main`              | 主进程：Controller/Service 分层、窗口与系统生命周期                  | [packages/main/AGENTS.md](packages/main/AGENTS.md)                                                                   |
| `@app/capture-service`   | 取词服务：Rust N-API 插件 + utilityProcess 守护进程（一包一产物）    | [packages/capture-service/AGENTS.md](packages/capture-service/AGENTS.md)                                             |
| `@app/local-llm-service` | 端侧推理服务：node-llama-cpp + utilityProcess 守护进程（一包一产物） | [packages/local-llm-service/AGENTS.md](packages/local-llm-service/AGENTS.md)                                         |
| `@app/preload`           | 安全桥接层：contextBridge 暴露 `window.api`                          | [packages/preload/AGENTS.md](packages/preload/AGENTS.md)                                                             |
| `@app/renderer`          | React 界面层：Feature 驱动 + LinguiJS                                | [packages/renderer/AGENTS.md](packages/renderer/AGENTS.md)（视觉另见 [DESIGN.md](packages/renderer/docs/DESIGN.md)） |
| `@app/shared`            | 跨端契约单一事实源：Schema / 通道 / 类型                             | [packages/shared/AGENTS.md](packages/shared/AGENTS.md)                                                               |
| `@app/pr-review`         | PR 生命周期与 OCR 审查工具链                                         | [packages/pr-review/AGENTS.md](packages/pr-review/AGENTS.md)                                                         |
| `@app/extension`         | 浏览器扩展（MV3）：网页翻译；强依赖桌面端主进程作为唯一模型出口      | [packages/extension/AGENTS.md](packages/extension/AGENTS.md)                                                         |
| `@app/native`            | 原生件工作区（Rust）：UIA 取词插件与扩展桥接二进制，无 TS 运行时入口 | [packages/native/AGENTS.md](packages/native/AGENTS.md)                                                               |

## 4. 全栈流转范式与任务路由

### 4.1 全栈端到端流水线（SOP）

新增跨端业务领域严格遵照「契约先行、单向穿透」流水线，代码骨架由各包自包含实现：
1. **契约先行 (`@app/shared`)**：在 `schemas/` 定义 Zod 入参模型与推导类型，在 `constants/ipc-channels.ts` 声明通道，在 `types/api.ts` 扩充 `ElectronApi`。
2. **安全桥接 (`@app/preload`)**：在 `index.ts` 经 `invokeTraced` 包装透明转发至对应 IPC 通道，挂载至 `window.api`（严禁泄露 Node 原生模块）。
3. **主进程处理 (`@app/main`)**：编写纯业务 `services/<domain>.service.ts`（单例无状态），在 `controllers/<domain>.controller.ts` 中通过 `handleTraced(channel, { schema }, handler)` 声明式校验入参并委托 Service，由 `handleTraced` 统一包装返回 `Result<T>`，并在 `controllers/index.ts` 集中登记。
4. **渲染层消费 (`@app/renderer`)**：在 `features/<domain>/hooks/` 统一通过 `useIpc` 或 `useManualRequest` 发起调用、经 `subscribeIpc` 消费推送事件，卡片组件遵循七段式语义模板纯展示渲染。

### 4.2 任务路由导航

| 研发任务 / 关注点                              | 核心规则入口 / 专项指引                                                                                                                                                                                                                                                          |
| :--------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 新增跨端业务域 (全栈 SOP)                      | 四包各自的 `AGENTS.md`（按上述 4.1 流水线顺序落地）                                                                                                                                                                                                                              |
| 新增主进程业务领域骨架                         | [.agents/rules/main-domain-sop.md](.agents/rules/main-domain-sop.md)                                                                                                                                                                                                             |
| 主进程模块装配 / 生命周期 / 托盘 / 窗口        | [packages/main/AGENTS.md](packages/main/AGENTS.md)                                                                                                                                                                                                                               |
| 安全桥接 / contextBridge / IPC 追踪            | [packages/preload/AGENTS.md](packages/preload/AGENTS.md)                                                                                                                                                                                                                         |
| 渲染层 Feature 划分 / manual-only / 组件七段式 | [packages/renderer/AGENTS.md](packages/renderer/AGENTS.md)                                                                                                                                                                                                                       |
| UI 组件选型 / context7 文档查阅 / 防造轮子     | [packages/renderer/AGENTS.md](packages/renderer/AGENTS.md) §5                                                                                                                                                                                                                    |
| 事件推送消费 / 高频流收敛 / 订阅释放           | [packages/renderer/AGENTS.md](packages/renderer/AGENTS.md) §4                                                                                                                                                                                                                    |
| 跨端契约 / Zod Schema / MODE 环境流转          | [packages/shared/AGENTS.md](packages/shared/AGENTS.md)                                                                                                                                                                                                                           |
| 视觉 / 设计 Token / 品牌定制                   | [packages/renderer/docs/DESIGN.md](packages/renderer/docs/DESIGN.md)                                                                                                                                                                                                             |
| 多语言词条与国际化 (LinguiJS)                  | [packages/renderer/AGENTS.md](packages/renderer/AGENTS.md) §7                                                                                                                                                                                                                    |
| 端侧推理引擎 / 本地模型管理 / 打包裁剪         | [packages/local-llm-service/AGENTS.md](packages/local-llm-service/AGENTS.md) · [docs/adr/0015-local-llm-utility-process-runtime.md](docs/adr/0015-local-llm-utility-process-runtime.md) · [docs/specs/settings-models-backup-spec.md](docs/specs/settings-models-backup-spec.md) |
| 取词 / 翻译 / 提示词                           | [docs/specs/PRD.md](docs/specs/PRD.md) · [docs/contracts/prompt-contract.md](docs/contracts/prompt-contract.md) · [docs/specs/interaction-spec-v2.md](docs/specs/interaction-spec-v2.md)                                                                                         |
| 网页翻译 / 浏览器扩展 / 桥接协议               | [docs/adr/0014-extension-and-page-translation.md](docs/adr/0014-extension-and-page-translation.md) · [docs/contracts/extension-bridge.md](docs/contracts/extension-bridge.md)（B-13） · [packages/extension/AGENTS.md](packages/extension/AGENTS.md)                             |
| 数据模型 / 迁移 / 同步                         | [docs/contracts/data-model.md](docs/contracts/data-model.md) · [docs/adr/](docs/adr/)                                                                                                                                                                                            |
| 日志输出 / 异常处理 / 链路追踪规范             | [.agents/rules/logging-specification.md](.agents/rules/logging-specification.md)                                                                                                                                                                                                 |
| 本地调试路由 / MCP 与 E2E 选型                 | [.agents/rules/electron-debugging-routing.md](.agents/rules/electron-debugging-routing.md)                                                                                                                                                                                       |
| PR 审查 / OpenCodeReview 工作流                | [.agents/skills/pr-review/SKILL.md](.agents/skills/pr-review/SKILL.md)                                                                                                                                                                                                           |
| 第三方评审发现的处理 / OCR 裁决                | [CONTRIBUTING.md](CONTRIBUTING.md) §七（`pnpm pr-review verify-run`）                                                                                                                                                                                                            |
| PR 分层与评审归属 / 集成 PR 来源校验           | [CONTRIBUTING.md](CONTRIBUTING.md) §八（`pnpm pr-review verify-provenance`）                                                                                                                                                                                                     |
| 工程规范 / Commit 纪律 / 路径推导              | [CONTRIBUTING.md](CONTRIBUTING.md)                                                                                                                                                                                                                                               |

## 5. 开发流与验证门禁矩阵（根目录执行）

| 研发场景                                                | 机器门禁判据与组合命令                                                                                                                            | 拦截重点与避坑指南                                                                   |
| :------------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------ | :----------------------------------------------------------------------------------- |
| **日常编码闭环**                                        | `pnpm typecheck` · `pnpm lint` · `pnpm test`                                                                                                      | 快速增量校验，运行全仓核心单元测试套件                                               |
| **PR 提交前全量门禁**                                   | `pnpm typecheck && pnpm lint && pnpm test && pnpm verify:prebuild`                                                                                | 必须全绿方可提 PR；CI 将执行相同流水线阻断合并                                       |
| **PR 生命周期管理**                                     | `pnpm pr-review <create\|status\|pull\|trigger\|merge>`                                                                                           | 统一收敛命令，严禁手写散装 gh 命令；实现审阅与合并闭环                               |
| **pr-review 模块改动**                                  | `pnpm test:pr-review`                                                                                                                             | ⚠️ **关键判据**：根 `pnpm test` 排除了本包，改动后必须单独执行此命令！               |
| **多语言文案变动**                                      | `pnpm i18n:extract` ➔ 补译 ➔ `pnpm i18n:check`                                                                                                    | `messages.po` 缺少英译将直接导致 CI 失败                                             |
| **spec 集成 PR**（>40 文件，或打了 `spec-integration`） | `pnpm pr-review verify-provenance --base origin/main`（目标 `suspicious = 0`，当前只告警）；CI 自动跳过 OCR                                       | 不做逐行评审：逐行评审发生在工单 PR。提交必须能追溯到已合并的工单 PR，否则等于零评审 |
| **单张工单 PR**                                         | 目标 ≤15 文件（真源：`packages/pr-review` 的 `SIZE_OK_MAX_FILES` / `SIZE_SKIP_ABOVE_FILES`）；16–40 提示、>40 必须拆分或按 expand-contract 分三段 | 文件数**含测试与跨包胶水**；垂直切片优先，不为凑文件数按层横切                       |
| **发版与分发预检**                                      | `pnpm verify:prebuild` · `pnpm build:unpack`                                                                                                      | 检查主进程 external 依赖隔离，验证打包产物完整性                                     |

## 6. 指针

- 全局工程规范与协作基础设施（Git 规范 / PR 闭环 / pnpm 12 机制 / build/lib）：[CONTRIBUTING.md](CONTRIBUTING.md)
- PR / CI 门禁清单与发版 SOP：[.github/CICD.md](.github/CICD.md)
- 落盘日志语言、异常上报与日志链路规范（按日志任务路由）：[.agents/rules/logging-specification.md](.agents/rules/logging-specification.md)
- 文档权威链（ADR → contracts → specs → 索引）与「规格改契约必须回写」：[docs/adr/0008-doc-authority-chain.md](docs/adr/0008-doc-authority-chain.md)

## 7. 模块系统与脚本执行约定

- **全仓 ESM-only**：包源码统一 ES Module；`.ts` 脚本用 `tsx` 直接执行（`scripts/*.ts`、pr-review CLI），不引入 ts-node/CJS 包装。
- **main / preload / utilityProcess 服务产物是 CJS**：Vite 以 lib 形式为 `@app/main`、`@app/preload`、`@app/capture-service`、`@app/local-llm-service` 输出单一 `dist/index.cjs`，各自 `package.json` 的 `main`/`exports` 指向它；源码仍是 ESM，由构建器转译。
- **renderer 的 Node 隔离是约定、未机械 enforce**：靠 `packages/tsconfig/react.json` 的 `types: ["vite/client"]` 白名单约束，但 `vite.config.ts` 与 `src` 同属一个 program，Node 类型会经 `vite` 传递进来。不要在 renderer 里 `import 'node:fs'` 或使用 `__dirname` / `process`，typecheck 不会拦。

## Agent skills

### Issue tracker

Issues and specs live in GitHub Issues (`gh` CLI, with sub-issues and native `blocked_by` dependencies). See [docs/agents/issue-tracker.md](docs/agents/issue-tracker.md).

### Triage labels

Default five-role triage vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See [docs/agents/triage-labels.md](docs/agents/triage-labels.md).

### Domain docs

Single-context layout (`GLOSSARY.md` + `docs/adr/` at repo root). See [docs/agents/domain.md](docs/agents/domain.md).
