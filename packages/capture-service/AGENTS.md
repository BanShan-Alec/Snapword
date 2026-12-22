# @app/capture-service AGENTS.md — 取词服务包（Rust N-API 插件 + utilityProcess 守护进程）

> 全局红线与全仓任务路由见[根 AGENTS.md](../../AGENTS.md)。本文件为该包架构与日常开发规则的唯一真源；决策背景见 [ADR-0012](../../docs/adr/0012-capture-service-package.md)（取代 [ADR-0011](../../docs/adr/0011-native-addon-workspace-package.md) 的包边界部分）。

## 1. 职责与结构

`@app/capture-service` 是 Windows 取词服务的 workspace 包：**取词守护进程**（跑在 Electron `utilityProcess` 里的主循环）与**原生取词插件加载层**同属一包，**一个包 = 一个运行时产物 `dist/index.cjs`**。Rust 原生 crates（`uia-probe` / `dot-window` / `uia-probe-addon`）已统一迁出到纯原生工作区 `@app/native`（见 [packages/native/AGENTS.md](../native/AGENTS.md)）。

```text
packages/capture-service/
├── src/index.ts             # 唯一公开出口 + utilityProcess 自启入口（唯一入口 → dist/index.cjs）
├── src/service.ts           # CaptureService 守护进程：握手 / 心跳 / 配置 / 取词 / 圆点事件转发（含 dot_shown 异步通知）
├── src/native.ts            # 原生层深模块：INativeAddon 契约 + 真实/Mock 适配器 + loadNativeAddon + 圆点几何
├── scripts/copy-native.ts   # 从 @app/native/dist/uia-probe.node 落位到本包 dist/（缺产物仅告警）
├── tests/                   # TypeScript 契约单测（loadNativeAddon / 适配器 / 圆点几何）
├── vite.config.ts           # node24 / CJS 产物，external=electron，node: 内置外置
└── package.json             # main→dist/index.cjs，exports types→src/index.ts
```

## 2. 公开契约（`src/index.ts` 单一出口）

- **守护进程**：`CaptureService`、`CaptureServiceOptions`、`MessagePortLike`、`getParentPort()`、`runCaptureService(port?)`。
- **类型**：`INativeAddon`、`NativeProbeResult`、`NativeForegroundInfo`、`NativeDiagnoseResult`、`NativeDotEvent`、`MockSelectionOptions`、`LoadNativeAddonOptions`。
- **适配器**：`RealNativeAdapter`（包装真实 N-API binding）、`MockNativeAdapter`（无 Rust / 非 Windows / 测试环境降级，含 `triggerMockDotShown` / `triggerMockDotClick` 测试辅助）。
- **加载**：`loadNativeAddon(options?)`、`resolveNativeAddonCandidates()`。
- **圆点几何**：`calculateDotPosition` 与 `DOT_VISUAL_SIZE`/`DOT_HIT_SIZE`/`DOT_OFFSET`/`DOT_DEBOUNCE_MS`/`DOT_APPEAR_BUDGET_MS`。
- **Mock 选区**：`MockSelectionEmitter`。

主进程侧**不 import 本包任何值**，只按包名 `require.resolve('@app/capture-service')` 定位产物并 fork（见 `packages/main/src/modules/capture-supervisor.module.ts`）。单测与 `@app/main` 的集成测试从 `@app/capture-service` 导入上述契约。

## 3. 架构铁律

1. **一个包一个产物，入口唯一**：`vite.config.ts` 只允许一个入口（`src/index.ts` → `dist/index.cjs`）。**严禁**把入口拆成第二个入口/第二个产物与主进程同构建——多入口会让打包器把公共依赖折进先构建的那个 chunk，令子进程入口反向 require 到主进程 bootstrap 而崩溃（这正是 ADR-0012 要根治的事故形态）。
2. **禁止依赖 `@app/main`**：本包不得在 `package.json` 声明、也不得 import `@app/main`（含其内部模块），源码中的相对路径也不得越出本包边界。依赖方向只能是 `@app/main → @app/capture-service`，反向依赖会把主进程 bootstrap 重新拖进子进程。（门禁：`pnpm verify:prebuild` 的 `verifyCaptureServiceBoundary()`）
3. **子进程里没有 Electron**：`dist/index.cjs` 只允许 require Node 内置模块，`external` 仅 `electron` 一项且**实际不得出现**（构建产物里出现 `require("electron")` 即意味着有人把主进程模块引进了本包）。`process.parentPort` 一律经 `getParentPort()` 结构化读取，不引 electron 类型包。
4. **禁止新增桶文件**：`src/index.ts` 是对外出口（本地 import + 具名 `export {}` + 自启语句），不得引入 `export *`（Biome `noBarrelFile` / `noReExportAll` 为 error）。
5. **路径推导自包含**：所有 `.node` / ASAR 解包路径推导只在本包内（基于 `import.meta.dirname`/`__dirname`）；Cargo 构建与产物布局归 `@app/native`，本包只消费其 `dist/uia-probe.node`，**严禁**让主进程感知 `native/target`、`app.asar.unpacked` 等物理路径。
6. **默认构建零阻塞**：`pnpm build` 仅 `vite build` 的 TypeScript 层，**绝不**自动 `cargo build`；`scripts/copy-native.ts` 在缺失 `@app/native/dist/uia-probe.node` 时必须优雅跳过（返回 `false`）、不抛异常、不退出非 0。Rust 编译只走显式根命令 `pnpm native:build`（先构建 `@app/native` 再落位回本包）。
7. **降级安全**：`loadNativeAddon` 在测试环境（`VITEST`）、`SNAPWORD_NATIVE_MOCK=1`、非 `win32`、缺失有效 `.node` 时**必须**返回 `MockNativeAdapter` 且不抛未捕获异常。
8. **CJS 产物 + ESM 源码**：与 `main`/`preload` 同构，`vite build` 输出 `dist/index.cjs`；`package.json` 的 `main`/`exports.default` 指向 `dist/index.cjs`，`exports.types` 指向 `src/index.ts`。

## 4. 常用命令（包目录或根目录）

| 命令                                                 | 作用                                                                              |
| :--------------------------------------------------- | :-------------------------------------------------------------------------------- |
| `pnpm --filter @app/capture-service run build`       | 编译 TypeScript 层 + 落位 cargo 产物（无 Rust 时跳过，零阻塞）                    |
| `pnpm --filter @app/capture-service run typecheck`   | 本包 TypeScript 类型检查                                                          |
| `pnpm --filter @app/capture-service run test`        | 本包 Vitest 契约单测（根 `pnpm test` 亦覆盖 `packages/capture-service/tests/**`） |
| `pnpm native:build`（根）                            | 先构建 `@app/native` 再落位 `dist/uia-probe.node`（缺 Rust 优雅跳过）             |
| `pnpm --filter @app/native run native:build`         | 仅 Rust 编译 + 落位 `@app/native/dist/`                                           |
| `pnpm --filter @app/native run native:test`          | Rust `cargo test`（uia-probe / dot-window 全部原生断言）                          |
| `pnpm --filter @app/capture-service run copy:native` | 仅从 `@app/native/dist/` 同步 `uia-probe.node` 到本包 `dist/`（缺产物仅告警）     |

## 5. 打包、解包与定位

- `@app/main` 在 `dependencies` 声明 `@app/capture-service`，主进程 `vite.config.ts` 自动将其标为 external，运行时用 `require.resolve('@app/capture-service')` 解析到 `app.asar/node_modules/@app/capture-service/dist/index.cjs`（开发态走 workspace 链接，路径解析逻辑与打包态一致，无 fallback 分支）。
- `build/electron-builder.ts` 的 workspace 收集列表含 `capture-service`，本包 `dist/**`（含 `uia-probe.node`）随运行时依赖收入 asar。
- 既有 `asarUnpack: ['**/*.node']` 规则把 `uia-probe.node` 解包到 `app.asar.unpacked/node_modules/@app/capture-service/dist/`，`resolveNativeAddonCandidates` 显式覆盖该路径。
- 根 `package.json` 的 `dependencies` 仍严格仅含 `@app/main`（`pnpm verify:prebuild` 门禁），本包经主进程间接打包。

## 6. 构建顺序（硬约束）

`@app/capture-service` 必须先于 `@app/main` 构建：主进程启动时就要 fork 它的产物。顺序由根脚本编排（`scripts/build.ts`、`scripts/dev.ts`），**不得**让 `@app/main` 的 `build` 脚本去构建本包（否则 `pnpm -F @app/main build` 语义不可预测、且与并行构建产生竞态）。

## 7. 提交前门禁

`pnpm typecheck && pnpm lint && pnpm test && pnpm verify:prebuild`；改 Rust 时另跑 `pnpm --filter @app/native run native:test`；改产物布局后跑 `pnpm build:unpack` 确认打包态能解析并 fork 本包。
