# @app/native AGENTS.md — 原生取词插件包（Rust N-API + TypeScript 深模块）

> 全局红线与全仓任务路由见[根 AGENTS.md](../../AGENTS.md)。本文件为该包架构与日常开发规则的唯一真源；决策背景见 [ADR-0011](../../docs/adr/0011-native-addon-workspace-package.md)。

## 1. 职责与结构

`@app/native` 是 Windows 原生取词插件的自包含一等 workspace 包：Rust 工作区、`.node` 二进制品、TypeScript 契约、真实/降级适配器与加载入口全部内聚于此，`@app/main` 仅通过本包公开出口消费契约，不再感知任何物理路径或 Cargo 布局。

```text
packages/native/
├── native/                  # Rust Cargo 工作区（uia-probe 选区探测 / dot-window 圆点宿主窗口）
│   ├── Cargo.toml · Cargo.lock · build.rs
│   ├── uia-probe/           # UIA 选区探测 crate
│   └── dot-window/          # 原生小圆点窗口 crate
├── src/index.ts             # 唯一公开出口（深模块：契约 + 适配器 + 加载器 + 圆点几何）
├── scripts/copy-native.ts   # cargo 产物 uia_probe_addon.dll → dist/uia-probe.node（缺产物仅告警）
├── tests/                   # TypeScript 契约单测（loadNativeAddon / 适配器 / 圆点几何）
├── vite.config.ts           # node24 / CJS 产物，external=electron，node: 内置外置
└── package.json             # main→dist/index.cjs，exports types→src/index.ts
```

## 2. 公开契约（`src/index.ts` 单一出口）

- **类型**：`INativeAddon`、`NativeProbeResult`、`NativeForegroundInfo`、`NativeDiagnoseResult`、`NativeDotEvent`、`MockSelectionOptions`、`LoadNativeAddonOptions`。
- **适配器**：`RealNativeAdapter`（包装真实 N-API binding）、`MockNativeAdapter`（无 Rust / 非 Windows / 测试环境降级，含 `triggerMockDotClick` 测试辅助）。
- **加载**：`loadNativeAddon(options?)`、`resolveNativeAddonCandidates()`。
- **圆点几何**：`calculateDotPosition` 与 `DOT_VISUAL_SIZE`/`DOT_HIT_SIZE`/`DOT_OFFSET`/`DOT_DEBOUNCE_MS`/`DOT_APPEAR_BUDGET_MS`。
- **Mock 选区**：`MockSelectionEmitter`。

主进程侧（`packages/main/src/capture/capture-service.ts`）只允许 `import { ... } from '@app/native'`。

## 3. 架构铁律

1. **禁止新增桶文件**：`src/index.ts` 是单文件实现（内含契约/适配器/加载器/几何），不是重导出桶文件；不得再拆出只做 `export *` / 重导出的 `index.ts`（Biome `noBarrelFile` / `noReExportAll` 为 error）。
2. **路径推导自包含**：所有 `.node` / Cargo 布局 / ASAR 解包路径推导只在本包内（基于 `import.meta.dirname`/`__dirname`），**严禁**让主进程感知 `native/target`、`app.asar.unpacked` 等物理路径。
3. **默认构建零阻塞**：`pnpm build` 仅 `vite build` 的 TypeScript 包装层，**绝不**自动 `cargo build`；`scripts/copy-native.ts` 在缺失 cargo 产物时必须优雅跳过（返回 `false`）、不抛异常、不退出非 0。Rust 编译只走显式 `native:build`。
4. **降级安全**：`loadNativeAddon` 在测试环境（`VITEST`）、`SNAPWORD_NATIVE_MOCK=1`、非 `win32`、缺失有效 `.node` 时**必须**返回 `MockNativeAdapter` 且不抛未捕获异常。
5. **CJS 产物 + ESM 源码**：与 `main`/`preload` 同构，`vite build` 输出 `dist/index.cjs`；`package.json` 的 `main`/`exports.default` 指向 `dist/index.cjs`，`exports.types` 指向 `src/index.ts`。

## 4. 常用命令（包目录或根目录）

| 命令                                        | 作用                                                                     |
| :------------------------------------------ | :----------------------------------------------------------------------- |
| `pnpm --filter @app/native run build`       | 编译 TypeScript 包装层 + 落位 cargo 产物（无 Rust 时跳过，零阻塞）       |
| `pnpm --filter @app/native run typecheck`   | 本包 TypeScript 类型检查                                                 |
| `pnpm --filter @app/native run test`        | 本包 Vitest 契约单测（根 `pnpm test` 亦覆盖 `packages/native/tests/**`） |
| `pnpm native:build`（根）                   | 显式 Rust 编译（`cargo build --release`）+ 落位 `dist/uia-probe.node`    |
| `pnpm --filter @app/native run native:test` | Rust `cargo test`（uia-probe / dot-window 全部原生断言）                 |

## 5. 打包与解包

- `@app/main` 在 `dependencies` 声明 `@app/native`，主进程 `vite.config.ts` 自动将其标为 external。
- `build/electron-builder.ts` 的 workspace 收集列表含 `native`，`@app/native` 的 `dist/**`（含 `uia-probe.node`）随运行时依赖收入 asar。
- 既有 `asarUnpack: ['**/*.node']` 规则把 `uia-probe.node` 解包到 `app.asar.unpacked/node_modules/@app/native/dist/`，`resolveNativeAddonCandidates` 显式覆盖该路径。
- 根 `package.json` 的 `dependencies` 仍严格仅含 `@app/main`（`pnpm verify:prebuild` 门禁），`@app/native` 经主进程间接打包。

## 6. 提交前门禁

`pnpm typecheck && pnpm lint && pnpm test && pnpm verify:prebuild`；改 Rust 时另跑 `pnpm --filter @app/native run native:test`。
