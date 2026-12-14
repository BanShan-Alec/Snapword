# @app/local-llm-service AGENTS.md — 端侧推理服务包（node-llama-cpp + utilityProcess 守护进程）

> 全局红线与全仓任务路由见[根 AGENTS.md](../../AGENTS.md)。本文件为该包架构与日常开发规则的唯一真源；决策背景见 [ADR-0015](../../docs/adr/0015-local-llm-utility-process-runtime.md) 与 [ADR-0012](../../docs/adr/0012-capture-service-package.md)。

## 1. 职责与结构

`@app/local-llm-service` 是 Snapword 端侧英译中推理能力的自包含一等 workspace 包：在独立 Electron `utilityProcess` 中加载外部依赖 `node-llama-cpp`，管理单模型上下文、固定系统提示词 KV 前缀缓存、语法级 JSON Schema 约束与流式生成，**一个包 = 一个运行时产物 `dist/index.cjs`**。

```text
packages/local-llm-service/
├── src/index.ts        # 唯一公开出口 + utilityProcess 自启入口（唯一入口 → dist/index.cjs）
├── src/protocol.ts     # 主进程 ↔ utilityProcess 结构化消息协议与错误码契约
├── src/backend.ts      # ILocalLlmBackend 契约 + NodeLlamaCppBackend（动态 ESM 导入）+ MockLocalLlmBackend
├── src/service.ts      # LocalLlmService 守护进程：握手 / 模型加载卸载 / 流式分片 / 中止 / 状态 / 退出
├── tests/              # 契约单测（Mock 自动降级、NodeLlamaCppBackend 动态加载、消息协议与中止）
├── vite.config.ts      # node24 / CJS 单一产物，node-llama-cpp 与 electron 保持 external
└── package.json        # main→dist/index.cjs，exports types→src/index.ts，dependencies 含 node-llama-cpp
```

## 2. 公开契约（`src/index.ts` 单一出口）

- **守护进程**：`LocalLlmService`、`LocalLlmServiceOptions`、`MessagePortLike`、`getParentPort()`、`runLocalLlmService(port?, options?)`、`LOCAL_LLM_SERVICE_VERSION`。
- **后端抽象与实现**：`ILocalLlmBackend`、`LocalLlmBackendError`、`MockLocalLlmBackend`、`NodeLlamaCppBackend`、`normalizeJsonSchemaForLlama`、`createLocalLlmBackend(options?)`、`shouldUseMockLocalLlm(options?)` 及相关输入输出类型。
- **消息协议**：`LOCAL_LLM_PROTOCOL_VERSION`、`LocalLlmMainMessage`、`LocalLlmServiceMessage`、`LocalLlmMessage` 及细分消息类型。

主进程运行时**不得 import 本包任何业务值**，仅按包名 `createRequire(__filename).resolve('@app/local-llm-service')` 定位产物并经 `utilityProcess.fork` 启动。

## 3. 架构铁律

1. **一包一产物，入口唯一**：`vite.config.ts` 只允许单一入口（`src/index.ts` → `dist/index.cjs`），禁止拆出第二入口或与主进程共享构建图。
2. **禁止反向依赖 `@app/main` 与 `electron`**：本包 `package.json` 与 `src/**` 严禁声明或引用 `@app/main` 与 `electron`，相对路径 import 不得越出本包目录。（门禁：`pnpm verify:prebuild` 的 `verifyLocalLlmServiceBoundary()`）
3. **`node-llama-cpp` 必须保持 external 与动态 ESM 导入**：`node-llama-cpp` 置于本包 `dependencies` 并在 `vite.config.ts` 标为 `external`，运行时通过 `await import('node-llama-cpp')` 加载，严禁内联打包破坏其预编译二进制目录结构。
4. **测试与 CI 零模型权重/零 GPU 依赖**：`createLocalLlmBackend()` 在 `VITEST`、`NODE_ENV=test`、`SNAPWORD_LOCAL_LLM_MOCK=1` 或 `forceMock: true` 下必须自动回落 `MockLocalLlmBackend`。
5. **安装期零编译**：`pnpm-workspace.yaml` 保持 `allowBuilds["node-llama-cpp"]: false`，严禁安装期拉起 CMake 编译；运行时 `getLlama` 始终传 `build: 'never'` 与 `skipDownload: true`，并在自动 GPU 选择时显式排除 `cuda`。
6. **禁止新增桶文件**：`src/index.ts` 是对外出口（本地具名 import + `export {}` + `runLocalLlmService` 自启），严禁 `export *`。

## 4. 常用命令

| 命令                                                 | 作用                                                                                |
| :--------------------------------------------------- | :---------------------------------------------------------------------------------- |
| `pnpm --filter @app/local-llm-service run build`     | 构建单一产物 `dist/index.cjs`                                                       |
| `pnpm --filter @app/local-llm-service run typecheck` | 本包 TypeScript 类型检查                                                            |
| `pnpm --filter @app/local-llm-service run test`      | 本包 Vitest 契约单测（根 `pnpm test` 亦覆盖 `packages/local-llm-service/tests/**`） |

## 5. 打包、解包与构建顺序

- `@app/main` 在 `dependencies` 声明 `@app/local-llm-service`，根 `package.json` `dependencies` 继续严格仅含 `@app/main`。
- `scripts/build.ts` 与 `scripts/dev.ts` 必须先构建 `@app/capture-service` 与 `@app/local-llm-service`，再构建 `@app/main`。
- `build/electron-builder.ts` 收集 `local-llm-service`、解包 `node-llama-cpp` / `@node-llama-cpp`、显式排除 `*-cuda-ext` 与 `*-cuda`，并按 ADR-0015 仅放开 `runAsNode: true`。（门禁：`pnpm verify:prebuild` 的 `verifyLocalLlmPackagingRules()`）
