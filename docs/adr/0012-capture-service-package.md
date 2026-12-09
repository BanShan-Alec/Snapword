# ADR-0012：取词服务收敛为独立 `@app/capture-service` 包（一包一产物）

- 状态：已接受
- 日期：2026-12-09
- 取代：ADR-0011（`@app/native` workspace 包的**包边界部分**；其「消除跨目录拷贝」「主进程只消费公开契约」的理由继续成立）
- 相关：`packages/capture-service/`（`src/index.ts` 入口 + `src/service.ts` 守护进程 + `src/native.ts` 原生层 + `native/` Rust 工作区）、`packages/main/src/modules/capture-supervisor.module.ts`、`packages/main/vite.config.ts`、`packages/main/package.json`、`build/electron-builder.ts`、`scripts/build.ts`、`scripts/dev.ts`、根 `package.json`、`packages/capture-service/AGENTS.md`、[Issue #58](https://github.com/BanShan-Alec/Snapword/issues/58)

## 背景

ADR-0011 之后，取词子进程（`capture-service`）作为**主进程包的第二个构建入口**存在：`packages/main` 用 `vite.shared.config.ts` 工厂分别构建 `index`（Electron 主进程）与 `capture-service`（utilityProcess），产物同落 `packages/main/dist/`。

这种「一个包、两个运行时产物」的形态有一个隐蔽失效模式：**打包器按构建图而非按语义分配共享模块**。一旦两个入口被合并进一次多入口构建，rolldown 会把 `zod` / `@app/shared` 契约模块及其运行时 helper 折进先构建的 `index` chunk，令 `capture-service.cjs` 反向 `require('./index.cjs')`——于是取词子进程在 utilityProcess 里执行整段主进程 bootstrap（`app.whenReady`、`UpdaterService` 等）并崩溃。

当时的对策是「分两次单入口构建 + 一道产物字节守卫（`assertCaptureBundleSelfContained()`）」。这道守卫拦得住症状，却拦不住根因：耦合依然存在，只是因为两次构建恰好没共享 chunk 而暂时不发作；守卫本身也要维护别人包里的产物路径。

## 决策

按「**一个包 = 一个运行时产物 = 一条依赖方向**」重构：

1. **取词守护进程下沉到原生包，包改名 `@app/native` → `@app/capture-service`**：`packages/native/` → `packages/capture-service/`，`capture-service.ts` 从 `packages/main/src/capture/` 迁入为 `src/service.ts`，`packages/native/src/index.ts` 改为 `src/native.ts`（原生层），新的 `src/index.ts` 是**唯一入口**：对外出口 + utilityProcess 自启（`getParentPort()` 存在即 `runCaptureService()`）。
2. **主进程只按包名解析、不 import**：`capture-supervisor.module.ts` 的 `resolveServicePath()` 改为 `createRequire(__filename).resolve('@app/capture-service')`，删除原有三级 fallback（兄弟目录 / `app.asar/node_modules/@app/main/dist` / `app.asar/dist`）。解析失败只记日志并按 fork 失败降级，不让主进程崩溃。
3. **主进程回到单入口构建**：删除 `vite.capture.config.ts` 与 `vite.shared.config.ts`，`packages/main/vite.config.ts` 恢复为单入口（`dist/index.cjs`），`emptyOutDir` 恢复为 `true`；`build` 脚本恢复为 `vite build`。
4. **构建顺序由根脚本编排**：`scripts/build.ts` / `scripts/dev.ts` 负责「先 `@app/capture-service`、再 `main`」；各包 `build` 只构建自己（`@app/main` 的 build 不代建其它包）。
5. **删除产物字节守卫**：跨包后「共享模块折叠」在结构上不可能——两边不再共享任何被内联的模块，主进程的构建图里根本没有取词子进程。守卫失去拦截对象，故随构建形态一并删除。
6. **契约继续复用 `@app/shared/schemas/capture`**：不拆出独立契约包（那会引入第三个包与第三条构建边，收益不抵成本）。
7. **打包收集名单**：`build/electron-builder.ts` 的 `getListOfFilesFromEachWorkspace` 名单 `native` → `capture-service`，产物仍按 `dist/**` 收进 asar、`**/*.node` 解包。

## 后果

**收益**

- 事故形态被结构性消除：主进程与取词子进程之间不存在共享构建图，无法再出现「子进程 require 主进程 bootstrap」。
- 认知负担下降：`packages/main/dist/` 只有 `index.cjs`；「哪个产物属于哪个包」不再需要解释；`vite.shared.config.ts` 的工厂、`cleanMainDist()`、「先清空再逐入口追加」这类补丁式心智全部消失。
- 路径解析逻辑 dev / packaged 完全一致（都走 node_modules → asar），不再有「开发态用兄弟目录、打包态用 asar 路径」的分叉。
- 打包态已验证：`createRequire(__filename).resolve('@app/capture-service')` 在 `onlyLoadAppFromAsar` + `enableEmbeddedAsarIntegrityValidation` 下解析为 `resources/app.asar/node_modules/@app/capture-service/dist/index.cjs`，子进程握手 ready（`pnpm build:unpack` + 日志核对）。

**代价与已接受的风险**

- 包数量不变（仍是 6 个业务包），但 `@app/capture-service` 同时承载 Rust 与 TypeScript 两套构建，包内复杂度上升——由「默认构建不跑 cargo、缺失产物回落 Mock」隔离，CI 零阻塞。
- **产物字节守卫被「依赖方向静态门禁」替代**：`pnpm verify:prebuild` 的 `verifyCaptureServiceBoundary()` 断言 `packages/capture-service/package.json` 的 `dependencies`/`devDependencies`/`peerDependencies` 均不含 `@app/main`，且 `src/**` 既不 import `@app/main`、相对路径也不越出本包边界（相对路径 import 无需声明依赖，是「未声明即被 pnpm 拦住」这一前提的唯一漏洞，必须显式覆盖）。残留缺口：门禁不检查 `dist` 产物内容本身，因此「已合规的 import 被间接传递进来」这类情况仍只能靠评审；作为交换，门禁与产物格式解耦，不再因为打包器改 chunk 命名而误报。
- 构建顺序成为显式约束（先 capture-service 后 main），由根脚本承担；单独执行 `pnpm -F @app/main build` 后直接运行 dev 可能用到旧产物。
