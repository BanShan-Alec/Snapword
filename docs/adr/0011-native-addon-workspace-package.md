# ADR-0011：将 Windows 原生取词插件升级为独立 `@app/native` workspace 包

- 状态：部分被取代（包边界部分由 [ADR-0012](0012-capture-service-package.md) 取代；「消除跨目录拷贝」「主进程只消费公开契约」的理由继续成立）
- 日期：2026-12-08
- 相关：`packages/native/`（`native/` Rust 工作区 + `src/index.ts` 深模块）、`packages/main/src/capture/capture-service.ts`、`packages/main/package.json`、`build/electron-builder.ts`、根 `package.json`、`packages/native/AGENTS.md`、[Issue #58](https://github.com/BanShan-Alec/Snapword/issues/58)

## 背景

Windows 原生取词插件包含两部分能力：Rust N-API 工作区（`uia-probe` 选 UIA 选区探测、`dot-window` 原生小圆点宿主窗口）与其 TypeScript 适配层（`INativeAddon` 契约、`RealNativeAdapter`、`MockNativeAdapter`、`loadNativeAddon`、`.node` 候选路径探测、圆点几何计算与 Mock 选区发射器）。

改造前，这同一项能力被割裂在三处：

1. **源码游离在外**：Rust 工作区位于仓库根的 `native/` 目录，不在 pnpm workspace 边界内，脱离全仓包结构与文档规范。
2. **适配层散落主进程**：TypeScript 契约、真实/降级适配器、路径探测逻辑分别位于 `packages/main/src/capture/{native-addon,dot-geometry,mock-selection-emitter}.ts`，主进程不得不感知 Cargo 输出布局（`native/target/{release,debug}`）与 ASAR 解包路径（`app.asar.unpacked/...`）。
3. **跨目录搬运脚本**：根 `scripts/copy-native.ts` 被主进程构建脚本 `packages/main` 的 `build` 命令串联，手动把编译出的 DLL 拷入 `packages/main/dist/native/uia-probe.node`。这条隐式链路是打包运行失败的常见隐患（路径搬运错位、调试态/发布态不一致）。

## 决策

将原生取词插件收敛为一个自包含的一等 pnpm workspace 包 **`@app/native`**（位于 `packages/native/`），作为 `@app/main` 的标准运行时依赖：

1. **单包深模块，边界内聚**：`@app/native` 同时拥有：
   - Rust Cargo 工作区 `packages/native/native/`（含 `uia-probe`、`dot-window` 两个子 crate 与 `Cargo.toml`/`Cargo.lock`/`build.rs`）；
   - 编译产物 `dist/uia-probe.node`；
   - TypeScript 契约（`INativeAddon` 及 `NativeProbeResult`/`NativeForegroundInfo`/`NativeDiagnoseResult`/`NativeDotEvent`）、`RealNativeAdapter`、`MockNativeAdapter`、`MockSelectionEmitter`、圆点几何常量与 `calculateDotPosition`、`loadNativeAddon`/`resolveNativeAddonCandidates` 入口，全部经 `packages/native/src/index.ts` 作为唯一公开出口导出。
2. **运行时依赖与打包**：`@app/main` 在 `dependencies` 声明 `@app/native`（而非 devDependencies）。主进程 `vite.config.ts` 的 `external = ['electron', ...runtimeDependencies]` 自动把 `@app/native` 标为 external，避免把原生加载器错误内联进主进程单文件束。`build/electron-builder.ts` 的 workspace 文件收集列表加入 `native`，使 `@app/native` 的 `dist/**`（含 `uia-probe.node`）随运行时依赖自动收入 asar，并沿用既有 `asarUnpack: ['**/*.node']` 规则解包到 `app.asar.unpacked/node_modules/@app/native/dist/uia-probe.node`。
3. **移除跨目录拷贝脚本**：删除根 `scripts/copy-native.ts` 与 `packages/main` 构建命令中的拷贝钩子；产物落位收口为 `@app/native` 自有的 `scripts/copy-native.ts`（`cargo` 产物 `uia_probe_addon.dll` → `dist/uia-probe.node`），由包的 `build`/`native:build` 流程调用。`resolveNativeAddonCandidates` 仅相对本包 `__dirname` 推导候选路径（`dist/uia-probe.node`、`app.asar.unpacked/node_modules/@app/native/dist/...`、开发态 `native/target/{release,debug}/...`），主进程不再感知任何物理路径。
4. **无 Rust 环境零阻塞**：全仓默认构建（`pnpm build` = `pnpm -r run build`）只编译 `@app/native` 的 TypeScript 包装层（`vite build`，不改动 Rust），`copy-native.ts` 在缺失 `.node` 时仅告警返回、绝不失败；`loadNativeAddon` 在测试环境、`SNAPWORD_NATIVE_MOCK=1`、非 `win32` 或缺失二进制时透明回落 `MockNativeAdapter`。Rust 编译保留为显式命令（根 `pnpm native:build` → `@app/native` 的 `native:build`，及 Windows 发版步骤）。
5. **保持包构建规范**：ESM 源码 + CJS 产物（`dist/index.cjs`），与 `main`/`preload` 同构；`src/index.ts` 为单文件深模块实现，不新增纯重导出桶文件。

## 后果

- **主进程解耦**：`packages/main/src/capture/` 仅保留 `capture-service.ts`（消费 `@app/native` 契约），删除 `native-addon.ts`/`dot-geometry.ts`/`mock-selection-emitter.ts`；`capture-service` 与相关单测均改为从 `@app/native` 导入。
- **根目录依赖红线不破**：根 `package.json` 的 `dependencies` 依旧仅含 `@app/main`（`verify:prebuild` 门禁通过）；`@app/native` 作为 `@app/main` 的依赖被间接打包。
- **打包形态一致**：安装版 / 便携版 / 目录解包版均从 `app.asar.unpacked/node_modules/@app/native/dist/uia-probe.node` 加载；`resolveNativeAddonCandidates` 显式包含该解包路径，兼容 Electron 对 asar 内 `.node` 的读取重定向。
- **构建链单一**：不再存在主进程构建后跨目录搬运的隐式步骤；`pnpm native:build` 成为唯一 Rust 编译入口。
- **文档同步**：新增本 ADR 与 `packages/native/AGENTS.md`；根 `AGENTS.md` 包索引、根 `README.md` 架构树、`packages/main/AGENTS.md` 同步更新。构建忽略规则沿用既有 `dist/`、`**/target/` 覆盖。

## 备选方案

- **根目录独立目录（维持现状）**：改动面最小，但原生能力继续游离 workspace 边界，主进程仍耦合 Cargo 布局与解包路径，跨目录拷贝脚本隐患不消除。
- **主进程内部子目录（`packages/main/src/native/` 或 `packages/main/native/`）**：能让 Rust 与适配层靠近消费方，但把「重型 Cargo 工作区 + 二进制产物」塞进主进程包会污染主进程构建边界、拖慢主进程包构建，且主进程包 `files`/打包规则需为 Rust 产物特判，职责不清。
- **独立混合包 `@app/native`（采纳）**：源码、契约、适配器、加载逻辑与二进制产物同属一包、单一出口，主进程只消费契约；代价是包内需同时承载 Rust 与 TypeScript 两套构建，但通过「默认构建不跑 cargo、缺失产物回落 Mock」将复杂度隔离在包内，换取清晰边界与零阻塞 CI。

## 关键取舍

选择「独立混合包」而非「主进程内子目录」，核心原因是**包边界即契约边界**：把 `.node` 路径探测、Cargo 布局与 ASAR 解包细节全部封在 `@app/native` 内部，主进程只依赖 `INativeAddon` 深模块接口，未来替换原生实现（改写 Rust / 换绑定方式）不影响主进程。
