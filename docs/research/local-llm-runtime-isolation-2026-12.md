# Electron 端侧大模型整体架构与进程隔离方案调研

> **快照说明**：本文是 2026-12-13 的联网一手调研记录，正文保留当日官方文档与源码仓库的原文主张。外部项目（尤其 `llama.cpp`、`node-llama-cpp`、Microsoft `Foundry Local`）持续演进，引用处附一手 URL 与访问日期；与后续架构决策冲突时，以 `docs/adr/` 与 `docs/contracts/` 为准。
>
> 调研日期：2026-12-13
> 调研目标：在 Windows x64 Electron 45 桌面应用（Snapword）中运行端侧模型（以 `Qwen3.5-2B / 4B` GGUF 为首期目标，覆盖英中互译与离线语境决策），评估多种「整体架构与进程隔离」方案并给出可验证的推荐结论。
> 调研范围：一手官方文档与源码仓库（`ggml-org/llama.cpp`、`electron/electron`、`electron/llm`、`withcatai/node-llama-cpp`、`microsoft/Foundry-Local`、`mlc-ai/web-llm`、`huggingface/transformers.js`、Microsoft Learn Win32 Job Objects）
> 仓内对照基线：`build/electron-builder.ts:96-102`（Electron Fuses）、`docs/contracts/architecture.md`（B-01）、`docs/adr/0012-capture-service-package.md`、`docs/adr/0013-provider-pool-and-zero-tuning-model-config.md`、`packages/main/AGENTS.md`
> 方法：直接抓取 GitHub 官方仓库源码/文档与 Microsoft Learn 一手页面并核对；本文**不代表任何代码已改动**。

---

## 结论（一页内可读完）

1. **首选推荐：方案 1 — 独立原生 Sidecar（主进程 `child_process.spawn` 托管 `llama-server.exe`）**。它在**崩溃隔离、安装包瘦身（按需下载）、零 ABI 耦合、ADR-0013 协议无缝对齐、Electron Fuses 兼容性**五个核心维度上同时拿高分，也是 Jan 等桌面本地 AI 客户端从自研中间件收敛后的主流终态。
2. **为什么不直接复用 Snapword 现有的 `utilityProcess + Native Addon` 模式（方案 2）**：经直接核查 `withcatai/node-llama-cpp` 主分支源码 `src/bindings/utils/testBindingBinary.ts:61-79`，存在一条**与本仓 Electron Fuses 的直接结构性冲突**：
   - 本仓 `build/electron-builder.ts:97` 已硬性锁死 `runAsNode: false`；Electron 官方 Fuses 文档明确声明禁用 `runAsNode` 后 `child_process.fork()` 会直接抛错（[R2]）。
   - `node-llama-cpp` 启动前会 fork 子进程自检原生二进制，在 Electron 主进程里它会调 `utilityProcess.fork`，但一旦把它放进 `utilityProcess` 里，由于 `utilityProcess` 无法 `import("electron")`（[R3]），它会静默回落到 `node:child_process.fork`（[R4]），在打包态触发 `runAsNode: false` 失败。
   - 此外，预编译的 `.node` 必须打进包体并 `asarUnpack`（[R5]），无法像独立二进制一样按需下载，且与本仓 `onlyLoadAppFromAsar` + `enableEmbeddedAsarIntegrityValidation` 的「严禁从用户可写目录加载 `.node`」约束存在张力。
3. **绝对排除方案 3（主进程内嵌原生推理）**：任何 Vulkan 驱动异常、GGUF 损坏或显存 OOM 造成的 C++ 崩溃都会直接杀掉整个 Snapword 主进程（窗口、托盘、取词调度与 SQLite 事务全部中断），违背本仓 B-01 崩溃隔离铁律。
4. **不推荐方案 4（渲染进程 WebWorker + WebGPU）**：`WebLLM` / `Transformers.js` 强依赖 Chromium 渲染器沙箱与 WebGPU 设备上下文，受 Windows 沙箱内存上限、WebGPU `maxStorageBufferBindingSize` 及主线程/GPU 进程重置风险制约，且**无法复用 GGUF 生态**（需转 MLC/ONNX），也不能在无窗口常驻托盘态优雅工作。
5. **备选观察：方案 5（Microsoft `Foundry Local`）**：微软 2026 年主打的轻量嵌入式端侧 AI 运行时（~20 MB，基于 ONNX Runtime + 自动检测 NPU/GPU/CPU + DirectML，提供 JS SDK 与可选 OpenAI 兼容服务）（[R7]）。但它是**策划式封闭模型目录**（ONNX 格式、不支持任意 GGUF 自由替换）、默认包含微软遥测条款、官方 FAQ 明确说明取消为协作式且无内置请求超时、国内镜像与自定义模型可控性弱于 `llama.cpp`，适合作为未来 Windows NPU 生态的次选通道，不适合作为首期唯一底座。
6. **一手文档挖出的 4 个 `llama-server` 关键硬化点**（原草案未覆盖，落盘 ADR 时务必纳入）：
   - **原生空闲休眠**：`llama-server` 已原生支持 `--sleep-idle-seconds`（PR #18228），空闲时自动卸载权重与 KV Cache，新请求自动唤醒，且 `/health`、`/props`、`/models` 不重置计时器（[R1]）——无需主进程反复冷启/杀进程。
   - **密钥走环境变量而非 CLI 参数**：用 `LLAMA_API_KEY` 环境变量传递每轮随机密钥（[R1]），避免 `--api-key <token>` 暴露在 Windows 进程命令行中被本机其他进程读取。
   - **关闭内置 WebUI 与收紧 CORS**：`llama-server` 默认开启内置 Llama Chat WebUI 且默认 `--cors-origins *`（[R1]），必须显式传 `--no-webui` 与 `--cors-origins localhost`。
   - **Windows 孤儿进程兜底**：主进程异常崩溃或任务管理器强杀时 `before-quit` 不会执行；Windows 原生机制为 Job Object 配合 `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`（[R10]），句柄随父进程关闭由内核原子级清理子进程树。

---

## 一、Snapword 仓内硬约束基线

评估任何架构方案前，必须先锚定本仓已经锁死的工程约束（不可为了端侧模型破坏既有安全与打包红线）：

| 约束维度                    | 仓内事实源                                           | 硬要求                                                                                                                                        |
| :-------------------------- | :--------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------- |
| **Electron Fuses 安全熔丝** | `build/electron-builder.ts:96-102`                   | `runAsNode: false`、`enableNodeOptionsEnvironmentVariable: false`、`onlyLoadAppFromAsar: true`、`enableEmbeddedAsarIntegrityValidation: true` |
| **崩溃隔离与进程边界**      | `docs/contracts/architecture.md` §1/§3               | 原生代码崩溃严禁带走主进程；API Key 只在主进程；渲染进程开 `sandbox` + 严格 CSP                                                               |
| **模型协议与服务商池**      | `docs/adr/0013`、`packages/main/AGENTS.md` §4        | 协议分支只允许收敛在 `services/protocol-adapter.service.ts`；零用户侧高级调参；配置仅留本机 `config.json`                                     |
| **打包与依赖红线**          | 根 `AGENTS.md` §2、`docs/adr/0012`                   | 根 `package.json` `dependencies` 仅含 `@app/main`；不因端侧能力让默认安装包暴涨；CI 默认构建零阻塞                                            |
| **平台与网络现实**          | `build/electron-builder.ts:23-35`、`package.json:53` | 面向 Windows 10/11 x64（NSIS + Portable）；国内用户普遍无稳定直连 HuggingFace 的代理条件                                                      |

---

## 二、五种端侧运行与进程隔离架构深度剖析

### 方案 1：独立原生 Sidecar（`child_process.spawn` 托管 `llama-server.exe`）

- **形态**：主进程新增 `LocalRuntimeModule`（`AppModule`），通过 `node:child_process.spawn` 启动按需下载的官方 `llama-server.exe`（Windows x64 Vulkan 构建），经 `127.0.0.1:<随机空闲端口>` + `LLAMA_API_KEY` 提供 OpenAI 兼容 HTTP/SSE 与 GBNF `json_schema` 接口，在 `protocol-adapter.service.ts` 新增 `local-llama` 适配器透明消费。
- **一手事实核证**：
  - `llama.cpp` 官方 `tools/server/README.md`（[R1]）原生支持：
    - `--host 127.0.0.1` + 指定端口（及 UNIX socket 路径）；
    - `LLAMA_API_KEY` 环境变量鉴权（无需放命令行）；
    - `--no-webui` 关闭内置 Web 界面、`--cors-origins localhost` 收紧跨域；
    - `--reasoning-budget 0` 从推理层零开销禁用思考链；
    - `--parallel N` 并发 slot（翻译与语境决策可并行）；
    - `--sleep-idle-seconds`（PR #18228）空闲自动卸载模型权重与 KV Cache，新请求到达时自动重新加载；
    - 路由器模式（`--models-dir` / `--models-preset` / `--models-max 1`）支持单进程按需 LRU 切换模型。
  - **独立 OS 进程崩溃隔离**：`llama-server.exe` 发生 Vulkan 驱动崩溃、显存 OOM 或 GGUF 损坏退出时，仅触发 `child.on('exit')`，主进程零影响，并可立即以 `-ngl 0` 自动降级纯 CPU 重启。
  - **与 Electron Fuses 完全兼容**：`child_process.spawn` 启动外部独立可执行文件不依赖 `ELECTRON_RUN_AS_NODE`，不受 `runAsNode: false` 与 `onlyLoadAppFromAsar: true` 限制。
  - **已知短板与治理手段**：
    1. _Windows 孤儿进程风险_：主进程被任务管理器强杀或崩溃时 `before-quit` 不会运行。对策：通过 Windows Job Object（`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`，[R10]）将子进程绑定至主进程生命周期，或配合启动期清理残留 PID 文件。
    2. _安全边界_：下载外部可执行文件必须通过内置清单的 **SHA-256 强校验** + 固定版本白名单，绝不执行用户随意指向的未知 exe；Windows Defender / SmartScreen 对未签名二进制的误报需关注（优先采用 `ggml-org/llama.cpp` 官方 Release 原始二进制并校哈希）。
    3. _通信开销_：本地回环 HTTP/SSE 相对内存直调增加约 0.5–2 ms 往返，对 100–300 ms 级的 LLM 推理延迟占比 < 1%，工程上可忽略。

---

### 方案 2：Electron `utilityProcess` + `node-llama-cpp`（含 `@electron/llm` 参考形态）

- **形态**：仿照本仓 `@app/capture-service`（ADR-0012），新建独立 workspace 包运行在 Electron `utilityProcess` 中，内部加载 `node-llama-cpp`（N-API 绑定 `llama.cpp`），主进程通过 `MessagePort` / Mojo IPC 通信。Electron 官方实验包 `@electron/llm` 正采用此形态作为参考架构（[R6]）。
- **一手事实核证**：
  - Electron 官方 `utilityProcess` 文档确认其基于 Chromium Services API，具备 Node.js 与 `MessagePort` 能力且与 `runAsNode: false` 兼容，适合隔离原生插件崩溃（[R2][R3]）。
  - `@electron/llm` 官方 README 明确标注其为 **experimental package**（`"Before using this package in a production app, be aware that you might have to migrate to something else!"`），且 API 面向渲染层 `window.electronAi`、固定最多单进程单模型（[R6]）。
  - **`node-llama-cpp` 的三个致命摩擦点（已查源码实证）**：
    1. **`utilityProcess` + `runAsNode: false` 冲突**：`withcatai/node-llama-cpp` 主分支 `src/bindings/utils/testBindingBinary.ts:61-79`（[R4]）在启动加载前会尝试 `await import("electron")` 获取 `utilityProcess.fork`；当 `node-llama-cpp` **本身已经跑在 `utilityProcess` 内**时，`import("electron")` 失败，代码回落到 `node:child_process.fork`——而本仓 `runAsNode: false` 会令 `child_process.fork` 直接抛错（[R2]），导致打包态初始化失败（需打补丁或等待上游暴露跳过检测开关）。
    2. **打包体积与按需下载受阻**：`node-llama-cpp` 官方 Electron 指南明确要求将其标记为 external、保留 `node_modules` 目录结构、将预编译 `.node` 随包解包到 `asarUnpack`（[R5]）。这意味着即使从不用端侧模型的用户，安装包也必须承担数十 MB 的多后端预编译二进制与 DLL；且无法轻松改为「用户点击后再下载引擎」。
    3. **Electron 升级与原生 ABI 维护负担**：每次升级 Electron/Node 大版本都需同步验证 `node-llama-cpp` 预编译二进制、Vulkan/CUDA 依赖以及 `electron-builder` 解包规则。

---

### 方案 3：Electron 主进程内嵌原生插件（In-Process `node-llama-cpp` / `foundry-local-sdk`）

- **形态**：在主进程直接加载 `node-llama-cpp` 或 `foundry-local-sdk` 的 N-API/C++ 绑定，通过内部线程池异步推理，零跨进程通信。
- **一手事实核证**：
  - `node-llama-cpp` 官方 Electron 指南将其默认示例放在主进程（并明确禁止在渲染进程使用："Trying to use `node-llama-cpp` on a renderer process will crash the application"，[R5]）。
  - **为什么在本仓直接出局**：
    1. **零崩溃隔离**：任何底层 C++ / Vulkan 驱动段错误、显存耗尽或 GGUF 畸形文件都会直接导致 `snapword.exe` 主进程闪退，连带销毁托盘、全局热键、取词守护监督与 SQLite 连接。
    2. **内存与事件循环耦合**：1.5–3 GB 的原生内存与 KV Cache 直接挂在主进程地址空间，排查主进程内存泄漏与监控变得困难；同时仍然背负方案 2 的「随包分发膨胀 + Electron ABI 绑定」问题。

---

### 方案 4：渲染进程 / 隐藏窗口 WebWorker + WebGPU（`WebLLM` / `Transformers.js`）

- **形态**：在隐藏 `BrowserWindow` 或渲染进程 WebWorker 中使用 `@mlc-ai/web-llm` 或 `@huggingface/transformers`（v3/v4，底层 ONNX Runtime WebGPU/WASM）进行推理。
- **一手事实核证**：
  - `WebLLM`（[R8]）提供浏览器内 WebGPU 推理与 OpenAI 兼容接口；`Transformers.js`（[R9]）通过 ONNX Runtime 在浏览器内运行模型，均无需外部可执行文件。
  - **在本仓的核心短板**：
    1. **模型格式割裂，无法复用 GGUF 生态**：`WebLLM` 强依赖 MLC 预编译权重与 WASM 模型库，`Transformers.js` 依赖 ONNX 导出权重；对 2026 年最新开源小模型（如 `Qwen3.5-2B/4B`、`Hy-MT3-1.8B`）的新架构与量化支持滞后于 `llama.cpp` GGUF 第一时间跟进的生态，且国内镜像覆盖远弱于 GGUF。
    2. **沙箱与 WebGPU 稳定性硬伤**：模型权重加载与计算高度依赖 Chromium GPU 进程与 WebGPU 缓冲限制（部分老旧核显或远程桌面/无 GPU 环境下 WebGPU 不可用，回退 WASM CPU 推理性能远逊原生 AVX2/AVX-512 C++ 推理）；GPU 驱动超时（TDR）会触发 `GPUDeviceLost` 导致会话中断。
    3. **违背本仓职责边界**：按 B-01（`docs/contracts/architecture.md` §3），翻译执行归主进程所有，渲染进程只负责纯展示；若把推理塞进隐藏渲染窗口，不仅需额外维持一个 Chromium 渲染器实例（额外 +80–150 MB 常驻开销），还要处理窗口保活、CSP `wasm-unsafe-eval` 放宽与模型缓存目录管理。

---

### 方案 5：平台级端侧运行时 / 外部守护进程（Microsoft `Foundry Local` / 外部 `Ollama`）

- **形态**：
  - **5a — Microsoft `Foundry Local`**：集成微软 `foundry-local-sdk`（底层 C++ + ONNX Runtime，包体约 20 MB，支持 NPU/DirectML GPU/CPU 自动加速，支持嵌入式进程内或本地 OpenAI 兼容服务，[R7]）。
  - **5b — 外部 `Ollama`**：引导用户自行安装 Ollama，Snapword 通过现有 `openai-compatible` 协议直连 `127.0.0.1:11434/v1`（**本仓 ADR-0013 已经支持**）。
- **一手事实核证**：
  - `Foundry Local` 官方 README（[R7]）明确给出三项关键定位与限制：
    1. **策划式封闭目录**：`"Foundry Local is designed for shipping production applications, not for general-purpose model experimentation. The model catalog is intentionally curated"` — 只能用微软 ONNX 目录（或按其 BYOM 规范转换的 ONNX），不能直接加载社区 GGUF；
    2. **取消与超时语义偏弱**：`"Cancellation may not take effect until the current generation step completes, and inference requests do not currently have a built-in timeout."` — 相对本仓 B-04 锁死的 30s/10s 超时与即时中断需求需要额外封装；
    3. **隐私与遥测**：`"Foundry Local may collect usage data and send it to Microsoft"` — 与 Snapword「纯本地离线零额外上报」的心智存在冲突；同时嵌入主进程仍有崩溃隔离问题（若开其可选 local server 则回到与方案 1 同构的 Sidecar 形态，却少了 GGUF 生态与国内源可控性）。
  - 外部 `Ollama` 虽已零成本支持，但不满足「类 Chrome 应用内一键安装即用」的目标体验。

---

## 三、多维度横向对比矩阵

| 评估维度                                                          | 方案 1：`llama-server` Sidecar（推荐）                            | 方案 2：`utilityProcess` + `node-llama-cpp`                          | 方案 3：主进程内嵌原生绑定                               | 方案 4：渲染器 WebWorker + WebGPU                      | 方案 5：Microsoft `Foundry Local`               |
| :---------------------------------------------------------------- | :---------------------------------------------------------------- | :------------------------------------------------------------------- | :------------------------------------------------------- | :----------------------------------------------------- | :---------------------------------------------- |
| **崩溃隔离**                                                      | **极高**（独立 OS 进程，OOM/GPU 崩不影响主进程）                  | **高**（仅崩 utilityProcess，可重启）                                | **无**（原生崩溃直接杀掉整个应用）                       | **中**（受 Chromium GPU 进程重置影响）                 | **低/中**（SDK 默认进程内；开 server 才隔离）   |
| **与本仓 Fuses 兼容** (`runAsNode:false` + `onlyLoadAppFromAsar`) | **完全兼容**（`spawn` 外部二进制不依赖 `ELECTRON_RUN_AS_NODE`）   | **存在冲突**（`testBindingBinary.ts` 在 utility 内回落 `fork` 撞墙） | 中（主进程内可调 `utilityProcess` 自检，但丧失崩溃隔离） | 需放宽 CSP（`wasm-unsafe-eval` / WebGPU）              | 需处理原生库打包与解包                          |
| **安装包增量（按需下载）**                                        | **0 MB**（运行时 ~20–35MB 与模型均可按需下载）                    | **高**（预编译 `.node` 需随 `asarUnpack` 打包）                      | **高**（同方案 2）                                       | 低（JS/WASM 几 MB，但权重仍需下）                      | 中（运行时 ~20MB 随包或按需下 EP）              |
| **Qwen3.5 & 翻译新模型跟进速度**                                  | **最快**（GGUF 第一时间支持，支持 ModelScope 国内直连）           | **快**（取决于 `node-llama-cpp` 同步上游 `llama.cpp` 节奏）          | **快**（同方案 2）                                       | **慢**（需等待 MLC / ONNX 转换与适配）                 | **受限**（依赖微软策划 ONNX 目录）              |
| **Windows 硬件加速与纯 CPU 回退**                                 | **极佳**（Vulkan 通吃 N/A/I 显 + `-ngl 0` 丝滑回退 AVX2/512 CPU） | **极佳**（同属 `llama.cpp` 底座）                                    | **极佳**（同属 `llama.cpp` 底座）                        | **一般**（无 WebGPU 时 WASM CPU 极慢）                 | **极佳**（额外原生支持 Windows NPU / DirectML） |
| **空闲内存自动回收**                                              | **原生支持**（`--sleep-idle-seconds` 自动卸载权重与 KV Cache）    | 需自行封装计时器调用 `model.dispose()` 或杀子进程                    | 需自行 `dispose()`，且原生分配器未必立即还给 OS          | 依赖 GC 与 WebGPU device 释放，易有峰值抖动            | 支持 `model.unload()`                           |
| **与 ADR-0013 协议层贴合度**                                      | **极高**（标准 OpenAI SSE + GBNF `json_schema`，薄适配器即通）    | **中**（需自写流式 MessagePort 协议 + JSON Grammar 桥接）            | 中（直接调用 JS API，但需新写协议映射）                  | 低（渲染层反调或隐藏窗口桥接，违背主进程拥有翻译原则） | **高**（自带 OpenAI 兼容接口）                  |
| **主要工程风险**                                                  | Windows 孤儿进程治理、下载二进制 SHA-256 校验、防杀软误报         | `runAsNode:false` 兼容补丁、Electron 升级 ABI 维护、安装包膨胀       | 主进程闪退不可接受                                       | 无 GPU 机器不可用、无法用 GGUF                         | 封闭模型目录、微软遥测条款、取消语义弱          |

---

## 四、推荐理由与落地硬化清单

### 为什么方案 1（`llama-server` Sidecar）是 Snapword 的最优解

1. **隔离粒度与本仓现状最匹配**：`@app/capture-service` 选用 `utilityProcess` 是因为它承载的是**自研且极轻（<2MB）的 Rust UIA 插件**，需要与主进程做毫秒级高频坐标/圆点事件双向通信且无需按需下载；而端侧 LLM 是**重资源（1.5–3 GB 内存）、强 GPU 驱动耦合、高频迭代上游 C++ 引擎、且必须按需下载不膨胀安装包**的重型工作负载，用独立 OS 进程托管 `llama-server.exe` 反而更简单、更安全、零 ABI 耦合。
2. **原生吃满 2026 年 `llama-server` 成熟能力，大幅减少自研胶水代码**：
   - 不必自己写 C++ 绑定、不必在 `utilityProcess` 里重造一套流式 MessagePort 协议、不必自己实现 GBNF 语法桥接；
   - 直接复用 `llama-server` 原生的 `--reasoning-budget 0`、`--sleep-idle-seconds`、OpenAI SSE 与 `response_format: json_schema`，与 [protocol-adapter.service.ts](file:///H:/snapword/packages/main/src/services/protocol-adapter.service.ts) 的 `openai-compatible` 传输层几乎同构。
3. **不锁死未来模型演进**：当 2027 年出现更强的端侧翻译模型（或需要同时提供 `Hy-MT3`、`Index-Translate-2B`）时，只需更新内置模型清单的 URL 与哈希，无需发版重编任何原生 `.node` 插件。

### 方案 1 落地必须同步做实的 5 项硬化设计

1. **进程树绑定防孤儿进程（Windows Job Object）**：
   - 正常退出走 `before-quit` 优雅终止；
   - 针对主进程崩溃或任务管理器强杀场景，在 Windows 上通过 Job Object 设置 `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`（[R10]）将 `llama-server.exe` 绑定至主进程句柄（若不新增原生模块，也可利用已有 `@app/capture-service` Rust crate 暴露极薄辅助或辅以锁文件/PID 启动期清理双保险）。
2. **回环安全加固**：
   - 监听地址锁死 `--host 127.0.0.1` + 动态分配空闲端口；
   - 每次启动生成 32 字节随机秘钥，经 **`LLAMA_API_KEY` 环境变量**（而非 `--api-key` 命令行参数）传入子进程，避免命令行泄露；
   - 强制附加 `--no-webui`、`--cors-origins localhost`，彻底关闭不需要的 Web 界面与宽泛跨域。
3. **利用原生空闲休眠而非粗暴反复重启**：
   - 启动即带 `--sleep-idle-seconds 600`（10 分钟空闲自动卸载模型与 KV Cache），常驻进程本体仅占几 MB 内存，唤醒加载只需重读权重而无需重新初始化端口与鉴权，同时允许用户点「立即休眠」或主进程切模型时优雅重启。
4. **Vulkan 失败自动降级纯 CPU**：
   - 首次以 `-ngl 99` 启动并探测 `GET /health`（设合理冷启动超时）；若进程以非 0 退出（典型于老旧核显 Vulkan 驱动崩溃），记录脱敏诊断日志并在本次运行自动回退 `-ngl 0` 纯 CPU 模式，不让用户陷入死循环报错。
5. **供应链与下载完整性底线**：
   - `llama-server.exe` 压缩包与 GGUF 模型均在代码内置清单中锁死精确版本与 **SHA-256 哈希**；先下载至 `.part` 临时文件，校验通过后原子 `rename`，严禁从任意用户路径加载未校验可执行文件。

### 决策反转条件（什么情况下应改选其他方案）

- **若未来 Snapword 需要把 Windows NPU（Qualcomm Snapdragon X / Intel Core Ultra / AMD Ryzen AI）设为第一优先级且愿意放弃 GGUF 自由选模**：可在 `protocol-adapter.service.ts` 新增并行协议接入 **方案 5（Microsoft `Foundry Local`）**，与 `llama-server` 共存而不冲突。
- **若上游 `node-llama-cpp` 正式提供 `skipBinaryTest` 彻底解决 `utilityProcess + runAsNode: false` 冲突、且团队决定改为把运行时打进安装包**：可重新评估 **方案 2**。

---

## 五、参考来源清单（一手官方源）

| 编号    | 来源                                                     | 一手 URL                                                                                        | 访问日期   | 核证要点                                                                                                                                                    |
| :------ | :------------------------------------------------------- | :---------------------------------------------------------------------------------------------- | :--------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `[R1]`  | `ggml-org/llama.cpp` — `llama-server` 官方文档           | https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md                        | 2026-12-13 | `--host`/`--port`、`LLAMA_API_KEY`、`--no-webui`、`--cors-origins`、`--reasoning-budget`、`--parallel`、`--models-max`、`--sleep-idle-seconds`（PR #18228） |
| `[R2]`  | Electron 官方文档 — Electron Fuses                       | https://github.com/electron/electron/blob/main/docs/tutorial/fuses.md                           | 2026-12-13 | `runAsNode: false` 导致 `child_process.fork()` 抛错；`onlyLoadAppFromAsar` + `embeddedAsarIntegrityValidation` 语义                                         |
| `[R3]`  | Electron 官方文档 — `utilityProcess` API                 | https://github.com/electron/electron/blob/main/docs/api/utility-process.md                      | 2026-12-13 | `utilityProcess` 仅在 Main 进程暴露，基于 Chromium Services API，带 Node.js 与 `MessagePort`                                                                |
| `[R4]`  | `withcatai/node-llama-cpp` 源码 — `testBindingBinary.ts` | https://github.com/withcatai/node-llama-cpp/blob/master/src/bindings/utils/testBindingBinary.ts | 2026-12-13 | 第 61–79 行：`import("electron")` 失败时回落 `node:child_process.fork`，与 `runAsNode: false` 在 utilityProcess 内冲突                                      |
| `[R5]`  | `withcatai/node-llama-cpp` 官方指南 — Using in Electron  | https://github.com/withcatai/node-llama-cpp/blob/master/docs/guide/electron.md                  | 2026-12-13 | 禁止在渲染进程使用；要求设为 external 并保留目录结构、原生二进制不可打入只读 ASAR                                                                           |
| `[R6]`  | `electron/llm` 官方仓库 README (`@electron/llm`)         | https://github.com/electron/llm/blob/main/README.md                                             | 2026-12-13 | 实验性包定位；以 `utilityProcess` + `node-llama-cpp` + Mojo IPC 作为参考架构                                                                                |
| `[R7]`  | `microsoft/Foundry-Local` 官方仓库 README                | https://github.com/microsoft/Foundry-Local/blob/main/README.md                                  | 2026-12-13 | ~20MB ONNX Runtime 底座、NPU/GPU/CPU 自动加速、策划式模型目录、协作式取消与无内置超时、微软遥测条款                                                         |
| `[R8]`  | `mlc-ai/web-llm` 官方仓库 README                         | https://github.com/mlc-ai/web-llm/blob/main/README.md                                           | 2026-12-13 | 浏览器内 WebGPU 推理引擎与 OpenAI 兼容接口定位                                                                                                              |
| `[R9]`  | `huggingface/transformers.js` 官方仓库 README            | https://github.com/huggingface/transformers.js/blob/main/README.md                              | 2026-12-13 | 基于 ONNX Runtime 的浏览器内推理定位与 ONNX 模型转换前置要求                                                                                                |
| `[R10]` | Microsoft Learn — Win32 Job Objects                      | https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects                          | 2026-12-13 | `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` 在最后一个 Job 句柄关闭（含父进程崩溃退出）时原子终止所有关联子进程                                                    |
