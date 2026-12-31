# Snapword 规格说明书：设置页模型配置（服务商池 + 场景指派）、翻译角色与业务备份

> **文档状态**：已定稿（已通过多轮设计访谈逐条确认，见 `ADR-0013`、`ADR-0019`）  
> **状态**：现行（2026-12-14 修订，对齐 `ADR-0013`、`ADR-0019` 与 Spec `#105` 内置端侧引擎）  
> **适用范围**：主进程极简本地配置存储、`safeStorage` 多服务商凭据映射、内置协议适配器（含端侧 `local-llama`）、内置端侧模型按需下载与运行态治理、主窗口「设置」页（模型与接口 / 翻译角色 / 业务备份）与 `Ctrl+P` 快捷切模型  
> **上游依据**：`docs/adr/0013-provider-pool-and-zero-tuning-model-config.md`、`docs/adr/0019-local-llm-utility-process-runtime.md`、`docs/contracts/architecture.md`（B-01 v1.3）、`docs/contracts/data-model.md`（v2.3）、`docs/contracts/prompt-contract.md`（v1.3）、`docs/specs/personas-spec.md`、`docs/specs/two-phase-word-lookup-spec.md`

---

## 1. 目标与边界

对齐主流 Agent / AI 桌面客户端的模型配置习惯，同时坚守翻译软件的简洁高效定位：

- **Phase A（服务商池 + 场景模型指派 + 零高级调参 + 翻译角色管理）**：
  1. 模型配置采用**「服务商池 + 场景指派」两层解耦**：用户维护 1~N 个服务商（内置主流预设 + 自定义兼容），填一次 API Key 即可为**主翻译模型**与**阶段 2 语境决策模型**分别指派任意符合能力的模型（默认决策跟随主模型）。
  2. 通过内置协议适配器支持通用 OpenAI 兼容模型（OpenAI / OpenRouter / Google Gemini 官方兼容端点 / DeepSeek / Ollama / 自定义兼容）、TypeSafe AI（System One 专有极速决策协议）与 **Snapword 端侧引擎**（系统内置不可删除服务商 `snapword-local`，协议适配器 `local-llama`，经独立 `utilityProcess` `@app/local-llm-service` 本地离线运行 `Qwen3.5-2B/4B`），兼顾开箱即用离线翻译与云端自由混搭。
  3. **彻底移除用户侧高级调参**（采样温度、推理强度、超时时间、`max_tokens` 均不暴露给用户），由请求层内置最佳实践（温度恒 `0`、固定超时、思考链自动抑制与静默降级）。
  4. **极简存储归口**：模型服务商与指派单归口设备本地 `config.json`（不双写 `vocab.db`）；本机 API Key 走轻量 `secrets.json`（Windows DPAPI 按 `providerId` 映射加密，绝不回传明文/密文）；内置端侧模型权重与下载状态归口本机 `%APPDATA%/Snapword/local-models/models/`，同样绝不进入备份快照或跨端同步；不做旧版平铺字段的历史迁移兼容层。
  5. `personas` 表承载自定义翻译角色（CRUD + 设为默认），默认角色指针存 `setting['persona.defaultId']`。
- **Phase B（纯业务数据单文件备份与迁移）**：
  1. 一键导出单文件 JSON 快照，仅包含业务数据与非敏感偏好（`vocabulary`、`terms`、`personas`、`settings`）。
  2. **绝不包含 API Key、服务商凭据或迁移口令加密流程**；换机导入快照后，在设置页重新填写对应服务商的 API Key 即可。
  3. 导入前校验并展示统计预览，提供**「智能合并（默认，复用 `data-model.md` §9.4 LWW 规则）」**与**「完整覆盖」**两种模式；导入前自动备份当前 `vocab.db`，单事务失败自动回滚。
- **Phase C（云盘目录自动多端同步，后续演进）**：数据库业务表与 `setting` 表继续保持 LWW 同步元数据，模型服务商与凭据永不参与跨端同步。

---

## 2. 存储归口契约

### 2.1 `vocab.db`（可同步、可备份的业务数据与非敏感偏好）

| 存储位置      | 键 / 列                                                                                                                               | 说明                                                                                                                   |
| :------------ | :------------------------------------------------------------------------------------------------------------------------------------ | :--------------------------------------------------------------------------------------------------------------------- |
| `setting` 表  | `ui.theme`、`ui.language`、`lookup.mode`、`persona.defaultId`                                                                         | 仅存非敏感通用偏好；不再存储任何 `api.*` 或 `judge.*` 模型配置项，每键携带 `updated_at` / `rev` / `origin_device`      |
| `personas` 表 | `id` (PK), `name` (≤12), `prompt` (≤300), `is_system`, `sort_order`, `created_at`, `updated_at`, `rev`, `deleted_at`, `origin_device` | 初始化内置不可删角色 `sys-default`（「通用技术」）；默认角色由 `setting['persona.defaultId']` 指向，避免合并双默认冲突 |

### 2.2 `config.json` 与 `secrets.json`（仅本机存储，不入库、不进备份）

- **设备本地配置（`config.json`）**：
  - 常规本机项：`minimizeToTray`、`closeBehaviorConfirmed`、`autoCheckUpdate`、`autoLaunch`、`hotkey`、`dotShowLogo`、`dotInverted`、`serverCounter`；
  - 模型服务商池：`providers: Array<{ id: string; name: string; protocol: 'openai-compatible' | 'typesafe-systemone' | 'local-llama'; baseUrl: string; models: string[] }>`；
    - 其中系统内置服务商 `snapword-local`（「Snapword 端侧引擎」，`protocol: 'local-llama'`、`baseUrl: ''`、免 API Key）始终存在于服务商池中，不可删除、不可修改协议/地址/凭据，其 `models` 由主进程按 `<userData>/local-models/models/` 已校验落盘的模型动态解析；
  - 场景模型指派：`primaryModel: { providerId: string; modelId: string } | null`、`judgeModel: { providerId: string; modelId: string } | null`（`null` 表示跟随主翻译模型）。当已指派的端侧模型被删除时，主进程自动级联回退受影响的场景指派：若 `primaryModel` 引用该模型则回退为 `null`（未选择），若 `judgeModel` 引用该模型则回退为 `null`（跟随主翻译模型）。
  - 旧版平铺字段（`apiBaseUrl` / `apiModel` / `apiTemperature` / `apiTimeoutMs` / `judgeProvider` / `judgeBaseUrl` / `judgeModel`）由 Zod Schema 静默忽略，不维护历史迁移代码。
- **本机端侧模型目录（`%APPDATA%/Snapword/local-models/models/`）**：
  - 仅存放按需下载并经 64 位 SHA-256 校验通过的 GGUF 权重文件、已安装清单 `manifest.json` 与下载期断点续传临时文件 `*.part`；不随安装包分发，不进入业务备份导出与云同步。
- **本机敏感凭据（`secrets.json`）**：
  - `deviceId`（每机自动生成 UUIDv4）、`settingMigrated`、`providerKeysEncrypted: Record<string, string>`（键为 `providerId`，值为 base64 DPAPI 密文）。
- **安全铁律**：
  - `safeStorage.isEncryptionAvailable() === false` 时，拒绝将明文 Key 落盘，返回明确错误提示改用环境变量。
  - `config:get` 永远不向渲染进程返回明文或密文 Key，仅为每个服务商返回脱敏状态 `apiKeyStatus`（`{ configured, masked, source: 'saved' | 'env' | 'unset' }`）。
  - **零硬编码厂商兜底**：移除旧版 `token.sensenova.cn/v1` / `sensenova-6.8-flash-lite` 默认值；全新安装未配置服务商时，本地词典仍 0ms 离线可用，触发远端翻译时明确引导至设置页添加服务商。

---

## 3. 服务商池、内置协议适配器与交互规范

### 3.1 内置协议适配器与主流预设

| 协议适配器           | 端点 / 运行时规范                                                                            | 能力标签                 | 内置服务商预设（选即填入默认 Base URL 与常用推荐模型）                                                                                            |
| :------------------- | :------------------------------------------------------------------------------------------- | :----------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------ |
| `openai-compatible`  | `POST {baseUrl}/chat/completions`<br>`GET {baseUrl}/models`                                  | `['translate', 'judge']` | **自定义（OpenAI 兼容）**（覆盖 OpenAI / OpenRouter / Google Gemini 官方兼容端点 / DeepSeek / Ollama 本地免密钥 / 任意中转站，用户自填 Base URL） |
| `typesafe-systemone` | `POST {baseUrl}/v1/systemone`<br>`GET {baseUrl}/v1/models`                                   | `['judge']`              | **TypeSafe AI（System One）**（`https://api.typesafe.ai`，默认推荐 `jev-latest`）                                                                 |
| `local-llama`        | 端侧 `utilityProcess`（`@app/local-llm-service` + `node-llama-cpp`），免 Base URL 与 API Key | `['translate', 'judge']` | **Snapword 端侧引擎**（系统内置不可删除 `snapword-local`，支持按需下载的内置 `Qwen3.5-2B` / `Qwen3.5-4B`）                                        |

- 数据模型预留 `protocol` 字段以便未来按需扩展原生协议（如 Anthropic Messages）；本期实现以上 3 个适配器（协议与能力表真源在 `packages/shared/src/constants/model-presets.ts`）。
- 具备 `['judge']` 单一能力的服务商不会出现在「主翻译模型」与翻译卡片重译气泡的「模型」下拉选项中，避免误选；`snapword-local` 在尚未安装任何本地模型时不出现在可用指派下拉中，下载任一模型后即刻可见并可与云端模型自由混搭。

### 3.2 设置页交互与 `Ctrl+P` 快捷切换

- **设置页「模型与接口」上下两段式布局**：
  1. **顶部「当前模型指派」卡片**（仅两行下拉，改选即生效，无保存按钮）：
     - **主翻译模型**：按服务商分组列出所有已配好且具备 `translate` 能力的模型；
     - **语境决策模型**：第一项固定为 **「跟随主翻译模型（默认）」**，其余列出所有已配好且具备 `judge` 能力的模型（含通用轻量小模型与 TypeSafe System One）。
  2. **中部「Snapword 端侧引擎」管理卡片（`LocalEngineCard`）**：
     - 顶部实时展示引擎运行态徽标（未下载 / 已休眠 / 唤醒中 / 切换中 / 运行中 / 异常）、当前硬件加速后端标签（`Vulkan GPU` / `Metal GPU` / `CPU` 及 GPU 异常自动降级纯 CPU 提示）与「立即释放内存」手动休眠按钮，同时汇总已安装端侧模型的总磁盘占用；
     - 列出内置两档 `Qwen3.5` `Q4_K_M` 端侧模型（`qwen3.5-2b` 极速轻量档 / `qwen3.5-4b` 均衡高质档，体积、硬件建议、下载源与 64 位 SHA-256 校验值真源在 `packages/shared/src/constants/local-models.ts`）；
     - **按需下载与完整性校验**：点击下载前执行 `1.2×` 剩余磁盘空间预检；默认优先从国内直连主源（ModelScope）拉取，主源不可用时自动故障转移至备用源（HuggingFace）；基于 HTTP `Range` + `.part` 临时文件支持断点续传（兼容 206 续传与 200 重写）；下载中展示实时进度（百分比、已下载/总大小、速率）并支持随时取消；传输完毕执行流式 SHA-256 校验，通过后原子 `rename` 落盘并更新 `manifest.json`（校验失败自动清理损坏 `.part`）；
     - **模型使用与删除**：已安装模型支持一键「设为默认主翻译模型」与删除（若被删模型当前驻留在推理子进程内存中，先卸载释放文件句柄锁再删除，并自动级联回退 `primaryModel` / `judgeModel` 场景指派）。
  3. **下方「模型服务商」管理区**：
     - 服务商列表展示状态标签（系统内置 / 已配置 / 本地免密钥 / 环境变量覆写 / 未填密钥），点击 `+ 添加服务商` 可选预设或新建自定义兼容服务商；
     - 对内置 `snapword-local` 展示「系统内置」「内置端侧 · 免密钥」与「测试连接」，隐藏「配置」编辑与删除入口；
     - 普通云端/自定义服务商配置仅暴露 4 项：**名称**、**Base URL**、**API Key**（DPAPI 加密保存，带清除密钥按钮，Ollama 等本地回环端点可空）、**模型列表**（支持点「拉取模型」调上游 `/models` 搜索勾选 + 直接手输模型 ID 添加），附带「测试连接」按钮。
- **端侧引擎预热、空闲自动卸载、GPU→CPU 自动降级与双窗口状态提示**：
  - **冷启动零负载**：应用冷启动时不 fork 子进程、不加载任何 GGUF 模型权重；
  - **两类无感预热与双档空闲卸载**：
    1. 设置页将场景指派切换至 `snapword-local` 时，后台静默预热对应模型（提前消化首次 Shader 编译与上下文初始化）；
    2. 划词圆点浮现（`dot_shown`）且当前端侧运行态为 `stopped` 时，经 microtask 触发后台投机预热（绝不阻塞圆点显示）；
    3. 投机预热后若未收到实际翻译请求，连续空闲 **2 分钟**自动卸载并退出子进程快速归还内存；正常翻译完成后，连续空闲 **10 分钟**自动卸载并退出子进程；用户亦可随时在设置页点击「立即释放内存」手动卸载退出；
  - **单模型串行切换**：同一时刻最多常驻一个端侧 GGUF 模型；若主翻译与语境决策分别指向不同端侧模型，按需串行切换并在状态中反映「切换中」；
  - **GPU→CPU 自动降级**：Windows 默认优先 Vulkan（排除 CUDA）、macOS 优先 Metal；若 GPU 初始化失败、显存 OOM 或驱动异常导致子进程崩溃，监督器自动在**本次运行内**持续降级为纯 CPU 并重试，同时经粘性通道广播降级状态，设置页展示清晰提示；
  - **双窗口状态同步**：主窗口设置页订阅 `IPC_CHANNELS.LOCAL_MODEL_EVENT_RUNTIME_STATUS`（`'local-model:event:runtime-status'`，粘性状态通道，挂载即得最新快照）实时展示运行态与硬件后端；翻译卡片在本次请求使用 `snapword-local` 且引擎处于唤醒/切换、尚未收到首包流式片段或本地词典结果时，于骨架态展示轻提示「正在唤醒本地模型…」，首包到达后无缝切回正常译文/词典展示。
- **`Ctrl+P >` 命令面板快捷切换**：提供「切换主翻译模型」快捷指令，可在已配置模型（含已安装的端侧模型）间一键切换全局默认主翻译模型。
- **翻译浮卡重译气泡按需切模型**：`440×320` 翻译浮卡顶栏与底栏保持极简不常驻模型切换器；点击底栏「重译」弹出的重译气泡内，与「角色」下拉并排提供「模型」下拉（按服务商列出所有已配置且具备 `translate` 能力的模型，含已安装的端侧模型，默认指向当前主翻译模型），切换后**仅对本次重译生效，不改全局默认**。

### 3.3 零高级调参与配置优先级

- **生效优先级**：开发者调试环境变量（`SNAPWORD_API_*` / `OPENAI_API_KEY` / `SNAPWORD_JUDGE_*`）> 设置页服务商与场景指派 > 未配置。
- **零用户侧调参**：UI 与用户配置彻底移除 `temperature`、`reasoning_effort` / thinking、`timeoutMs`、`max_tokens`；请求层恒定锁定 `temperature=0`、主翻译超时 `30s`、决策与测试连接超时 `10s`，并自动尝试关闭思考链且在 HTTP 400 不支持时静默降级（详见 `docs/contracts/prompt-contract.md` v1.3）。
- **实时生效**：`TranslationService` 每次请求按次解析当前指派的服务商与最新凭据，修改配置后无需重启应用。

---

## 4. 业务备份与迁移包格式（`schemaVersion: 1`）

```json
{
  "schemaVersion": 1,
  "exportedAt": "2026-12-08T01:00:00.000Z",
  "deviceId": "uuid-v4",
  "vocabulary": [],
  "terms": [],
  "personas": [],
  "settings": []
}
```

- **不含任何模型凭据与迁移口令**：快照文件严格仅含生词本、术语表、翻译角色与非敏感偏好设置；导出与导入流程均不询问或处理 API Key 与加密口令。
- **导入能力**：
  - 校验预览（返回生词数、术语数、角色数、设置项数）；
  - 模式选择：`merge`（默认，按 `(updatedAt, rev, originDevice)` LWW 合并）或 `overwrite`（清空替换）；
  - 导入前自动备份当前 `vocab.db` 为 `.bak-<timestamp>`，事务失败自动回滚。
