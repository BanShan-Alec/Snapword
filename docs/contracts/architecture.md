# Snapword 技术架构契约 v1.3（B-01，utilityProcess + Native Addon + 端侧推理服务）

> 文档状态：**已定稿，可直接据此搭工程骨架**
> 变更：v1.3（2026-12-14）纳入独立端侧推理子进程 `@app/local-llm-service`（Electron `utilityProcess` + `node-llama-cpp`）、`%APPDATA%/Snapword/local-models/` 按需权重目录、打包期排除 `*-cuda-ext` / `*-cuda` 裁剪策略与 `electronFuses.runAsNode: true` 熔丝取舍。详见 `docs/adr/0017-local-llm-utility-process-runtime.md`。
> 变更：v1.2（2026-11-04）数据库访问改为 **Drizzle ORM + Node 内置 `node:sqlite`**；删除改为软删除 + 墓碑；同步（v1.1）预留每设备快照。详见 `docs/adr/0003-use-drizzle-orm.md`。
> 变更：v1.1 按 2026-11-03 决策，从「独立 Rust exe + 命名管道」改为 **Electron `utilityProcess` + Node 原生插件**。
> 适用范围：Windows 10 1809+ / Windows 11 x64；Chrome / Edge 138+
> 上游依据：`docs/specs/PRD.md` v3.0（功能需求与交互摘要）、`docs/specs/interaction-spec-v2.md`（交互需求条目、时序与状态）
> 下游契约：`docs/contracts/ipc-contract.md`（B-02）、`docs/contracts/data-model.md`（B-03）、`docs/contracts/prompt-contract.md`（B-04）
> 本契约解决：进程拓扑、职责边界、Native Addon 拆分、线程模型、启动/退出顺序、崩溃恢复、窗口与数据所有权、安全边界。

---

## 1. 架构结论

采用 **Electron 主进程 + 两个渲染窗口 + 两个独立 `utilityProcess`（取词服务 / 端侧推理服务）+ 原生插件层**：

| 进程/模块    | 形态                     | 语言/运行时                                            | 核心职责                                                                                                        |
| ------------ | ------------------------ | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| 主进程       | `snapword.exe`           | Electron / Node.js                                     | 生命周期、托盘、热键、卡片/主窗口、配置、SQLite、翻译请求、历史、TTS、端侧模型下载与双 utilityProcess 守护      |
| 渲染进程 ×2  | 同 `snapword.exe`        | Chromium / TypeScript                                  | 卡片 UI、主窗口 UI；sandbox，不接触 Node/文件/Key                                                               |
| 取词服务     | `utilityProcess`（Node） | Node.js（`@app/capture-service`）                      | 加载 Native Addon、消息路由、生命周期、错误上报                                                                 |
| Native Addon | `uia-probe.node`         | Rust / napi-rs                                         | 全局鼠标钩子、UIA 取词、选区坐标、原生圆点、前台窗口事件                                                        |
| 端侧推理服务 | `utilityProcess`（Node） | Node.js + `node-llama-cpp`（`@app/local-llm-service`） | 按需启动、单模型上下文、固定系统提示词 KV 前缀复用、GBNF JSON Schema 约束与流式英译中推理；与主进程完全崩溃隔离 |

**为什么选 B（utilityProcess + addon）而不是 A（主进程内 addon）或 C（独立 exe）**：

- 相对 A：UIA/COM 或 Vulkan/Metal/GGUF 推理崩溃只杀对应 `utilityProcess`，主进程可自动重启或降级（如 GPU→CPU）；主窗口、托盘、历史与取词/翻译页继续可用。
- 相对 C：不需要单独 exe、命名管道、独立签名；复用 Electron 的 `utilityProcess` 生命周期与 MessagePort，打包/调试更简单（端侧推理独立包、打包裁剪与 `runAsNode` 熔丝取舍见 [ADR-0017](../adr/0017-local-llm-utility-process-runtime.md)）。
- 代价：Native Addon 与 `node-llama-cpp` 绑定原生 ABI；utilityProcess 是 Node，Key/网络隔离需靠代码边界与构建门禁约束；需要自己实现 utility 守护与消息协议。

> **关键边界**：API Key 只在主进程；取词服务与端侧推理服务均不接收云端 API Key，也不发起外网请求（端侧模型权重下载与 SHA-256 校验全部归主进程完成）。取词服务只加载 addon 和 `parentPort`，端侧推理服务只通过动态 ESM 加载外置 `node-llama-cpp` 并只读消费已校验的本地 GGUF 权重。

---

## 2. 进程拓扑

```mermaid
flowchart LR
  subgraph ElectronApp["snapword.exe（单实例）"]
    MAIN["主进程<br/>生命周期 / 托盘 / 热键<br/>配置 / DB / 翻译 / 历史 / 模型下载"]
    CARD["渲染进程：翻译卡片<br/>440×320 固定视口"]
    WIN["渲染进程：主窗口<br/>翻译 / 生词本 / 设置 / Ctrl+P 面板"]
    UTIL["utilityProcess：取词服务<br/>@app/capture-service<br/>Node 事件循环 + 消息路由"]
    ADDON["uia-probe.node<br/>Rust napi-rs<br/>UIA / 钩子 / 圆点"]
    LOCAL["utilityProcess：端侧推理服务<br/>@app/local-llm-service（按需启动）<br/>node-llama-cpp / Vulkan·Metal·CPU"]
  end

  OS["Windows<br/>前台窗口 / UIA provider / 屏幕"]
  API["用户配置的云端模型接口 / 模型镜像源"]
  FS[("config.json<br/>secrets.json<br/>vocab.db<br/>logs/<br/>local-models/")]
  TRAY["系统托盘"]

  MAIN <-->|"MessagePort（B-02）"| UTIL
  UTIL <-->|"napi 调用/回调"| ADDON
  MAIN <-->|"MessagePort（local-llm 协议）"| LOCAL
  LOCAL -.->|"只读本地 GGUF 权重"| FS
  MAIN <-->|"Electron IPC（contextBridge）"| CARD
  MAIN <-->|"Electron IPC（contextBridge）"| WIN
  ADDON -->|"WH_MOUSE_LL / UIA / Win32"| OS
  MAIN -->|"HTTPS：Base URL / ModelScope·HF"| API
  MAIN <--> FS
  MAIN <--> TRAY
```

### 2.1 部署形态

```
安装目录/
├── snapword.exe                 # Electron 主程序（Fuses：仅 runAsNode=true，其余三项锁死，见 ADR-0017）
├── resources/
│   ├── app.asar                 # 主进程 / preload / 渲染资源 / @app/capture-service / @app/local-llm-service
│   ├── app.asar.unpacked/
│   │   └── node_modules/
│   │       ├── @app/capture-service/dist/
│   │       │   └── uia-probe.node       # @app/capture-service 原生插件（Rust napi-rs）
│   │       ├── node-llama-cpp/          # 端侧推理外置 ESM 包（保原始目录结构）
│   │       └── @node-llama-cpp/         # 目标平台 CPU + Vulkan / Metal 预编译二进制（已排除 *-cuda-ext 与 *-cuda）
│   ├── native/
│   │   └── snapword-bridge.exe          # @app/native 扩展桥接薄二进制（extraResources，非 asar；缺 Rust 时缺省）
│   ├── dict/                            # 本地只读词典 SQLite
│   └── drizzle/                 # Drizzle 迁移（migrate() 运行时读盘）
│       └── 20261104120000_init/
│           ├── migration.sql
│           └── snapshot.json
└── ...
%APPDATA%/Snapword/
├── config.json                  # 设备本地配置（含服务商池与场景指派，不含密钥）
├── secrets.json                 # API Key / 设备机密（safeStorage 密文，ADR-0007）
├── vocab.db                     # SQLite（生词本 + 术语表 + 翻译角色 + 历史 + 可同步设置）
├── local-models/                # 端侧模型本地存储目录（仅本机，绝不进入安装包、备份与云同步）
│   └── models/
│       ├── manifest.json        # 已安装端侧模型元数据清单（modelId / fileName / sizeBytes / sha256）
│       ├── Qwen3.5-*.gguf       # 按需下载并经 SHA-256 校验通过的 GGUF 权重（端侧子进程只读）
│       └── *.part               # 下载期断点续传临时文件（校验通过后原子 rename，失败自动清理）
├── logs/                        # 脱敏日志，保留 7 天
└── temp/                        # 云 TTS 临时音频，退出清理
```

`uia-probe.node` 必须放在 `asar.unpacked`（作为运行时依赖 `@app/capture-service` 随包收入，经 `**/*.node` 规则解包到 `app.asar.unpacked/node_modules/@app/capture-service/dist/uia-probe.node`）；取词 utilityProcess 通过 `@app/capture-service` 导出入口加载，**禁止**从用户可写目录或 PATH 加载同名插件。

`@app/local-llm-service` 遵循同一「一包一产物、一条依赖方向」约束（详见 [ADR-0017](../adr/0017-local-llm-utility-process-runtime.md)）：主进程运行时只按包名 `createRequire(__filename).resolve('@app/local-llm-service')` 定位 `app.asar/node_modules/@app/local-llm-service/dist/index.cjs` 并按需经 `utilityProcess.fork` 启动；`node-llama-cpp` 与 `@node-llama-cpp/**` 保持 external 并解包至 `app.asar.unpacked`，打包规则显式排除百 MB 级的 `@node-llama-cpp/*-cuda-ext/**` 与 `@node-llama-cpp/*-cuda/**`（Windows 统一走 Vulkan / CPU、macOS 走 Metal / CPU），GGUF 权重始终排除在安装包之外。Electron Fuses 为兼容 `node-llama-cpp` 在 `utilityProcess` 内二进制自检回落 `child_process.fork` 的现状，仅放开 `runAsNode: true`，同时保持 `enableNodeOptionsEnvironmentVariable: false`、`onlyLoadAppFromAsar: true`、`enableEmbeddedAsarIntegrityValidation: true` 三项安全基线锁死（安全取舍、门禁守卫与回撤条件详见 [ADR-0017](../adr/0017-local-llm-utility-process-runtime.md)）。

`drizzle/` 随包分发（建议 `extraResources`）；开发期用 `app.getAppPath()` 定位，打包后用 `process.resourcesPath`。`migrate()` 用 `fs` 读盘，不读 snapshot，但 journal 在 v1 RC 中已取消，整个目录都要在。

---

## 3. 职责边界

| 能力                        | 取词服务（utilityProcess）     | Native Addon   | 端侧推理服务（utilityProcess）     | 主进程                             | 渲染进程         |
| --------------------------- | ------------------------------ | -------------- | ---------------------------------- | ---------------------------------- | ---------------- |
| 全局鼠标钩子 / UIA 取词     | 调用 addon                     | **拥有**       | 不接触                             | 不接触                             | 不接触           |
| 原生圆点窗口                | 调用 addon（上报 `dot_shown`） | **拥有**       | 不接触                             | 下发 `hide_dot` / 消费 `dot_shown` | 不接触           |
| 前台窗口 / 全屏检测         | 路由事件                       | **拥有**       | 不接触                             | 消费事件                           | 不接触           |
| 翻译请求编排 / 云端流式解析 | 不做                           | 不做           | 不做                               | **拥有**                           | 只渲染           |
| 端侧 GGUF 推理 / KV / GBNF  | 不做                           | 不做           | **拥有**（按需启动、单模型上下文） | 通过监督器调度与中止               | 只渲染状态与结果 |
| 端侧模型下载 / 校验 / 删档  | 不接触                         | 不接触         | **只读**已校验权重，不触网         | **拥有**（`local-models/`）        | 发起与看进度     |
| API Key / Base URL          | **不可见**                     | **不可见**     | **不可见**                         | **拥有**（safeStorage）            | **不可见**       |
| 配置持久化                  | 只接收快照                     | 只接收配置     | 不接触                             | **拥有**                           | 只提交变更       |
| SQLite / 生词本 / 术语表    | 不接触                         | 不接触         | 不接触                             | **拥有**                           | 通过 IPC 查询    |
| 翻译历史（500 条，SQLite）  | 不接触                         | 不接触         | 不接触                             | **拥有**                           | 通过 IPC 查询    |
| 卡片窗口 / 主窗口           | 不接触                         | 不接触         | 不接触                             | **拥有**                           | 渲染内容         |
| 托盘 / 热键 / 单实例        | 不接触                         | 不接触         | 不接触                             | **拥有**                           | 不接触           |
| TTS                         | 不接触                         | 不接触         | 不接触                             | **拥有**                           | 只触发           |
| 日志落盘                    | 只上报错误码/耗时              | 只返回诊断字段 | 只上报状态/错误码/耗时             | **拥有** 统一日志                  | 只显示           |

**硬边界**：

1. 取词服务与端侧推理服务均**禁止**接收云端 API Key、Base URL 或读写业务数据库。
2. 取词服务与端侧推理服务均**禁止**发起外网请求；模型权重下载、主备源故障转移、断点续传与 SHA-256 校验统一归主进程 `LocalModelDownloadService` 完成。
3. 渲染进程**禁止** `require`、`fs`、`child_process`、`process.env`；只能通过 preload 暴露的白名单 API。
4. 任何进程都**禁止**使用剪贴板 API 后台监听选区，**禁止** `SendInput` / `keybd_event` 模拟 `Ctrl+C`（仅允许用户显式触发的一次性只读剪贴板兜底，且密码框硬拦截）。
5. Native Addon 只在取词 utilityProcess 中加载，`node-llama-cpp` 只在端侧推理 utilityProcess 中加载；**禁止**在主进程或 renderer 中直接引入二者。

---

### 3.1 模块与所有者（P5/P6 已实装）

| 模块                                                  | 职责                                                                                                   | 引入的面        |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | --------------- |
| `services/dict.service.ts`                            | 本地词典 0ms 召回（两阶段查词阶段 1）；只读词表，不触网                                                | `packages/main` |
| `services/personas.service.ts` + `personas` 表        | 翻译角色增删改查与默认角色；内置 `sys-default` 不可删                                                  | `packages/main` |
| `services/secret-storage.service.ts` + `secrets.json` | `safeStorage` 加密凭据；明文与密文都不出主进程                                                         | `packages/main` |
| `services/backup.service.ts`                          | 纯业务备份包导出/导入（`schemaVersion`）；不含凭据与端侧模型                                           | `packages/main` |
| `services/updater.service.ts` + updater 窗口          | 检查/下载/安装；窗口尺寸走 `window-geometry.ts` 常量                                                   | `packages/main` |
| `services/local-model-download.service.ts`            | 端侧 GGUF 按需下载（1.2× 空间预检、ModelScope→HF 主备切换、Range 续传、SHA-256 校验、原子落盘与删除）  | `packages/main` |
| `modules/local-llm-supervisor.module.ts`              | 端侧推理 `utilityProcess` 监督器（按需 fork、预热、单实例切换、2min/10min 空闲卸载、GPU→CPU 自动降级） | `packages/main` |

以上模块均为单例；状态归 §6 与 §11 的表定义。`services/` 与 `modules/` 的分工见 `packages/main/AGENTS.md`。

---

## 4. Native Addon 拆分

**结论：一个 `.node`，内部两个 Rust crate/module；全部原生 crates 统一收敛到纯原生工作区 `@app/native`（ADR-0014 §2 恢复 L2 形态，不含 TS 运行时入口），取词守护进程仍独占 `@app/capture-service` 的单一产物 `dist/index.cjs`。**

```
packages/native/          # 纯原生工作区（Rust Cargo workspace，零 TS 运行时入口）
├── Cargo.toml / Cargo.lock
├── crates/
│   ├── uia-probe/       # crate: UIA 取词、段落、RangeFromPoint
│   ├── dot-window/      # crate: Win32 分层窗口、鼠标钩子
│   ├── uia-probe-addon/ # napi 导出：probeSelection / startDot / stopDot / diagnose
│   └── snapword-bridge/ # 扩展桥接薄二进制（另见 B-13）
└── scripts/copy-native.mjs  # cargo 产物 → packages/native/dist/

packages/capture-service/
├── src/index.ts         # 唯一入口：公开出口 + utilityProcess 自启（→ dist/index.cjs）
├── src/service.ts       # 取词守护进程：握手 / 心跳 / 配置 / 圆点事件转发
├── src/native.ts        # 原生层：INativeAddon 契约 + 真实/Mock 适配器 + loadNativeAddon + 圆点几何
└── scripts/copy-native.ts  # @app/native/dist/uia-probe.node → dist/uia-probe.node
```

包边界、构建/解包与无 Rust 降级策略见 [ADR-0014](../adr/0014-extension-and-page-translation.md) §2、[ADR-0012](../adr/0012-capture-service-package.md)（部分被 ADR-0014 回退）与 `packages/native/AGENTS.md`、`packages/capture-service/AGENTS.md`。

### 4.1 为什么不是一个 addon 拆两个 `.node`

- 两个 `.node` 仍加载在**同一个 utilityProcess**，原生崩溃照样带走整个 utility；没有隔离收益。
- 两个 addon 各自初始化 COM/worker/钩子，或互相调用，状态重复；圆点位置依赖 UIA rect，点击时又要读实时选区，耦合很紧。
- 两个 addon = 两套构建、两套 ABI、两套打包/签名；N-API 缓解 ABI，但不消除平台构建与加载路径问题。
- 一个 addon 内用 Rust crate/module 分层，已经能得到清晰的职责边界和独立单元测试。

### 4.2 什么时候才拆两个 `.node`

只有在**两个不同进程**里使用时才有意义，例如：

- 圆点窗口独立成另一个 utilityProcess；
- UIA 取词服务独立成另一个 utilityProcess。

那需要跨进程 IPC，且圆点点击时要读实时选区，延迟/状态同步更复杂。MVP 不做。

### 4.3 Addon 对外 API（napi 导出）

| 导出                                                  | 用途                                                                                        |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `probeSelection(timeoutMs?)`                          | 产品接口：`text / rects / errorCode / processName`                                          |
| `probeSelectionDetailed(timeoutMs?, windowTitle?)`    | 审计接口                                                                                    |
| `probeExpandUnits(timeoutMs?, windowTitle?)`          | Q-1 审计                                                                                    |
| `probeRangeFromPoint(x, y, timeoutMs?, windowTitle?)` | Q-6 审计/兜底                                                                               |
| `startDot(callback)` / `stopDot()`                    | 原生圆点线程（`ThreadsafeFunction` 阻塞调用；`callback(err, event)` / direct payload 兼容） |
| `setDotTheme(isDark: boolean)`                        | 原生圆点 Win32 主题色同步                                                                   |
| `diagnose()`                                          | 钩子/COM/圆点状态                                                                           |

`capture-service.js` 只负责把这些 API 包装成 B-02 消息；不把 addon 对象透传给主进程。

---

## 5. 线程模型

### 5.1 utilityProcess

| 线程/机制                | 职责                                                         | 阻塞约束                                |
| ------------------------ | ------------------------------------------------------------ | --------------------------------------- |
| Node 事件循环            | `process.parentPort` 消息、生命周期、调用 addon              | 不执行 UIA                              |
| Native Addon `host-com`  | 专用 COM MTA 线程；UIA 取词/段落/RangeFromPoint              | 单次硬超时 500ms；超时放弃线程并换新    |
| Native Addon `host-hook` | `WH_MOUSE_LL` 鼠标钩子；mouse-up 只做进程名/白名单判定并入队 | 钩子回调 ≤5ms，**禁止**在钩子里直接 UIA |
| Native Addon `host-dot`  | 原生圆点窗口消息循环；显示/隐藏/点击                         | 不执行 UIA；点击后把请求交给 `host-com` |

**COM 规则**：

- 每个 `host-com` 线程启动时 `CoInitializeEx(COINIT_MULTITHREADED)`。
- 同一时刻只允许一个 UIA 探测在飞；新请求在队列中最多保留 1 个，旧的候选请求被丢弃。
- 超时后放弃孤儿线程，下次请求创建新线程；utilityProcess 不因单次超时退出。
- 圆点在 `mouse-up` 后出现延迟预算 ≤120ms；UIA 探测必须在 `host-com` 上完成后再显示圆点。

### 5.2 Electron 主进程

| 机制                                 | 职责                                                |
| ------------------------------------ | --------------------------------------------------- |
| Electron main event loop             | 窗口、托盘、热键、IPC、配置、请求编排、utility 守护 |
| `worker_threads`（导出/批量删除）    | 超过 50ms 的 DB 批量操作、CSV/JSON 导出             |
| Electron `net.fetch`（跟随系统代理） | 翻译请求与流式读取；不阻塞主线程                    |
| `safeStorage`                        | API Key 加解密（Windows DPAPI）                     |

数据库使用 **Drizzle ORM**（`drizzle-orm@1.0.0-rc.5`）+ Node 内置 **`node:sqlite`**（`DatabaseSync`）同步 API；`src/main/db/schema.ts` 是 schema 唯一事实源，迁移 SQL 由 `drizzle-kit generate` 生成并提交。单条查询必须在 5ms 内完成。批量操作/导出走 worker，避免阻塞 UI。

**Electron 版本**：MVP 锁 **42.11.18 或 45.2.2**（Node 24.19/24.22，SQLite 3.53.3/3.53.4，`node:sqlite` 无 experimental warning）。38/39 可用但会打 Node 22 的 experimental warning；**禁止 37.2.0–37.2.2**（`node:sqlite` 缺失）；34 及更早没有 `node:sqlite`。

**迁移连接与运行时连接分离**：迁移连接以 `enableForeignKeyConstraints: false` 打开，`migrate()` + 版本守卫后关闭；运行时连接再开 `foreign_keys=ON`。原因：rc.5 的整批迁移在一个事务里，`PRAGMA foreign_keys=OFF` 在事务内是 no-op，表重建 + `ON DELETE CASCADE` 会静默删子表（#5782/#6621）。

若 P4 复现发现不可用，回退 `better-sqlite3`；schema、迁移、软删除与同步设计不变，只换驱动。

### 5.3 渲染进程

- `sandbox: true`、`contextIsolation: true`、`nodeIntegration: false`。
- 卡片窗口与主窗口各自独立 renderer；崩溃互不影响。
- 所有跨进程调用经 preload 白名单；preload 不暴露任意 channel。

---

## 6. 状态所有权

| 状态                             | 所有者                               | 生命周期                     | 说明                                                                        |
| -------------------------------- | ------------------------------------ | ---------------------------- | --------------------------------------------------------------------------- |
| 白名单、圆点开关、全屏抑制       | 主进程（配置）                       | 持久                         | 变更后通过 `config_update` 下发取词服务                                     |
| 当前前台窗口 / 是否全屏          | Native Addon                         | utilityProcess 内            | 变化时上报 `foreground_changed`                                             |
| 当前圆点候选（文本、rects、seq） | Native Addon                         | 单次候选                     | 点击后随 `dot_clicked` 交给主进程；隐藏即丢弃                               |
| 卡片当前结果 / 展示会话          | 主进程                               | 卡片展示会话                 | 卡片关闭即结束；主窗口请求独立                                              |
| 会话历史 20 条                   | 主进程                               | 应用运行期                   | 退出清空；卡片与翻译页共用                                                  |
| 翻译页输入与最近结果             | 主进程 + renderer                    | 应用运行期                   | renderer 崩溃后由主进程快照恢复                                             |
| 生词本 / 术语表 / 可同步设置     | 主进程（SQLite）                     | 持久                         | 单写者；软删除墓碑供 5 秒撤销与同步删除传播                                 |
| 翻译角色（`personas`）           | 主进程（SQLite）                     | 持久                         | 可同步；内置 `sys-default` 不可删，默认角色记在 `setting.persona.defaultId` |
| 配置                             | 主进程（config.json + secrets.json） | 持久                         | 原子写：临时文件 + rename；config.json 只存设备本地项，密钥单独加密存放     |
| 加密凭据                         | 主进程（secrets.json + safeStorage） | 持久                         | 只有主进程可读；`config:get` 只返回脱敏状态 `{configured, masked, source}`  |
| 同步快照（v1.1）                 | 主进程                               | 持久（用户选择的云盘文件夹） | 每设备一份 JSON；不直接同步 `vocab.db`                                      |
| 日志                             | 主进程                               | 7 天滚动                     | 取词服务只上报脱敏错误码/耗时                                               |
| 卡片窗口位置                     | 主进程                               | 应用运行期                   | 重启恢复「跟随选区」                                                        |
| 主窗口大小/位置                  | 主进程（配置）                       | 持久                         | 关闭到托盘不丢                                                              |
| 端侧模型权重与清单               | 主进程（`local-models/models/`）     | 持久（仅本机）               | 经 SHA-256 校验后原子落盘；端侧子进程只读消费；不进备份与同步               |
| 端侧推理运行态与 GPU 降级状态    | 主进程（`LocalLlmSupervisorModule`） | 应用运行期                   | 冷启动不加载权重；按需预热/翻译后 2min/10min 自动卸载；GPU 降级本次运行持续 |

---

## 7. 启动顺序

```mermaid
sequenceDiagram
  participant OS
  participant M as Electron main
  participant U as utilityProcess
  participant A as uia-probe.node
  participant R as renderer

  OS->>M: 启动 snapword.exe
  M->>M: 单实例锁；失败则聚焦已有实例并退出
  M->>M: 读取 config.json；损坏则备份并默认启动
  M->>M: 打开 vocab.db；迁移守卫（库比代码新则拒绝）/ 备份 / 损坏处理
  M->>M: 创建托盘；注册全局热键
  M->>M: 不预创建卡片/主窗口；首次需要时创建并记录耗时
  M->>U: utilityProcess.fork(capture-service.js)
  U->>A: require uia-probe.node
  A->>A: 初始化 COM MTA / 钩子 / 隐藏圆点
  U-->>M: hello（protocolVersion / serviceVersion / capabilities）
  M->>U: hello_ack（configRevision + config 快照）
  U-->>M: config_ack
  M->>M: 标记 captureReady=true
  alt 首次启动
    M->>R: 显示 3 步引导
  else 非首次
    M->>M: 留在托盘（主窗口不自动显示）
  end
```

**端侧推理服务冷启动约定**：应用冷启动时**不 fork、不加载** `@app/local-llm-service` 与任何 GGUF 权重，确保零冷启动额外内存开销；仅在首次端侧翻译请求、设置页切换场景指派至 `snapword-local` 静默预热或划词圆点浮现（`dot_shown`）投机预热时按需拉起。

**启动失败处理**：

| 失败点                     | 处理                                                                          |
| -------------------------- | ----------------------------------------------------------------------------- |
| 单实例锁被占用             | 聚焦已有主窗口；不启动第二个实例                                              |
| config.json 损坏           | 备份 `config.bak`；默认配置启动；托盘提示                                     |
| vocab.db 损坏              | 重命名 `vocab.corrupt.db`；新建空库；托盘提示                                 |
| vocab.db 来自更新版本      | 迁移名集合有本地不存在的记录；拒绝写入；提示「数据库来自更新版本」，只读/退出 |
| 迁移未完整应用             | 本地迁移名未全部出现在 `__drizzle_migrations`；恢复迁移前备份；提示           |
| utilityProcess fork 失败   | 托盘提示「取词服务未启动」；主窗口翻译页仍可用；每 3s 重试，最多 3 次         |
| addon 加载失败（路径/ABI） | 取词服务上报 `AddonLoadFailed`；主进程提示诊断；不重试到死循环                |
| utility 5s 内未 hello      | 终止并重启；连续 3 次失败进入 degraded，不再自动重试                          |
| 热键注册失败               | 设置页提示冲突；不阻塞启动；旧热键若仍可用则保留                              |
| 首次创建卡片窗口失败       | 托盘提示；主窗口翻译页仍可用                                                  |

---

## 8. 退出顺序

**托盘「退出」**：

1. 停止接受新取词（`captureEnabled=false`）。
2. 注销全局热键。
3. 向取词服务发送 `shutdown`，等待 `shutdown_ack` ≤1s；超时则 `utilityProcess.kill()`；若端侧推理服务正在运行，同步发送 `shutdown` 优雅释放模型上下文并等待退出（超时强杀）。
4. 中止所有进行中的翻译请求（卡片与主窗口）。
5. 关闭卡片/主窗口；销毁托盘。
6. 关闭 SQLite（`PRAGMA wal_checkpoint(TRUNCATE)`）。
7. 清理 `temp/` 下的云 TTS 音频。
8. 退出 Electron。

**关闭主窗口**：只隐藏到托盘，不触发上述流程；取词服务与卡片继续工作。

**Windows 注销/关机**：Electron `session-end` / `before-quit` 走同一退出流程；utilityProcess 随主进程退出，避免孤儿进程。

---

## 9. 崩溃恢复

### 9.1 恢复矩阵

| 崩溃/故障                          | 检测                       | 恢复                                                    | 用户可见                                                   |
| ---------------------------------- | -------------------------- | ------------------------------------------------------- | ---------------------------------------------------------- |
| utilityProcess 退出                | `exit` 事件 / 心跳缺失 12s | 3s 内重新 fork；重新 hello + config；重装钩子；隐藏圆点 | 前 2 次静默；第 3 次托盘提示「取词服务异常」+ 诊断入口     |
| utilityProcess 连续 3 次启动失败   | 重启计数                   | 停止自动重启；`captureReady=false`                      | 托盘提示；主窗口翻译页仍可用                               |
| Native Addon 崩溃                  | utilityProcess 退出        | 同 utilityProcess 退出                                  | 同上一行                                                   |
| UIA 单次超时                       | `host-com` 500ms           | 放弃孤儿线程；下次请求换新线程                          | 本次取词失败；卡片显示超时/重试                            |
| 渲染进程崩溃（卡片）               | `render-process-gone`      | 重建卡片窗口；从主进程快照恢复当前结果；不新增历史      | 卡片短暂消失后恢复；进行中的卡片请求中止                   |
| 渲染进程崩溃（主窗口）             | 同上                       | 重建主窗口；恢复上次页面、搜索词、翻译页输入与结果      | 页面恢复；不丢历史/生词本                                  |
| 主进程崩溃                         | 进程消失                   | 应用退出；utilityProcess 随父进程退出                   | 下次启动单实例恢复；未完成请求不落历史                     |
| SQLite 写失败                      | `SQLITE_BUSY` / IO         | 重试 1 次；仍失败内联错误                               | 收藏/术语保存失败可重试                                    |
| SQLite 损坏                        | `SQLITE_CORRUPT`           | 重命名损坏文件；新建空库；提示                          | 生词本清空；可从备份恢复                                   |
| 数据库来自更新版本                 | 迁移名集合含本地未知记录   | 拒绝写入；只读/退出                                     | 提示「数据库来自更新版本」                                 |
| 迁移未完整应用                     | 本地迁移名未全部落库       | 恢复迁移前备份；保留损坏副本                            | 提示；不带着半迁移的库运行                                 |
| config.json 损坏                   | JSON 解析失败              | 备份 `config.bak`；默认配置                             | 设置页提示重新配置                                         |
| 云 TTS 失败                        | HTTP/超时                  | 回落系统 TTS；清理临时文件                              | 一次性提示                                                 |
| 端侧推理 utilityProcess 崩溃 / OOM | `exit` 事件 / 请求中止     | 按指数退避（1s/2s/4s，上限 3 次）按需恢复；不连累主进程 | 当次端侧请求返回错误可重试；主进程、取词与云端翻译不受影响 |
| 端侧 GPU（Vulkan/Metal）驱动异常   | 加载报错 / 运行期崩溃      | 本次运行内持续自动降级纯 CPU 重试                       | 设置页端侧引擎卡提示已自动回落 CPU，翻译继续可用           |

### 9.2 utilityProcess 重启后必须重建的状态

1. MessagePort 连接与协议握手。
2. Native Addon 的 COM MTA 线程、鼠标钩子、隐藏圆点窗口。
3. 白名单、圆点开关、全屏抑制、超时配置。
4. 前台窗口快照与 `captureReady=true`。
5. **不重建**：卡片当前结果、会话历史、进行中的翻译请求——这些归主进程，utility 重启不影响。

### 9.3 主进程重启后的恢复

- 单实例锁确保只有一个主进程。
- utilityProcess 随主进程退出，不会留下孤儿；启动时若发现残留 utility，按 PID 清理。
- 翻译历史（`translation_history` 500 条 FIFO）与生词本/术语表/配置均从磁盘恢复（历史不进备份导出）。
- 卡片与主窗口位置：主窗口恢复上次；卡片恢复「跟随选区」。

---

## 10. 窗口模型

### 10.1 翻译卡片（Electron BrowserWindow）

| 属性 | 值                                                                                                                                       |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 尺寸 | 固定视口 440×320 DIPs（真源在 `window-geometry.ts`；极小屏按工作区宽度减 32px、高度不超过工作区 45% 夹限）；不可缩放；内容超出视口内滚动 |
| 框架 | `frame: false`；自绘头部                                                                                                                 |
| 透明 | `transparent: false`；`hasShadow: true`；原生无边框窗口依托系统 DWM 投影与 Win11 原生 8px 圆角，底色继承主题色板                         |
| 显示 | `showInactive()`；首次加载等待首帧渲染就绪（`ready-to-show`）后再展示，彻底杜绝白屏/黑屏闪烁；不抢键盘焦点                               |
| 层级 | 默认 `alwaysOnTop: false`，唤起时瞬态置前一次后复位（不夺焦）；图钉开启才真正置顶；`skipTaskbar: true`                                   |
| 焦点 | 点击后获焦；未获焦时鼠标操作仍可用                                                                                                       |
| 位置 | 屏幕 DIP 坐标；默认选区右下，越界回退；仅主显示器                                                                                        |
| 全屏 | 不保证显示；失败托盘提示 + 主窗口（Q-2 暂不支持）                                                                                        |
| 关闭 | 只有显式路径：顶栏 `✕` / 「在主窗口打开」/ 获焦 `Esc`；图钉 = 窗口置顶（`setAlwaysOnTop`），不再是防误关开关                             |

卡片窗口**按需创建**：首次打开时创建，记录 `card.createMs` 与 `card.firstPaintMs` 到诊断日志；关闭只隐藏并复用同一实例。**不预创建**，首次创建允许超过 200ms，后续再优化预热/预创建。

卡片动作通信采用 **Preload 粘性事件重放模式（Sticky Event Replay）**（详见 [ADR-0005](../adr/0005-preload-sticky-action-replay.md)）：废弃 `card:get-action` 双向拉取 IPC 通道，主进程只单向向卡片派发 `card:event-action`，由 Preload 在执行时暂存并在 React 挂载注册 `onAction` 时即刻通过微任务重放，彻底消除窗口初次创建、页面加载与 React 水合的时序竞态。

### 10.2 主窗口（Electron BrowserWindow）

| 属性     | 值                                                                         |
| -------- | -------------------------------------------------------------------------- |
| 默认尺寸 | 1280 × 800；最小 960 × 640（真源见 `window-geometry.ts`）                  |
| 位置     | 居中主屏；记住大小/位置                                                    |
| 关闭     | 隐藏到托盘；首次提示一次                                                   |
| 单实例   | 第二次启动聚焦已有窗口                                                     |
| 页面     | 翻译 / 生词本（含术语表）/ 设置（含自检诊断）+ `Ctrl+P` 统一历史与命令面板 |

### 10.3 圆点（Native Addon 的 Win32 窗口）

| 属性     | 值                                                                                     |
| -------- | -------------------------------------------------------------------------------------- |
| 视觉     | 18 × 18 px 正圆（外圈 1px 白描边，居中绘制于 48 × 48 px 分层窗口内部）                 |
| 热区     | 48 × 48 px（分层窗口实际尺寸，消除高 DPI 缩放下的边缘漏点，满足 ≥24 × 24 px 规格红线） |
| 样式     | `WS_EX_LAYERED \| WS_EX_TOOLWINDOW \| WS_EX_TOPMOST \| WS_EX_NOACTIVATE`               |
| 生命周期 | utilityProcess 启动时创建并隐藏；复用；不重复创建/销毁                                 |
| 交互     | 点击打开卡片；悬停只做微弱提示；不拖拽、不缩放                                         |
| 全屏     | 不显示（`is_fullscreen` 全屏检测主动抑制）；热键仍可用                                 |

---

## 11. 数据与文件所有权

| 数据                                    | 所有者     | 写入方式                             | 备注                                                            |
| --------------------------------------- | ---------- | ------------------------------------ | --------------------------------------------------------------- |
| `config.json`                           | 主进程     | 原子写（`.tmp` + rename）            | 设备本地项；**不含密钥**；损坏备份                              |
| `secrets.json`                          | 主进程     | 原子写（`.tmp` + rename）            | Key 为 safeStorage 密文；明文与密文均不回传渲染进程（ADR-0007） |
| `vocab.db`                              | 主进程     | WAL；单写者；Drizzle 迁移            | schema 见 B-03；软删除墓碑；可同步设置在 `setting` 表           |
| `sync/snapword-<deviceId>.json`（v1.1） | 主进程     | 原子写；每设备一份                   | 用户选择的云盘文件夹；明文；不含 Key/Base URL/日志              |
| `logs/`                                 | 主进程     | 追加写；7 天滚动                     | 脱敏；禁止原文/译文/Key                                         |
| `temp/`                                 | 主进程     | 云 TTS 临时音频                      | 退出清理                                                        |
| `local-models/models/`                  | 主进程     | `.part` 续传 + SHA-256 后原子 rename | 端侧推理进程只读消费；绝不进备份导出与跨端同步                  |
| 会话历史                                | 主进程内存 | 环形 20 条                           | 退出清空                                                        |
| 卡片当前结果                            | 主进程内存 | 单条                                 | 关闭丢弃                                                        |

**禁止**：utilityProcess/Addon 写 `config.json`/`secrets.json`/`vocab.db`；渲染进程直接读写任何文件。

---

## 12. 安全边界

1. **Key**：只存在主进程；`safeStorage` 加密；utilityProcess、Addon、renderer 均不可见；日志/导出/崩溃报告不包含。
2. **选区文本**：Addon 只在内存中持有当前候选；`dot_hidden` 后丢弃；不写日志；主进程只在内存历史/用户主动收藏时保留。
3. **utilityProcess 网络**：取词服务代码只允许 `require` addon 与 `parentPort`；ESLint `no-restricted-imports` 禁止 `http`/`https`/`net`/`tls`/`dns`；构建时扫描依赖。
4. **消息校验**：主进程与取词服务都校验 `type`、`protocolVersion`、字段类型/长度；拒绝未知/超限消息。
5. **渲染隔离**：`sandbox`、`contextIsolation`、CSP；preload 白名单；禁止 `eval`/远程模块。
6. **权限**：不申请管理员、不写 HKLM、不注入进程、不修改他人窗口。
7. **Addon 路径**：只从 `app.asar.unpacked/node_modules/@app/capture-service/dist/uia-probe.node` 加载（经 `@app/capture-service` 的 `loadNativeAddon`）；校验文件存在与版本。
8. **Sentry**：仅生产构建（`app.isPackaged`）且构建期显式配置 DSN 时初始化并上报；开发/测试构建不初始化、不上报；初始化位置在单实例锁之后。开启时抓包可见 Sentry 上报域名，这是「仅 Base URL」验收的唯一例外（ADR-0004）。
9. **telemetry**：仅进程内/IPC trace context，不远程导出、不落盘。
10. **Electron Fuses 与端侧推理安全边界**：`build/electron-builder.ts` 为兼容 `node-llama-cpp` 在 `utilityProcess` 内二进制自检回落 `child_process.fork`，仅放开 `runAsNode: true`，其余三项安全熔丝（`enableNodeOptionsEnvironmentVariable: false`、`onlyLoadAppFromAsar: true`、`enableEmbeddedAsarIntegrityValidation: true`）保持锁死；端侧模型仅允许从内置目录清单下载并通过 64 位 SHA-256 校验后落盘，打包规则显式排除 `*-cuda-ext` / `*-cuda` 并由 `pnpm verify:prebuild` 机械守卫（详见 [ADR-0017](../adr/0017-local-llm-utility-process-runtime.md)）。

---

## 13. 性能预算

| 指标                              |                                         预算 | 归属              |
| --------------------------------- | -------------------------------------------: | ----------------- |
| 鼠标抬起 → 圆点首帧               |                                   P95 ≤120ms | Addon             |
| 点击圆点 → 卡片骨架首帧（稳定态） |                                   P95 ≤200ms | 主进程 + 渲染     |
| 首次创建卡片窗口                  | 记录 `createMs` / `firstPaintMs`，不设硬门槛 | 主进程；后续优化  |
| 单次 UIA 取词                     |            P95 ≤50ms（D-1 实测 16.2/24.2ms） | Addon             |
| utilityProcess 空闲 CPU           |                                        <0.5% | 取词服务          |
| 主进程 + utilityProcess 空闲内存  |                                       ≤250MB | 主进程 + 取词服务 |
| utilityProcess 崩溃恢复           |                                          ≤3s | 主进程守护        |
| 页面切换                          |                                       ≤100ms | 渲染              |

---

## 14. 暂不支持（不再验证）

- Q-2：全屏应用下卡片置顶。
- Q-7：Chrome <138、企业 `UiAutomationProviderEnabled` 策略回退。
- 多显示器第二屏。
- 跨域 iframe（仅同源 iframe）。
- canvas / PDF 阅读器。
- 管理员权限窗口。

这些场景不进入架构承诺；实现不得为了覆盖它们引入模拟复制、注入、管理员权限或额外常驻进程。

---

## 15. 架构决策记录（ADR-lite）

| 决策               | 选择                                                  | 理由                                                                                                               |
| ------------------ | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| 取词进程           | `utilityProcess` + Native Addon                       | 进程隔离（崩溃可重启）；比独立 exe 少一套 IPC/打包；复用 Electron 生命周期                                         |
| 不选主进程内 addon | —                                                     | 原生崩溃会带走整个应用；Key 与 UIA 同进程，安全边界差                                                              |
| 不选独立 exe       | —                                                     | 需要自建命名管道、独立签名、两套日志；MVP 复杂度更高                                                               |
| Addon 拆分         | 一个 `.node`，两个 Rust crate                         | 同进程拆分无隔离收益；crate 层已能分离职责                                                                         |
| 窗口技术           | Electron BrowserWindow + 原生圆点                     | 卡片/主窗口复用 Web 技术；圆点需要 Win32 无激活置顶                                                                |
| 通信               | Electron MessagePort                                  | 无需自建管道/帧格式；structured clone；主进程可直接守护 utility                                                    |
| 数据库             | SQLite（Drizzle ORM + node:sqlite）                   | schema-as-code 单一事实源；迁移可 review；内置驱动少一个原生依赖；已实测可用，rc.5 缺陷有规避；回退 better-sqlite3 |
| Electron 版本      | 42.11.18 / 45.2.2                                     | Node 24.19+，`node:sqlite` 无 experimental warning；37.2.0–37.2.2 禁用；38/39 可用但会告警                         |
| 删除               | 软删除 + 墓碑                                         | 5 秒真实撤销；同步可传播删除；硬删除无法跨设备                                                                     |
| 同步（v1.1）       | 每设备快照 JSON + 按记录 LWW                          | 无服务器/账号/云盘 API；不把 DB 文件放进云盘                                                                       |
| 配置               | config.json + secrets.json（safeStorage）+ setting 表 | 密钥加密隔离；可同步设置共用 DB 合并路径；损坏可恢复                                                               |
| 历史               | 内存 20 条                                            | 隐私；退出清空；两入口共用                                                                                         |
| 翻译               | 主进程异步 fetch（Electron net.fetch，见「网络」行）  | Key 只在主进程；流式转发给渲染                                                                                     |
| 网络               | Electron net.fetch                                    | Chromium 网络栈自动跟随系统代理；不提供应用内代理设置，中转用户改 Base URL                                         |
| 渲染安全           | sandbox + contextIsolation                            | 最小权限；不暴露 Node                                                                                              |

---

## 16. 验收

- [ ] `utilityProcess` 能加载 `uia-probe.node` 并完成 hello/hello_ack/config_ack。
- [ ] 首次打开卡片记录 `createMs` / `firstPaintMs`；第二次打开复用同一窗口。
- [ ] 杀死 utilityProcess 后 3s 内重启并恢复取词。
- [ ] utilityProcess 重启后卡片当前结果与历史不丢。
- [ ] 渲染进程崩溃后卡片/主窗口可重建，翻译页输入不丢。
- [ ] 主进程退出时 utilityProcess 随之退出，无孤儿进程。
- [ ] 关闭主窗口只隐藏到托盘；托盘退出按第 8 节顺序清理。
- [ ] 渲染进程无法访问 `fs`/`child_process`/`process.env`。
- [ ] 取词服务无网络请求；主进程抓包只访问 Base URL（生产构建显式配置 Sentry DSN 时，另有 Sentry 上报域名）。
- [ ] Addon 只在 utilityProcess 加载，主进程/renderer 无法 `require` 它。
- [ ] 日志中无原文、译文、Key。
