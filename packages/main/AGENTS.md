# @app/main AGENTS.md — 主进程架构与执行规则

> 全局红线与全仓任务路由见 [根 AGENTS.md](../../AGENTS.md)。本文件为该包架构与日常开发规则的唯一真源；新增业务领域代码骨架见[专用 SOP](../../.agents/rules/main-domain-sop.md)。

## 1. 分层架构与隐形陷阱

主进程严格遵循 Controller / Service / Module 三层单向流动架构：

| 目录/切片                                | 核心职责                                                                                                                                                                      | 依赖方向与约束                                                                     | 隐形陷阱 / 机器门禁                                                                                                  |
| :--------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------- |
| `controllers/`                           | 统一监听 IPC、声明式挂载 Schema 与转发 Service                                                                                                                                | 依赖 `services/`、`telemetry/`、`@app/shared`                                      | 必须集中在 `controllers/index.ts` 显式挂载，严禁裸写 `ipcMain.handle`                                                |
| `services/`                              | 纯业务逻辑与 Node.js / Electron 原生 API 调用                                                                                                                                 | 纯数据输入/输出，**严禁**感知 IPC 协议细节                                         | 单例对象导出（`export const xxxService = new XxxService()`），保持无状态                                             |
| `db/`                                    | SQLite 数据库底座与仓储层（Drizzle ORM + node:sqlite）                                                                                                                        | 纯底层数据访问，为 Service 层提供领域模型契约                                      | 双连接模型（迁移关外键、运行时开外键与 WAL）、setting.key NOT NULL 防御、事务禁异步                                  |
| `modules/capture-supervisor.module.ts`   | 取词服务监督器：按包名 `require.resolve('@app/capture-service')` fork utilityProcess，管握手/心跳/重启/优雅退出                                                               | 主进程侧唯一取词入口，**禁止** import 该包任何值                                   | 握手 5s 超时、崩溃退避重启、退出前 shutdown 兜底；解析失败只降级不崩主进程                                           |
| `modules/local-llm-supervisor.module.ts` | 端侧推理监督器：按包名 `createRequire(__filename).resolve('@app/local-llm-service')` 按需 fork utilityProcess，管握手/预热/单实例切换/空闲卸载/GPU→CPU 降级/退避重启/优雅退出 | 主进程侧唯一端侧推理入口，**禁止**运行时 import 该包任何值（仅允许 `import type`） | 冷启动不加载权重；预热 2min 快收 / 翻译 10min 空闲退出；GPU 失败或驱动崩溃本次运行持续降级 CPU；崩溃退避上限防死循环 |
| `modules/`                               | 实现 `AppModule` 接口的横切系统切片（窗口、托盘、CSP、单实例）                                                                                                                | 由 `ModuleRunner` 在 `index.ts` 中按序装配，经 `whenReady()` 显式等待就绪          | 依赖生命周期时序，末窗口行为由 `runtime/app-lifecycle.ts` 裁决                                                       |
| `telemetry/`                             | 基于 AsyncLocalStorage 的 W3C Trace 全链路追踪 + 事件循环滞后采样                                                                                                             | 提供 `handleTraced` IPC 注册原语                                                   | 统一承载封包解包、Zod 校验、W3C span 追踪与 `Result<T>` 异常兜底                                                     |
| `runtime/`                               | 模块微内核装配原语与退出裁决：`app-module.ts` / `module-context.ts` / `module-runner.ts` / `app-lifecycle.ts`                                                                 | 不依赖 `controllers/`、`services/`                                                 | 非三层业务目录；根级 `index.ts` 是唯一装配入口，禁止再往 `src/` 根级新增文件                                         |
| `env/`                                   | 进程环境与本地化基座：`runtime-env.ts`（环境判定与快照）/ `globals.d.ts`（编译期全局声明）/ `i18n.ts` / `app-init-config.ts`                                                  | 仅依赖 `@app/shared` 与 `electron`                                                 | 非三层业务目录；`globals.d.ts` 被 `modules/sentry.module.ts` 以 `/// <reference>` 引入，改路径需同步                 |

**文件命名约定**：非 React 组件的 `.ts` 一律 kebab-case（`app-module.ts`、`runtime-env.ts`、`*.controller.ts` / `*.service.ts` / `*.module.ts`）。

**辅助目录**：`errors/`（`app-error.ts` 的 `AppError` 体系）与 `constants/`（主进程内部常量）不在上表约束内。

## 2. 核心架构铁律

1. **单向调用禁止逆流**：依赖链路严格遵循 `IPC 事件 ➔ Controller ➔ Service`，Service 严禁引入 `ipcMain`、`IpcMainInvokeEvent` 或向渲染端回推消息。
2. **入参必须通过 Zod 校验**：Controller 通过 `handleTraced(channel, { schema }, handler)` 声明 `@app/shared/schemas` 校验模型，非法入参由 `handleTraced` 统一以 `ErrorCode.VALIDATION_ERROR` 拦截。
3. **IPC 返回值由 `handleTraced` 统一包装为 `Result<T>`**：Controller 处理器直接返回纯业务数据 `R` 或抛出 `AppError`；`handleTraced` 自动包装为 `Result<R>` 并注入 `traceId`，严禁向前端泄露未捕获异常。
4. **统一经 handleTraced 显式注册**：所有通信入口命名为 `register<Domain>Controllers()` 并在 `controllers/index.ts` 挂载。
   - **架构唯一豁免**：`IPC_CHANNELS.DIAGNOSTICS_LOG` 作为日志落盘底层管道，通过 `handleTraced(IPC_CHANNELS.DIAGNOSTICS_LOG, { schema: logInputSchema, trace: false }, ...)` 豁免 span 与 IPC 调试日志，避免递归自噪，同时仍统一解包 `TracedIpcPayload`、校验入参并包装 `Result`。

## 3. Anti-Patterns（避坑清单）

- **Controller 越界实现业务** — 在 Controller 中写复杂计算、文件读写或数据库操作；业务必须下沉到 Service。
- **绕过 `handleTraced` 裸注册或返回裸 Error** — 所有通道必须经 `handleTraced` 注册，由其统一将业务异常（`AppError`）与未知异常收敛为带 `ErrorCode` 的 `Result<never>`，杜绝向渲染端抛出未捕获 Promise rejection。
- **反向依赖 Renderer 源码** — 主进程代码仅消费 `@app/shared`，严禁 import 渲染层源码（唯一例外：`index.ts` 装配时经 `require.resolve` 动态定位编译产物 HTML 物理路径）。
- **为单测生硬抽离微型纯函数** — 严禁为了所谓的“测试方便”破坏面向对象/深模块封装，将类的私有分类、状态映射或策略逻辑生硬剥离成外部微型文件（如原 `updater-classify.ts`、`csp-policy.ts`）；应当通过构造函数可选注入底层依赖测试接缝（Dependency Injection），由公开 API（如 `service.check()`）驱动端到端单元测试。
- **窗口模块间越权操纵** — 窗口模块（如 `HomeWindowModule`、`UpdaterWindowModule`）自治管理自身生命周期，严禁在一个窗口关闭时跨模块显式销毁其他窗口；所有原生窗口的创建与销毁收敛至 `window-registry` 集中感知与清理。
- **主窗口 / 更新窗口首帧语言 query**：`HomeWindowModule` 与 `UpdaterWindowModule` 在 `loadURL` / `loadFile` 时把 `getAppConfigStore().get('language')` 经 `parseLanguageMode` 收窄后写入 `STARTUP_LANGUAGE_QUERY_KEY`（`'language'`）查询参数；渲染入口挂载前读它激活语言包，不另造 IPC 预取链路。
- **漏配 external 导致打包污染** — 主进程生产依赖必须 100% 排除在 bundle 之外：`packages/main/vite.config.ts` 从 `package.json` 的 `dependencies` 自动生成 `rolldownOptions.external`（外加固有 `electron`；门禁：CI `pnpm verify:prebuild`；`@sentry/electron`/`electron-log`/`zod` 经 `ssr.noExternal` 主动内联除外）。新增运行时依赖进 `dependencies`，纯 JS 内联依赖进 `devDependencies`。`@app/capture-service` 与 `@app/local-llm-service` 必须在 `dependencies` 里，才能被 external 掉并由 `require.resolve` 在运行时定位。
- **把 utilityProcess 服务并回主进程** — 取词子进程（`@app/capture-service`）与端侧推理子进程（`@app/local-llm-service`）均为独立包的唯一产物，主进程只按包名 fork、**不 import 它们的任何运行时值**，主进程构建里也只允许一个入口（`src/index.ts` → `dist/index.cjs`）。历史上取词服务曾是主进程的第二个构建入口（`vite.capture.config.ts` + `vite.shared.config.ts`）：一旦两次构建共享 chunk，打包器会把 `zod`/`@app/shared` 折进 `index` chunk，令子进程产物反向 `require('./index.cjs')`，把整段主进程 bootstrap（`app.whenReady`、`UpdaterService` 等）拖进 utilityProcess 而崩溃。根因已由 [ADR-0012](../../docs/adr/0012-capture-service-package.md) 与 [ADR-0019](../../docs/adr/0019-local-llm-utility-process-runtime.md) 从结构上消除，别再把它们改回同一构建。

## 4. 模型服务商池与零调参请求层（ADR-0013）

- **服务商池域落位**：服务商池 CRUD 与场景指派统一由 `services/config.service.ts` 承载（`createProvider` / `updateProvider` / `deleteProvider` / `setProviderApiKey` / `updateModelAssignments` / `reconcileRemovedLocalModel`，及运行时解析 `getEffectiveModelRuntimeConfig(translateOverride?)` / `resolveOverrideEndpoint`）；并维护系统内置不可删除的端侧服务商 `snapword-local`（协议 `local-llama`、Base URL 为空、免 API Key、经可注入解析器动态反映已安装模型，拒绝删除与篡改协议/地址/凭据，绝不进入 JSON 备份导出）；`controllers/config.controller.ts` 注册六通道（`CONFIG_PROVIDER_CREATE` / `CONFIG_PROVIDER_UPDATE` / `CONFIG_PROVIDER_DELETE` / `CONFIG_PROVIDER_SET_API_KEY`、`CONFIG_UPDATE_MODEL_ASSIGNMENTS`、`CONFIG_FETCH_MODELS`），连通性测试复用 `CONFIG_TEST_CONNECTION`；服务商池与指派变更后统一经 `CONFIG_EVENT_CHANGED` 广播最新 AppConfig。模型域字段已从 SQLite `setting` 表白名单移出（`SYNCABLE_FIELD_MAP` 仅余 theme / language / wordLookupMode / defaultPersonaId），服务商池与指派单归口本机 `config.json`。
- **端侧模型按需下载、预热与运行态治理（#108 / #110）**：`services/local-model-download.service.ts`（无状态单例、零 IPC 依赖，支持注入 `fetchFn` / `modelsDir` / `diskSpaceChecker` / `catalog` / `configService`）负责 1.2× 磁盘空间预检、ModelScope 主源 → HuggingFace 备源故障转移、基于 HTTP `Range` 的 `.part` 断点续传（兼容 206 续传与 200 重写）、节流进度事件、全新下载边写边算 SHA-256（1MB 缓冲，断点续传仍完整校验）通过后原子 `rename` 至 `<userData>/local-models/models/`（失败自动清理损坏 `.part`，取消/删除先等写入流关闭防 Windows `EBUSY`）、已安装清单与 manifest 内存缓存（写入/删除失效并支持 `refreshInstalledCache` / `getCatalogSnapshot` 磁盘双重核验）以及删除后级联回退 `ConfigService` 场景指派；`controllers/local-model.controller.ts` 经 `handleTraced` 注册 `LOCAL_MODEL_*` 六通道（含 `LOCAL_MODEL_GET_RUNTIME_STATUS` / `LOCAL_MODEL_RELEASE_RUNTIME`）、将解析器接线至 `ConfigService` 与 `LocalLlmSupervisorModule`、删除当前加载模型或删空全部模型时释放退出子进程并刷新运行态（防 Windows 句柄锁与滞留 `ready`）、监听 `CaptureSupervisorModule` 的 `dot_shown` 经 `ConfigService.getModelAssignmentsSnapshot()`（免 DPAPI 解密）触发 `stopped` 态后台投机预热（`prewarm`），并广播 `LOCAL_MODEL_EVENT_PROGRESS`、`LOCAL_MODEL_EVENT_RUNTIME_STATUS` 与 `CONFIG_EVENT_CHANGED`；`controllers/config.controller.ts` 复用 `resolveLocalPrewarmTarget` 在 `CONFIG_UPDATE_MODEL_ASSIGNMENTS` 指向 `snapword-local` 时同步后台静默预热以提前消化首次 Shader 编译。
- **密钥存储纪律**：`secrets.json` 为按 `providerId` 索引的 DPAPI 密文映射（`providerKeysEncrypted: Record<string, string>`）；删除服务商联动清理其密文，`resetConfig` 清空全部服务商密钥（保留 `deviceId`）；`safeStorage` 不可用时拒绝明文落盘；明文与密文永不回传渲染进程，渲染层仅见脱敏 `apiKeyStatus`；`getConfig` 一次性批量解密各服务商密钥建 Map 后统一重建脱敏状态（避免逐条跨进程 DPAPI 解密的 N+1）。
- **env 调试覆写**：`SNAPWORD_API_*` / `SNAPWORD_JUDGE_*` / `OPENAI_API_KEY` 环境变量为最高优先级开发者覆写（仅覆盖凭据或端点，不落盘），设置页脱敏状态 `source` 标 `env`；本地回环端点（`localhost` / `127.0.0.1`）无 Key 时跳过鉴权并省略 `Authorization` 头。
- **协议分支只许在适配器层**：所有模型协议调用语义（HTTP URL 拼装、Bearer 头、请求体、SSE 解析、双协议降级，以及 `local-llama` 经 `LocalLlmSupervisorModule` 零网络调用端侧推理子进程）统一收敛在 `services/protocol-adapter.service.ts`，经 `getProtocolAdapter(protocol)` 按 shared `MODEL_PROTOCOL_CAPABILITIES` 能力表分发；Service 层严禁再散写协议分支（`if protocol === ...` 手拼 URL/头）。新增协议 = 实现一个无状态适配器对象 + 注册表扩项 + shared 能力表扩项，能力不满足的场景由 `assertProtocolCapability` 在指派与请求两层拒绝（如 typesafe-systemone 不可被指派为主翻译 / modelOverride）。
- **零调参常量锁死**：temperature 恒 0；超时锁定主翻译 30s（`TRANSLATE_TIMEOUT_MS`）、语境决策与连通测试/拉模型 10s（`JUDGE_TIMEOUT_MS` / `CONNECTIVITY_TIMEOUT_MS`）；这些是适配器层内部常量，不入 Schema、不入用户配置。
- **思考链/JSON Schema 400 静默降级**：默认尝试携带思考链关闭参数与 response_format；HTTP 400 命中不支持参数特征时，按端点维度（baseUrl 键）在**本次运行内**记忆并自动去掉该字段重试（`AdapterCallContext.quirks`，每次翻译/测试运行新建），不落盘、不跨请求复用。
- **modelOverride 逐请求解析**：`ConfigService.getEffectiveModelRuntimeConfig(translateOverride?)` 承担仲裁（env 目标 > override > 场景指派；env 仅覆盖凭据时 override 端点 + env Key），永不写回持久化 `primaryModel`；校验类 `AppError` 一律向上透传。
- **翻译链路按次解析**：`TranslationService.translate()` 每次调用经 `resolveRuntimeConfig(input.modelOverride)` 解析一次并创建 `TranslationRun`（runtime + 本次兼容记忆）贯穿全链，严禁在子方法内重复解析。

## 5. 新增业务领域流程路由

仅在新增主进程业务领域时，按[新增业务领域 SOP](../../.agents/rules/main-domain-sop.md) 编写 Service、Controller 并集中挂载；日常修复和维护继续遵循本文件 §1–3。

## 6. 提交前门禁

- 通用验证门禁与命令见根 [AGENTS.md](../../AGENTS.md) §5。
- 修改主进程生产依赖或 Vite 配置时，按根 AGENTS.md §5 的预构建检查项执行。

## 7. 卡片窗口驻留、置顶与取词失败兜底（spec #93）

- **永不自动关窗**：卡片只由用户主动关闭（关闭按钮 / `Esc`）或被新内容替换；主进程**不再**注册由外部点击、前台应用切换、主窗口获焦、窗口 `blur` 触发 `hideCard()` 的任何监听，也废除了「拖离 6 DIP 自动防误关」副作用（`moved` 仅记忆 `lastDraggedPosition`）。删除 `card-anti-close.ts` 状态机后，卡片自身只剩 `isPinned` 一个驻留状态。
- **`alwaysOnTop` 由图钉独占**：创建窗口默认 `alwaysOnTop: false`；`setPin(pinned)` 是唯一的持久改写入口（同步内存态 + `win.setAlwaysOnTop`）；`showCard()` 在未置顶态执行瞬态抬升（`setAlwaysOnTop(true)` → `showInactive()` → 复位 `false`），不夺焦地浮现于前台窗口之上，切去其他应用后自然退居底层。
- **关窗 / 切主窗不中止请求**：`hideCard()` 与 `openInHome()` 不中止任何在途请求（协调器不提供按来源中止能力）；请求生命周期归请求协调器，跨窗口交接靠 `requestId` 续接。
- **热键节流**：`handleHotkey()` 入口按 `HOTKEY_DEDUPE_WINDOW_MS`（300ms，`@app/shared` 单点真源）节流，窗口内连按直接忽略。
- **取词失败结构化**：`capture-supervisor.module.ts` 的 `capture_error` 分支统一 reject `CaptureProbeError`（携带 `code: CaptureErrorCode` / `processName` / `retryable`），非枚举码窄化为 `Internal`；调用方用 `CaptureProbeError.fromUnknown(err)` 归一化任意抛出物。
- **可译性判据链单点**：`card-shortcut.ts` 的 `assessTranslatableText(text, minRatio?)` 是「空 → 超长 → 非英文 → 可译（word/sentence）」的唯一实现，`resolveSelectionDispatch` 与 `evaluateClipboardFallback` 只做结果映射；长度判定**先于**英文占比（超长已是终态，避免对数十 KB 文本先跑 `replace(/\s+/g)` + `match(/[a-zA-Z]/g)` 的全量分配）。引导态文案一律由渲染层产出，主进程只下发结构化 `clipboardFallback`，不得再维护文案表。
- **剪贴板兜底判定**：`card-shortcut.ts` 的纯函数 `evaluateClipboardFallback(rawText, mode, minRatio?)` 承担 empty / non_english / too_long / auto_translate / ready_preview 全分支判定（`MAX_TRANSLATABLE_CHARS` / `MAX_TRANSLATABLE_CHARS_LABEL` 均来自 `@app/shared/constants/preferences`，与选区 schema 校验同源，`card-shortcut.ts` 不再自定义常量）；`PasswordField` 安全硬拦截**绝不** `clipboard.readText()`，其余失败单次只读并经评估器路由为自动开译（`inputSource: 'clipboard'`）或引导态。
- **隐私铁律**：剪贴板与选中原文严禁入日志，只允许记录 `status` / `charCount` / `code` / `processName` 等元数据；`CARD_READ_CLIPBOARD` 同样是用户显式触发的一次性只读，不得改为后台监听。

## 8. 翻译请求协调器（去重合并 / LRU 缓存 / 一停全停）

- **唯一入口**：`controllers/translation-coordinator.ts` 导出 `TranslationCoordinator` 与纯函数 `buildTranslationDedupeKey`；`translation.controller.ts` 只做「解析语义目标 → 委托协调器 → 广播事件」的装配，不得在控制器内重写请求生命周期。
- **语义指纹**：`mode` + `normalizeDedupeText(text)` + `normalizeDedupeText(context)`（仅 word）+ 解析后 `personaPrompt` + 解析后主模型 `providerId/modelId` + 解析后 judge 模型（仅 word 且 `two-phase`）+ `lookupMode` + `termService.getRevision()`（仅 sentence）。改动任一维度都会令在途合并与缓存失效，禁止精简维度。文本归一化统一引用 `@app/shared/utils/text` 的 `normalizeDedupeText`（仅 `trim()`），与渲染层「是否同一任务」判据同源——两侧口径分叉会造出孤儿请求。键体对规范化元组取 `sha256` 后返回固定 64 位 hex，禁止把原文 / 角色 prompt 全文内联成 Map 键（200 条 LRU 会常驻数 MB 纯文本）。
- **三层去重**：`inFlightByKey` 在途 Single-Flight（复用同一 `requestId` 并 `queueMicrotask` 回放 `localReady → decided → accumulatedChunks` 快照）→ `completedCache` 本次运行 200 条纯内存 LRU（`TRANSLATION_CACHE_MAX_ITEMS`，命中异步推一次 `FINISH`，不写重复历史）→ `bypassCache: true` 强制新请求并覆盖缓存。
- **落库唯一**：每次上游请求只写一条 `translation_history`（在途合并的第二个调用方不再写）；只有完整成功结果入缓存，失败 / 中止绝不入缓存。
- **多窗口广播与定向单播**：实时 chunk / finish / error / aborted 统一经 `emitTranslationEvent(channel, payload, requester)` 双播到存活的 `CARD` 与 `HOME`（卡片 → 主窗口接管依赖它），渲染层各自按 `requestId` 过滤。**唯一例外是「异步向 `event.sender` 回放快照」与「缓存命中 FINISH」**：这两类必须经协调器的 `emitToRequester(requester, …)` 单播给发起方窗口，否则另一窗口在「等待 requestId 返回」的窗口期会认领任意 `requestId`，把别人的结果渲染到自己卡片上；定向目标窗口已销毁时静默丢弃，不得退回广播。
- **发起方标识必须容得下未注册窗口**：`requester` 由 `translation.controller.ts` 的 `resolveTranslationRequester(ctx)` 产出——注册窗口取 `ctx.windowName`，注册表之外的窗口（主进程直建的卡片窗口 / 未来动态窗口）退回 `win#<BrowserWindow.id>`。广播只覆盖注册窗口，这类窗口的事件必须在双播之外再直投其 `webContents`；否则它发起的请求会「主进程跑完、页面永远收不到」，退化为永久骨架屏（`e2e/helpers/card.ts` 即此路径）。注册窗口名已在双播中覆盖，不得重复派发。
- **终止语义**：`translation.abort({ requestId, reason })` → 中止上游 + 清 `activeRequests`/`inFlightByKey` + 广播 `TRANSLATION_EVENT_ABORTED`；`user_stopped` / `superseded` 落 `status:'aborted'` 历史（未收到首包时写结构化空结果），`app_quit`（`before-quit` 全量中止）不落库。按来源中止的旧接口已随调用方下线一并删除。

## 9. 网页翻译持久化（B-03 v2.5 / spec #115）

- **两张表**：`translation_cache`（段落级译文缓存，key = `sha256(原文 + "\u0000" + 模型)`，`context_version` 世代校验，TTL 7 天 + 5,000 条 FIFO）与 `page_translation_history`（网页翻译记录，两步 upsert + 同 url 30 分钟窗口累加 + 500 条 FIFO，不存原文与译文）；schema 真源在 `db/schema.ts`，迁移由 `drizzle-kit generate` 产出（TEXT PRIMARY KEY 的显式 `NOT NULL` 沿用 #6165 补丁）。
- **仓储与服务**：`db/repository.ts` 提供 `TranslationCacheRepository` / `PageTranslationHistoryRepository`；`services/translation-cache.service.ts` 计算 `context_version = hash(PROMPT_CONTRACT_VERSION + terms.max(updated_at) + personas.max(updated_at))`（`PROMPT_CONTRACT_VERSION` 真源在 `@app/shared/constants/prompt-contract.ts`），`services/page-translation-history.service.ts` 封装 upsert 与只读列表。两表与桌面端 200 条本次运行内存 LRU 完全正交、互不读写。
- **启动清理**：`DatabaseModule.enable()` 在迁移完成后执行一次 `translationCacheService.cleanupOnStartup()`（过期 + 超容量 FIFO），不设定时器；失败仅记日志不阻塞启动。
- **备份隔离**：`BackupService` 快照只含 vocabulary/terms/personas/settings，`translation_cache` 与 `page_translation_history` 显式排除在导出/导入与未来同步之外。

## 10. 浏览器扩展桥接服务端（B-13 / spec #115）

- **分层落位**：`services/extension-bridge-framing.ts`（4 字节小端长度前缀封帧/流式解帧，零长度与超限帧抛 `BridgeFrameError`）、`services/extension-bridge-handler.ts`（单连接会话状态机，只依赖注入的 `ExtensionBridgeHandlerDeps`，无 Electron 依赖可直接单测）、`services/extension-bridge-server.ts`（限定当前用户的命名管道 / Unix domain socket 服务端，无任何网络端口）、`services/extension-bridge-runtime.ts`（生产装配：复用 `translationService` 句子管线与 `translationCacheService`/`pageTranslationHistoryService`，**绕过**划词协调器与本次运行内存 LRU）。
- **协议纪律**：首条消息必须 `bridge.hello`，主版本不同回 `bridge.welcome(compatible:false)` 并关闭、次版本不同兼容；入站统一走 `@app/shared/schemas/extension-bridge.ts` 的 Zod 校验，非法载荷回 `VALIDATION_ERROR` 且不断连；业务单连接在途上限 8（`EXTENSION_BRIDGE_MAX_INFLIGHT`），超限立即 `BRIDGE_BUSY` 不排队；`translate.abort` 与连接断开均触发 `AbortController` 真中断，未知 `requestId` 静默忽略。
- **缓存与记账**：先按「原文 + 模型」与请求起始时捕获的 `context_version` 查缓存，命中直接 `translate.done(fromCache:true)` 不调上游；仅完整 `translate.done` 返回前写缓存，失败/中断/断连绝不写；`history.record` 委托 `pageTranslationHistoryService.upsertRecord` 完成两步 upsert 与窗口合并。
- **管道命名**：Windows `\\.\pipe\snapword-ext-<userSid>`，POSIX `/tmp/snapword-ext-<uid>.sock`（0600）；支持 `SNAPWORD_BRIDGE_ENDPOINT` 本地联调覆写（与 Rust `snapword-bridge` 同口径）。启动/停止由 `modules/extension-bridge.module.ts` 接入生命周期（见 §11）。

## 11. 扩展桥接启动生命周期与宿主自注册（B-13 §3 / spec #115）

- **模块装配**：`modules/extension-bridge.module.ts`（`createExtensionBridgeModule()`）在 `index.ts` 的 `DatabaseModule` / `IPCModule` 之后 `.init()`：启动时同步执行一次 `services/extension-bridge-host.service.ts` 的幂等落位 + 宿主清单 + HKCU 注册表写入（Chrome 与 Edge 两键，共用同一 manifest），随后启动 `ExtensionBridgeServer`；应用 `before-quit` 调用 `stop()` 有序关闭管道并中止全部连接在途请求。宿主注册或管道启动失败仅记录诊断日志，绝不阻塞桌面端启动。
- **固定路径与幂等**：桥接二进制固定落位 `%LOCALAPPDATA%\Snapword\bin\snapword-bridge.exe`（安装版/便携版/OTA 共用），宿主清单 `com.snapword.bridge.json` 与二进制同目录，`allowed_origins` 绑定固定扩展 ID（`@app/shared/constants/extension-bridge.ts`，由随包公钥派生）；二进制按字节内容比对跳过或覆盖，清单按序列化文本比对跳过或覆盖，注册表值一致跳过。
- **随包资源**：`build/electron-builder.ts` 的 `extraResources` 将 `packages/native/dist` 中 `snapword-bridge*` 复制到 `resources/native/`（与 `asarUnpack: ['**/*.node']` 分离）；无 Rust 产物时 electron-builder 告警跳过，不阻断打包。`resolveBundledBridgeBinaryCandidates` 打包态优先读 `process.resourcesPath/native/`，开发态回落 `packages/native/dist/`。
- **只读查询（桌面端已消费，工单 #125）**：`controllers/page-translation-history.controller.ts` 注册 `IPC_CHANNELS.PAGE_TRANSLATION_HISTORY_LIST`（Zod `listPageTranslationHistoryInputSchema`），委托 `pageTranslationHistoryService.listRecords`，preload 暴露 `window.api[IPC_CHANNELS.PAGE_TRANSLATION_HISTORY_LIST]` 供桌面端既有历史视图（语境侧栏与 `Ctrl+P` 面板）只读展示；**写入仍只归桥接处理器**，桌面端通道不得新增任何触发 / 停止 / 删除能力。
- **打开来源页面（只读导航）**：同一控制器另注册 `IPC_CHANNELS.PAGE_TRANSLATION_HISTORY_OPEN_SOURCE`（Zod `openPageTranslationSourceInputSchema`），委托 `modules/security/external-urls.ts` 的 `openPageTranslationSourceUrl`——它与 `openExternalUrl` **共用同一份协议闸门**（只放行 http/https），但不做 origin 白名单（来源站点不受 `ALLOWED_EXTERNAL_URLS` 约束）；**不得**借此放宽或绕过既有白名单路径，其它调用方的安全语义不变。

## 12. 自定义协议 `snapword://`（ADR-0018 / spec #153）

- **模块装配**：`modules/custom-protocol.module.ts`（`createCustomProtocolModule()`）在 `index.ts` 中紧跟 `disallowMultipleAppInstance()` 装配，确保副实例先退出、主实例在 `app.whenReady()` 前同步挂载 `open-url` 与 `second-instance` 监听。
- **注册隔离**：仅在 `app.isPackaged` 时幂等调用 `app.setAsDefaultProtocolClient('snapword')`（覆盖便携版与移动目录自愈）；开发态默认跳过，仅在显式设置 `SNAPWORD_REGISTER_DEV_PROTOCOL=1` 时注册（`defaultApp && argv.length >= 2` 时按 Electron 规范传 `execPath` 与 `[path.resolve(argv[1])]`）。注册返回 `false` 或抛错仅记英文 warn 日志，绝不阻塞启动。
- **入站协同与安全兜底**：统一收敛冷启动 `process.argv`、`second-instance` 参数与 macOS 早到/运行期 `open-url`（调 `event.preventDefault()` 并缓冲早到事件至就绪后冲刷）；`HomeWindowModule` 的 `second-instance` 通过 `hasCustomProtocolArg(commandLine)` 让渡含 `snapword:` 参数的事件，避免重复聚焦。未知路径与畸形 `snapword://` URL 降级为仅聚焦主窗口且不弹报错框，日志严禁包含查询参数原文、路径原文、完整畸形 URL 或 `URL` 解析异常对象。
- **功能直达路由与冷启动时序保护（#155）**：复用 `@app/shared/constants/custom-protocol` 与 `SETTINGS_SECTION_IDS`，解析并经 `dispatchDeepLinkAction` 派发 `translate`（空/空白回落空串，超 `MAX_TRANSLATABLE_CHARS` 安全截断并标 `truncated: true`，严禁调用翻译协调器或上游模型）、`vocabulary`、`settings`（严格白名单 `SETTINGS_SECTION_IDS`，非法值丢弃并记脱敏 warn）；`open` / 未知 / 畸形仅聚焦主窗口、不派发深链动作。派发严格在 `focusHomeWindow` 完成后执行；`HomeWindowModule.sendDeepLinkAction` 在窗口尚在加载（`webContents.isLoading()`）时暂存至 `did-finish-load`（preload 已挂载）后一次性冲刷，避免冷启动丢事件。日志仅记录路由名、`textLength`、`truncated` 等英文脱敏元数据，严禁写入 `text` 原文或非法 `section` 值。
