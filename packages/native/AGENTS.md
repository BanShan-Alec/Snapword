# @app/native — 原生件工作区（Rust）

> 状态：**Cargo workspace 与全部四个 crates 已落地**（`uia-probe` / `dot-window` / `uia-probe-addon` / `snapword-bridge`）。
>
> 上游决策：[ADR-0014](../../docs/adr/0014-extension-and-page-translation.md) §2（原生件归属）· [`extension-bridge.md`](../../docs/contracts/extension-bridge.md)（B-13）。

## 1. 定位

**本包只装原生二进制，不装任何 TypeScript 运行时入口。** 所有 Rust crate 在此收敛为一个 Cargo workspace，产物统一落 `dist/`，由各消费包各自取用：

| crate                    | 产物                         | 消费方                                             |
| ------------------------ | ---------------------------- | -------------------------------------------------- |
| `crates/uia-probe`       | lib（Windows UIA 取词）      | `uia-probe-addon`                                  |
| `crates/dot-window`      | lib（Win32 分层圆点窗口）    | `uia-probe-addon`                                  |
| `crates/uia-probe-addon` | `uia-probe.node`（cdylib）   | `@app/capture-service`                             |
| `crates/snapword-bridge` | `snapword-bridge.exe`（bin） | 浏览器扩展（经 Native Messaging 被 Chromium 拉起） |

目录布局：

```text
packages/native/
├── Cargo.toml / Cargo.lock      # 单一 Cargo workspace 与锁文件
├── crates/
│   ├── uia-probe/               # UIA 选区探测 lib
│   ├── dot-window/              # 圆点宿主窗口 lib
│   ├── uia-probe-addon/         # N-API cdylib（uia-probe.node）
│   └── snapword-bridge/         # stdio 帧 ↔ 主进程命名管道透传薄二进制（bin）
├── scripts/copy-native.mjs      # cargo 产物落位到 dist/（缺产物仅告警）
├── dist/                        # 统一产物目录（不入库）
└── package.json                 # 仅挂 cargo 构建脚本，无 main/exports/依赖
```

## 2. 与 ADR-0011 / ADR-0012 的关系（必须知道）

[ADR-0011](<../../docs/adr/0011-native-addon-workspace-package.md>) 曾建立 `@app/native` 包，[ADR-0012](../../docs/adr/0012-capture-service-package.md) 又将其**包边界**废除，理由是当年该包同时装着「取词 utilityProcess 的 TS 入口」与「原生插件」两个运行时产物，导致打包器按构建图折叠共享模块、取词子进程反向 `require('./index.cjs')` 崩溃；由此确立「**一个包 = 一个运行时产物 = 一条依赖方向**」。

本次以 L2 形态恢复 `@app/native`，**不违反那条规矩**：本包只产原生二进制、没有 TS 运行时入口，因此不存在构建图折叠。这是对 ADR-0011/0012 包边界结论的**部分回退**，已在 ADR-0014 §2 写明。

若将来有人想往本包塞 TS 入口（例如"顺手把 bridge 的启动逻辑也放这里"），**必须先回写 ADR-0014**——那会重新制造 0012 要解决的失效模式。

## 3. 包级硬红线

1. **不得出现任何 TypeScript 运行时入口**：无 `main` / `exports` 指向可执行语义的入口；`package.json` 只用于挂 cargo 构建脚本。
2. **不得携带 Node 依赖**：这是原生包，不需要 `@app/shared`。
3. **产物一律落 `dist/`**，不得让消费方去 `crates/*/target` 里翻文件。
4. **不得让 `uia-probe.node` 与 `snapword-bridge.exe` 共用落位路径规则**：前者随 asar 解包（`**/*.node`），后者**必须**在 asar 之外且路径稳定（见 §4）。
5. **默认构建不跑 cargo**：`pnpm build` 不得依赖 Rust 工具链；缺产物时消费方回落（`capture-service` 回 Mock，扩展报"桥接不可用"）。

## 4. 产物落位

| 产物                  | 落位                                                  | 理由                                                                                                                                                            |
| --------------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `uia-probe.node`      | 由 `capture-service` 复制进自己的 `dist/`             | 沿用现有 `copy-native.ts`，`**/*.node` 解包                                                                                                                     |
| `snapword-bridge.exe` | **`%LOCALAPPDATA%\Snapword\bin\snapword-bridge.exe`** | 原生宿主 manifest 的 `path` 必须是绝对路径；`portable` 分发每次运行的应用目录都可能变，只有固定用户目录在安装版与便携版之间通用，且 OTA 更新后无需重写 manifest |

桥接二进制的复制由主进程启动时的自注册流程完成（内容不一致即覆盖），不依赖安装器。

## 5. 构建与验证

- `pnpm --filter @app/native run native:build`（`cargo build --release --manifest-path Cargo.toml` + `scripts/copy-native.mjs` 落位到 `dist/`）。
- 根 `pnpm native:build`：先构建 `@app/native`，再把 `dist/uia-probe.node` 落位进 `@app/capture-service/dist/`。
- 单元测试在 crate 内：`pnpm --filter @app/native run native:test`（`cargo test --manifest-path Cargo.toml`，覆盖 `snapword-bridge` 封帧/半帧多帧透传/管道不可达回写 `BRIDGE_APP_NOT_RUNNING`/双工转发与断连传播）。
- **CI 不安装 Rust、不跑 cargo**（与现状一致）；接进流水线需单独立项并同时更新本文件与 `.github/`。
- 预构建静态门禁（`pnpm verify:prebuild`）校验：本包不得声明 `main`/`exports` 等 TS 运行时入口与 Node 依赖，且 `@app/capture-service/native` 不得复活。

## 6. 落地清单

- [x] `Cargo.toml`（workspace）+ `Cargo.lock` + `crates/{uia-probe,dot-window,uia-probe-addon}`
- [x] 从 `@app/capture-service` 迁出 `native/` 并同步 `copy-native.ts` 与根 `native:build`
- [x] `snapword-bridge`（stdio JSON ↔ 命名管道；macOS 预留 Unix domain socket；stdout 仅写帧、诊断走 stderr）
- [x] 落位脚本（`.node` 回消费包 / `.exe` 落 `dist/` 供主进程固定用户目录同步）
- [ ] 主进程启动幂等落位与 Native Messaging 自注册（见 `@app/main`）
- [ ] 卸载清理（注册表项与 `bin/` 目录）
