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
   `noReExportAll` 为 error，不设全局白名单，确需豁免走评审 + 单条 override（细则见 [CONTRIBUTING.md](CONTRIBUTING.md) §一「代码风格与工具链」）。组件 `Xxx/index.tsx`（一组件一文件夹的本体实现）不是桶文件，除外。
3. **路径推导最佳实践（非阻断门禁）**：Node 脚本与构建配置推荐优先基于 `import.meta.dirname`（仅 `main` / `preload` 豁免域兼容 `__dirname`）推导绝对路径，避免依赖 `process.cwd()` 产生工作目录偏移风险；作为工程指导原则遵循，非硬性机械阻断门禁。仓库根统一用 `build/lib/repo-paths.ts` 的 `REPO_ROOT`（见 [CONTRIBUTING.md](CONTRIBUTING.md) §五），其余路径用 `import.meta.dirname`。（事由：桌面快捷方式启动时工作目录偏移）
4. **配置与依赖归属**：有归属包的配置与运行时依赖进该包；跨包编排工具的配置放根目录、依赖进根 `devDependencies`；工具解析机制强制的位置（如 `tsconfig.json`、`pnpm-workspace.yaml`、`.husky/`）不可挪动，根级配置白名单见 [CONTRIBUTING.md](CONTRIBUTING.md) §三「配置与依赖归属」。
5. **文档与代码同 PR 同步**：新增 / 删除目录、模块、导出、脚本或依赖时，同一 PR 内更新对应包 `AGENTS.md`；规则表述与代码冲突时先改文档使其可执行。（细则见 [CONTRIBUTING.md](CONTRIBUTING.md) §六「文档同步纪律」）
6. **PR、合并与发版必先读真源**：执行任何 `gh pr`、`pnpm pr-review` 或 `pnpm release:*` 前，必须先读 [.github/CICD.md](.github/CICD.md) 与 [.agents/skills/pr-review/SKILL.md](.agents/skills/pr-review/SKILL.md)；“提 PR”严格止步于建 PR，未经用户显式指令严禁合入 `main`（含 Spec PR）或执行发版。唯一例外是 `implement-spec` PR 模式下编排者授权的 Ticket PR / Closing PR 合入规格分支 `spec/<slug>`（见 [.github/CICD.md](.github/CICD.md) §0 与 [docs/contracts/pr-workflow.md](docs/contracts/pr-workflow.md) §1、§5）；Spec PR 最终合入 `main` 的决定权始终属于用户。

## 3. 包索引（包级入口在 AGENTS.md，专项细则按指针）

| 包                       | 职责                                                                 | 规则入口 / 专项细则                                                                                                  |
| ------------------------ | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `@app/main`              | 主进程：Controller/Service 分层、窗口与系统生命周期                  | [packages/main/AGENTS.md](packages/main/AGENTS.md)                                                                   |
| `@app/capture-service`   | 取词服务：Rust N-API 插件 + utilityProcess 守护进程（一包一产物）    | [packages/capture-service/AGENTS.md](packages/capture-service/AGENTS.md)                                             |
| `@app/local-llm-service` | 端侧推理服务：node-llama-cpp + utilityProcess 守护进程（一包一产物） | [packages/local-llm-service/AGENTS.md](packages/local-llm-service/AGENTS.md)                                         |
| `@app/preload`           | 安全桥接层：contextBridge 暴露 `window.api`                          | [packages/preload/AGENTS.md](packages/preload/AGENTS.md)                                                             |
| `@app/renderer`          | React 界面层：Feature 驱动 + LinguiJS                                | [packages/renderer/AGENTS.md](packages/renderer/AGENTS.md)（视觉另见 [DESIGN.md](packages/renderer/docs/DESIGN.md)） |
| `@app/shared`            | 跨端契约单一事实源：Schema / 通道 / 类型                             | [packages/shared/AGENTS.md](packages/shared/AGENTS.md)                                                               |
| `@app/pr-review`         | OCR 覆盖裁决、五态状态查询与安全合入护栏 CLI                         | [packages/pr-review/AGENTS.md](packages/pr-review/AGENTS.md)                                                         |
| `@app/extension`         | 浏览器扩展（MV3）：网页翻译；强依赖桌面端主进程作为唯一模型出口      | [packages/extension/AGENTS.md](packages/extension/AGENTS.md)                                                         |
| `@app/native`            | 原生件工作区（Rust）：UIA 取词插件与扩展桥接二进制，无 TS 运行时入口 | [packages/native/AGENTS.md](packages/native/AGENTS.md)                                                               |

## 4. 全栈流转范式与任务路由

### 4.1 全栈端到端流水线（SOP）

新增跨端业务领域严格遵照「契约先行、单向穿透」流水线，代码骨架由各包自包含实现：

1. **契约先行 (`@app/shared`)**：在 `schemas/` 定义 Zod 入参模型与推导类型，在 `constants/ipc-channels.ts` 声明 `IPC_CHANNELS.<KEY>` 通道常量，在 `types/api.ts` 以计算属性键 `[IPC_CHANNELS.<KEY>]` 扩充扁平 `ElectronApi`（invoke 带可选 `IpcCallOptions` 并返回 `Promise<Result<T>>`，事件用 `StickyEventSubscriber<T>` / `EventChannelSubscriber<T>` 品牌类型区分）。
2. **安全桥接 (`@app/preload`)**：在 `src/index.ts` 的 `defineIpcBridge({ invoke, sticky, event })` 三组通道数组中登记 `IPC_CHANNELS.<KEY>`（invoke 自动走 `invokeTraced` 携带 traceparent 转发，sticky / event 分别走 `createStickyChannel` / `createEventChannel`），生成并挂载 `apiBridge: ElectronApi` 至 `window.api`（严禁泄露 Node 原生模块、严禁裸 `ipcRenderer.invoke` 或逐项手写方法映射）。
3. **主进程处理 (`@app/main`)**：编写纯业务 `services/<domain>.service.ts`（单例无状态），在 `controllers/<domain>.controller.ts` 中通过 `handleTraced(IPC_CHANNELS.<KEY>, { schema }, handler)` 声明式校验入参并委托 Service，由 `handleTraced` 统一包装返回 `Result<T>`，并在 `controllers/index.ts` 集中登记。
4. **渲染层消费 (`@app/renderer`)**：在 `features/<domain>/hooks/` 统一通过 `callIpc(IPC_CHANNELS.<KEY>, payload?)`、`useIpc(IPC_CHANNELS.<KEY>)` 或 `useManualRequest` 发起调用、经 `subscribeIpc(IPC_CHANNELS.<KEY>, cb)` 消费推送事件（禁止点分字符串与嵌套 `window.api.<domain>.<method>`），卡片组件遵循七段式语义模板纯展示渲染。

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
| 多语言词条与国际化 (LinguiJS)                  | [packages/renderer/AGENTS.md](packages/renderer/AGENTS.md) §7 · [.agents/rules/i18n-copy.md](.agents/rules/i18n-copy.md)（补译必读）                                                                                                                                             |
| 端侧推理引擎 / 本地模型管理 / 打包裁剪         | [packages/local-llm-service/AGENTS.md](packages/local-llm-service/AGENTS.md) · [docs/adr/0019-local-llm-utility-process-runtime.md](docs/adr/0019-local-llm-utility-process-runtime.md) · [docs/specs/settings-models-backup-spec.md](docs/specs/settings-models-backup-spec.md) |
| 取词 / 翻译 / 提示词                           | [docs/specs/PRD.md](docs/specs/PRD.md) · [docs/contracts/prompt-contract.md](docs/contracts/prompt-contract.md) · [docs/specs/interaction-spec-v2.md](docs/specs/interaction-spec-v2.md)                                                                                         |
| 网页翻译 / 浏览器扩展 / 桥接协议               | [docs/adr/0014-extension-and-page-translation.md](docs/adr/0014-extension-and-page-translation.md) · [docs/contracts/extension-bridge.md](docs/contracts/extension-bridge.md)（B-13） · [packages/extension/AGENTS.md](packages/extension/AGENTS.md)                             |
| 数据模型 / 迁移 / 同步                         | [docs/contracts/data-model.md](docs/contracts/data-model.md) · [docs/adr/](docs/adr/)                                                                                                                                                                                            |
| 日志输出 / 异常处理 / 链路追踪规范             | [.agents/rules/logging-specification.md](.agents/rules/logging-specification.md)                                                                                                                                                                                                 |
| 本地调试路由 / MCP 与 E2E 选型                 | [.agents/rules/electron-debugging-routing.md](.agents/rules/electron-debugging-routing.md)                                                                                                                                                                                       |
| PR 审查 / OpenCodeReview 命令用法              | [docs/contracts/pr-workflow.md](docs/contracts/pr-workflow.md) · [.agents/skills/pr-review/SKILL.md](.agents/skills/pr-review/SKILL.md)                                                                                                                                          |
| 第三方评审发现的处理 / OCR 裁决                | [CONTRIBUTING.md](CONTRIBUTING.md) §七（`pnpm pr-review verify-run` / `review-status`）                                                                                                                                                                                          |
| PR 分层与评审归属 / 规格分支约定               | [docs/contracts/pr-workflow.md](docs/contracts/pr-workflow.md)（含 PR 术语与禁用叫法）                                                                                                                                                                                           |
| 工程规范 / Commit 纪律 / 路径推导              | [CONTRIBUTING.md](CONTRIBUTING.md)                                                                                                                                                                                                                                               |

## 5. 开发流与验证门禁矩阵（根目录执行）

| 研发场景                                       | 机器门禁判据与组合命令                                                                                                                  | 拦截重点与避坑指南                                                            |
| :--------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------- |
| **日常编码闭环**                               | `pnpm typecheck` · `pnpm lint` · `pnpm test`                                                                                            | 快速增量校验，运行全仓核心单元测试套件                                        |
| **PR 提交前全量门禁**                          | `pnpm typecheck && pnpm lint && pnpm test && pnpm verify:prebuild`                                                                      | 必须全绿方可提 PR；CI 将执行相同流水线阻断合并                                |
| **PR 生命周期管理**                            | 常规 CRUD 用原生 `gh pr`；`pnpm pr-review <merge\|review-status\|verify-run>`                                                           | 配方见 [.agents/skills/pr-review/SKILL.md](.agents/skills/pr-review/SKILL.md) |
| **pr-review 模块改动**                         | `pnpm test:pr-review`                                                                                                                   | ⚠️ **关键判据**：根 `pnpm test` 排除了本包，改动后必须单独执行此命令！        |
| **多语言文案变动**                             | `pnpm i18n:extract` ➔ 按 [.agents/rules/i18n-copy.md](.agents/rules/i18n-copy.md) 补译 ➔ `pnpm i18n:check`                              | `messages.po` 缺少英译将直接导致 CI 失败                                      |
| **规格 PR**（`spec/*` → 默认分支，Draft 看板） | CI 按分支名跳过 OCR；收口用 `pnpm pr-review review-status --spec-branch <branch>` 单次查询状态                                          | 不做逐行评审：逐行评审发生在 Ticket PR 与 Closing PR；不轮询、不等待异步评审  |
| **单张工单 PR**（→ 规格分支）                  | 基础门禁 `typecheck / lint / test`；>15 文件仅拆分提示（真源：`docs/contracts/pr-workflow.md` `SIZE_OK_MAX_FILES`），不再按大小跳过 OCR | 文件数**含测试与跨包胶水**；垂直切片优先，不为凑文件数按层横切                |
| **单 PR**（直接 implement，→ 默认分支）        | 本地 `code-review` + `main` 四项必需门禁；OCR 自动运行但仅作信息性评审                                                                  | 不强制等待远端评审；不按文件数跳过 OCR                                        |
| **发版与分发预检**                             | `pnpm verify:prebuild` · `pnpm build:unpack`                                                                                            | 检查主进程 external 依赖隔离，验证打包产物完整性                              |

## 6. 指针

- 全局工程规范与协作基础设施（Git 规范 / PR 闭环 / pnpm 12 机制 / build/lib）：[CONTRIBUTING.md](CONTRIBUTING.md)
- PR / CI 门禁清单与发版 SOP：[.github/CICD.md](.github/CICD.md)
- 落盘日志语言、异常上报与日志链路规范（按日志任务路由）：[.agents/rules/logging-specification.md](.agents/rules/logging-specification.md)
- 文档权威链（ADR → contracts → specs → 索引）与「规格改契约必须回写」：[docs/adr/0008-doc-authority-chain.md](docs/adr/0008-doc-authority-chain.md)

## 7. 模块系统与脚本执行约定

- **全仓 ESM-only（显式豁免 `@app/main` 与 `@app/preload`）**：根 `package.json` 声明 `"type": "module"`，`shared`、`renderer`、`extension`、`pr-review` 等包均声明 `"type": "module"`；Biome `noCommonJs: "error"` 机械拦截 `require` / `module.exports` / `exports`（`packages/main/**`、`packages/preload/**` 豁免）。`.ts` 脚本、根配置文件（含 Playwright `e2e/playwright.config.ts`）与 `pr-review` CLI 由 `tsx` / `jiti` / Playwright 以 ESM 语义执行，目录位置统一用 `import.meta.dirname`；E2E 用例归入 `e2e/tests/*.spec.ts`、夹具留在 `e2e/helpers/`，报告与 trace/截图统一写入已忽略的 `e2e/artifacts/`（`report/` 与 `results/`）。
- **`main` / `preload` 为 CJS 显式豁免域**：两包 `package.json` 不声明 `"type": "module"`（Vite 以 lib 形式输出 `dist/index.cjs`，`main`/`exports` 与根 `main` 均指向它），并在 `biome.json` 中豁免 `noCommonJs`（允许 `packages/main/src/index.ts` 的 `require.resolve`）；Vite 构建配置在配置文件中用 `import.meta.dirname`（Vite 加载配置时转译为 ESM）。`@app/capture-service` 与 `@app/local-llm-service` 同样以 lib CJS 输出 `dist/index.cjs` 供 `utilityProcess` 运行，`main`/`exports.default` 指向 `.cjs`，源码保持 ESM 且不直接用 CommonJS 全局。
- **TS 编译约束**：`packages/tsconfig/base.json` 全局开启 `verbatimModuleSyntax`（类型导入一律写 `import type`）；`shared` 额外开启 `erasableSyntaxOnly`。
- **`renderer` 的 Node 隔离已机械 enforce**：`packages/renderer/tsconfig.json` 仅包含 `src/` 且 `types` 不含 `"node"`；`vite.config.ts` 与 `plugins/` 拆分到 `packages/renderer/tsconfig.node.json` 并由根 `tsc -b` 一并校验。在 `src/` 内 `import 'node:fs'` 或使用 `__dirname` / `process` 会被 `pnpm typecheck` 直接拦截（`e2e/helpers/*.ts` 在根 ESM 下同样使用 `import.meta.dirname`）。

## Agent skills

### Issue tracker

Issues and specs live in GitHub Issues (`gh` CLI, with sub-issues and native `blocked_by` dependencies). See [docs/agents/issue-tracker.md](docs/agents/issue-tracker.md).

### Triage labels

Default five-role triage vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See [docs/agents/triage-labels.md](docs/agents/triage-labels.md).

### Domain docs

Single-context layout (`GLOSSARY.md` + `docs/adr/` at repo root). See [docs/agents/domain.md](docs/agents/domain.md).
