# ADR-0015：端侧推理服务独立包 `@app/local-llm-service`、`node-llama-cpp` 打包裁剪与 `runAsNode` 熔丝取舍

- 状态：已接受
- 日期：2026-12-14
- 延续：[ADR-0012](0012-capture-service-package.md)（一包一产物、一条依赖方向、主进程按包名解析并 fork `utilityProcess`）、[ADR-0013](0013-provider-pool-and-zero-tuning-model-config.md)（服务商池、协议适配器与零调参约束）
- 相关：`packages/local-llm-service/`、`packages/main/package.json`、`build/electron-builder.ts`、`scripts/build.ts`、`scripts/dev.ts`、`scripts/verify-prebuild.ts`、`pnpm-workspace.yaml`、`docs/research/local-llm-runtime-isolation-2026-12.md`、[Issue #105](https://github.com/BanShan-Alec/Snapword/issues/105)、[Issue #106](https://github.com/BanShan-Alec/Snapword/issues/106)

## 背景（Context）

Snapword 引入内置端侧英译中模型引擎（Spec #105，首期面向 `Qwen3.5-2B` / `Qwen3.5-4B` GGUF 模型），需要同时满足五项工程约束：

1. **严格崩溃隔离**：任何 Vulkan / Metal 驱动异常、显存 OOM 或损坏的 GGUF 文件造成的原生 C++ 崩溃，绝不能影响主进程（窗口、托盘、取词监督与 SQLite 事务）。
2. **跨平台一致形态与原生语法约束**：同时支持 Windows（Vulkan 通吃 NVIDIA/AMD/Intel 核显与独显，异常自动回退 CPU）与 macOS（Metal / CPU），并具备原生语法级 JSON Schema 约束（用于单词模式两阶段语境决策）及固定系统提示词 KV 前缀复用能力。
3. **安装包体积可控**：端侧模型权重（1.5–2.7 GB）绝不进入安装包，由用户按需下载至用户数据目录；随包分发的推理原生绑定也必须控制增量，避免引入数百 MB 的独立 CUDA 扩展运行时。
4. **单向依赖与零 CI 阻塞**：严格延续 ADR-0012 的「一包一产物、一条依赖方向」原则；安装期禁止触发本地 CMake 编译或外网下载源码，单测与 CI 无需真实 GGUF 权重与宿主机 GPU。
5. **Electron Fuses 兼容性**：2026-12-13 调研快照（`docs/research/local-llm-runtime-isolation-2026-12.md`）核实，`node-llama-cpp` 启动前在 `src/bindings/utils/testBindingBinary.ts` 中执行预编译二进制自检；当它运行在 `utilityProcess` 内时无法 `import("electron")`，会回落至 `node:child_process.fork`——在既有 `runAsNode: false` 熔丝下会直接抛错，导致打包态初始化失败。

## 决策（Decision）

### 1. 新建独立工作区包 `@app/local-llm-service`（遵循 ADR-0012）

- **一包一产物、单一入口**：`packages/local-llm-service/` 对外唯一入口为 `src/index.ts`，Vite 8（Rolldown）构建输出单一产物 `dist/index.cjs`（`package.json` 的 `main` 与 `exports["."].default` 均指向 `./dist/index.cjs`，`exports["."].types` 指向 `./src/index.ts`）。
- **单向依赖方向**：依赖方向严格为 `@app/main → @app/local-llm-service`。`@app/local-llm-service` 严禁在 `package.json` 声明或在源码中引用 `@app/main` 或 `electron`（`process.parentPort` 经 `getParentPort()` 结构化读取），相对路径 import 严禁越出本包目录。根 `package.json` 的 `dependencies` 继续严格仅含 `@app/main`。
- **可注入的后端契约与动态 ESM 加载**：
  - 导出结构化消息协议（`LOCAL_LLM_PROTOCOL_VERSION` 及握手 / 加载 / 卸载 / 流式生成 / JSON Schema / 中止 / 状态 / 退出消息类型）、`ILocalLlmBackend` 抽象契约、`LocalLlmService` 与 `runLocalLlmService`。
  - 生产路径 `NodeLlamaCppBackend` 将 `node-llama-cpp` 声明在本包 `dependencies` 并在 `vite.config.ts` 中保持 `external`（不内联打包，保留原始 `node_modules` 与预编译二进制目录结构），运行时通过原生 `await import('node-llama-cpp')` 加载纯 ESM 模块，调用 `getLlama({ gpu: gpuPreference === 'cpu' ? false : { type: 'auto', exclude: ['cuda'] }, build: 'never', skipDownload: true })`。
  - 测试环境（`VITEST` / `NODE_ENV=test`）与显式开关（`SNAPWORD_LOCAL_LLM_MOCK=1` 或 `forceMock: true`）自动回落确定性 `MockLocalLlmBackend`，确保单测与 CI 零模型权重与零 GPU 依赖。
- **安装期零编译阻塞**：在 `pnpm-workspace.yaml` 的 `allowBuilds` 中显式声明 `"node-llama-cpp": false`，跳过其 `postinstall` 阶段可能触发的 GPU 探测、源码下载或 CMake 本地编译，运行时直接消费 `optionalDependencies` 中的预编译二进制包。
- **构建编排顺序**：根 `scripts/build.ts` 与 `scripts/dev.ts` 先构建 `@app/capture-service` 与 `@app/local-llm-service`，再构建 `@app/main`；`packages/main/package.json` 将 `@app/local-llm-service` 加入 `dependencies`（主进程 `vite.config.ts` 自动将其标为 external），主进程运行时仅按包名 `require.resolve('@app/local-llm-service')` 定位产物并经 `utilityProcess.fork` 启动。

### 2. `node-llama-cpp` 跨平台打包与体积裁剪策略

- **`build/electron-builder.ts` 收集与解包**：
  - `getListOfFilesFromEachWorkspace` 新增 `'local-llm-service'`，将本包 `dist/**` 收入打包产物。
  - `asarUnpack` 扩展为 `['**/*.node', '**/node_modules/node-llama-cpp/**', '**/node_modules/@node-llama-cpp/**']`，确保预编译 `.node` 与配套动态库（`.dll` / `.dylib` / `.so`）完整解包至 `app.asar.unpacked`，满足只读 ASAR 约束。
- **显式排除 CUDA 独立大体积运行时**：
  - 实测 `node-llama-cpp@3.22.3` 的 `@node-llama-cpp/win-x64-cuda-ext` 单包约 195 MB、`@node-llama-cpp/win-x64-cuda` 单包约 152 MB，而 Windows CPU（`@node-llama-cpp/win-x64` ~12 MB）与 Vulkan（`@node-llama-cpp/win-x64-vulkan` ~24 MB）合计仅约 36 MB。
  - 在 `build/electron-builder.ts` 的 `files` 规则中显式过滤：
    - `!**/node_modules/@node-llama-cpp/*-cuda-ext/**`
    - `!**/node_modules/@node-llama-cpp/*-cuda/**`
  - Windows 目标仅随包分发通用 CPU + Vulkan 二进制（Vulkan 统一覆盖 NVIDIA / AMD / Intel 核显与独显，初始化失败自动回退 CPU）；macOS 目标仅随包分发对应架构的 Metal / CPU 二进制。
  - GGUF 模型权重始终排除在安装包之外，由用户按需下载至应用用户数据目录。

### 3. Electron Fuses 安全取舍：仅放开 `runAsNode: true`

- **调整项**：在 `build/electron-builder.ts` 的 `electronFuses` 中，仅将 `runAsNode` 从 `false` 调整为 `true`，使 `node-llama-cpp` 在 `utilityProcess` 内调用 `testBindingBinary.ts` 回落 `child_process.fork` 执行预编译二进制自检时能够正常运行。
- **保持锁死的安全基线**：其余三项核心安全熔丝继续保持严格锁定，不得松动：
  - `enableNodeOptionsEnvironmentVariable: false`（阻断外部经 `NODE_OPTIONS` 注入代码）；
  - `onlyLoadAppFromAsar: true`（强制应用代码仅从 `app.asar` 加载）；
  - `enableEmbeddedAsarIntegrityValidation: true`（启用嵌入式 ASAR 完整性校验）。
- **风险评估与缓解**：
  - 放开 `runAsNode` 意味着本机已有权启动 `snapword.exe` 的本地攻击者可通过 `ELECTRON_RUN_AS_NODE=1` 将可执行文件当作受签名 Node 运行时（Living-off-the-Land 风险），但不会扩大远程攻击面（渲染进程仍保持 `contextIsolation: true`、`sandbox: true`、严格 CSP 与禁止任意文件执行）。
  - 相比额外维护外部 `llama-server.exe` 下载、SHA-256 校验、本地回环端口鉴权与 Windows Job Object 孤儿进程清理，本期优先换取跨平台（Windows/macOS）统一架构、与 `@app/capture-service` 完全同构的 `utilityProcess` 治理模型以及原生 GBNF JSON Schema / KV 前缀复用能力。
- **决策回撤条件**：一旦上游 `node-llama-cpp` 正式提供跳过自检开关（如 `skipBinaryTest`）或在 `utilityProcess` 内不再依赖 `child_process.fork`，立即将 `electronFuses.runAsNode` 恢复为 `false`。

### 4. 预构建静态门禁（`scripts/verify-prebuild.ts`）

将上述边界与打包裁剪规则固化为机器门禁（`pnpm verify:prebuild`）：

1. `verifyLocalLlmServiceBoundary`：静态断言 `packages/local-llm-service/package.json` 入口为 `./dist/index.cjs`、声明 `node-llama-cpp` 依赖、零 `@app/main` / `electron` 声明或 import、相对路径不越界，且 `vite.config.ts` 保持 `node-llama-cpp` external 与单一产物 `index.cjs`。
2. `verifyLocalLlmPackagingRules`：静态断言 `@app/main` 依赖 `@app/local-llm-service`，`build/electron-builder.ts` 包含 `local-llm-service`、解包 `@node-llama-cpp`、显式排除 `*-cuda-ext`，且仅放开 `runAsNode: true` 并保持其余三项熔丝锁死。

## 后果（Consequences）

**收益**

- 端侧推理进程与取词服务（`@app/capture-service`）形成完全同构的 `utilityProcess` 隔离模型，原生崩溃与显存 OOM 彻底隔离在主进程之外。
- 通过显式排除 `*-cuda-ext` 与 `*-cuda`，避免安装包膨胀 340+ MB，同时借助 Vulkan（Windows）与 Metal（macOS）覆盖主流硬件加速并在异常时回退 CPU。
- 通过 `ILocalLlmBackend` 抽象与 `MockLocalLlmBackend` 自动降级，全仓单测与 CI 无需 GGUF 权重和宿主机 GPU 即可完整验证握手、流式分片、JSON Schema 透传与中止信号。
- 关键依赖方向与打包裁剪规则全部由 `pnpm verify:prebuild` 机械守卫，防止回归。

**代价与已接受的风险**

- 放开了 `electronFuses.runAsNode: true`（已记录上述安全边界与上游修复后的回撤条件）。
- 随包包含目标平台的 `node-llama-cpp` CPU / Vulkan（或 macOS Metal）预编译二进制，安装包体积相较纯云端版本增加约十余至三十余 MB（远低于含 CUDA 方案，且不含 GB 级 GGUF 模型权重）。
- 未来升级 Electron / Node 大版本时，需同步核验 `node-llama-cpp` 预编译 N-API 二进制兼容性。
