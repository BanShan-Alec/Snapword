# @app/shared AGENTS.md — 跨端契约层规则

> 全局红线与全仓任务路由见 [根 AGENTS.md](../../AGENTS.md)。本文件为该包规则唯一真源。

## 1. 四层职能架构与导出契约

代码按技术职能水平分层，业务领域在各层内垂直切分，文件命名一律采用 `kebab-case.ts`：

| 目录层级     | 核心职责                           | 规范与依赖约束                                                                                                                                                                                                                                                                                                                                  | 子路径导出与消费方式             |
| :----------- | :--------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------- |
| `constants/` | 系统级常量与跨域枚举               | `SCREAMING_SNAKE_CASE` 常量，领域特定默认值就近维护在对应 schema                                                                                                                                                                                                                                                                                | `@app/shared/constants/<domain>` |
| `types/`     | 纯 TypeScript 接口（零运行时体积） | 纯返回结构体、`Result<T>` 与 `ElectronApi`（含 `StickyEventSubscriber` / `EventChannelSubscriber` 品牌类型）                                                                                                                                                                                                                                    | `@app/shared/types/<domain>`     |
| `schemas/`   | Zod 运行时数据校验模型             | 输入参数必须由 Zod 驱动；`z.infer` 推导类型**必须且仅允许**就近导出                                                                                                                                                                                                                                                                             | `@app/shared/schemas/<domain>`   |
| `utils/`     | 跨端纯函数工具                     | 零 Electron/Node 依赖，包含环境编解码 (`env-packer`)、changelog 解析与结构化 (`changelog-parser`)、changelog 线格式编解码 (`changelog-codec`)、取词 Mock 状态判定 (`capture-mock`)、去重口径文本归一化 (`text`：`normalizeDedupeText` / `isSameDedupeText`，主进程语义指纹与渲染层「是否同一任务」判据共用) 与 W3C Trace 序列化 / trace_id 校验 | `@app/shared/utils/<util>`       |

- **子路径直出与绝对禁止桶文件**：`package.json` 通过子路径 `exports` 直出具体文件，无根入口；严禁新增任何 `index.ts` 聚合导出或 `export *`（Biome `noBarrelFile` 硬拦截）。消费方必须按需直达具体文件。
- **纯可擦除 ESM 模块**：`package.json` 声明 `"type": "module"`，`tsconfig.json` 开启 `erasableSyntaxOnly`（禁用 enum / namespace / 参数属性等需运行时转译的非纯 TS 语法），并遵循 base 的 `verbatimModuleSyntax`（类型一律 `import type` 导入导出）。

## 2. 核心契约与环境流转

1. **Schema 唯一真源**：入参校验逻辑与编译期类型完全由 Zod 统一派生，禁止手写重复的 TypeScript 类型。
2. **纯返回接口隔离**：仅作为 IPC 返回结果的结构体归入 `types/`，避免将无校验需求的实体引入 Zod 运行时打包开销。
3. **环境跨端序列化**：运行环境以 `MODE` 为单一事实源。`utils/env-packer.ts` 保持纯粹 Base64URL 序列化契约，主进程挂载启动参数，preload 解包并 `Object.freeze` 注入 `window.__APP_ENV__`。应用展示元数据 `AppDisplayInfo` 定义在 `types/env.ts`，主进程经 `__APP_DISPLAY__` 编译期内联后并入 `AppRuntimeEnv.appInfo` 随快照透传（不再使用 `__APP_INFO__` 或 `constants/app-info.ts`）。
4. **数值上限单一真源**：跨端共用的硬上限一律先在 `constants/preferences.ts` 落常量，再被 schema / 主进程 / 渲染层引用，禁止各处散写字面量。当前已收敛：`MAX_TRANSLATABLE_CHARS`（20,000，单次可翻译字符硬上限，供 `selectionPayloadSchema.text` / `translationInputSchema.text` 的 `.max()`、`captureConfigSchema.maxTextChars` 默认值、主进程 `resolveSelectionDispatch` / `evaluateClipboardFallback` 与渲染层字数判定共用）及其展示串 `MAX_TRANSLATABLE_CHARS_LABEL`（`'20,000'`，仅用于面向用户的告警文案）、`CLIPBOARD_AUTO_TRANSLATE_MAX_CHARS`（2,000 自动开译防呆）、`CLIPBOARD_PREVIEW_MAX_CHARS`（160）、`HOTKEY_DEDUPE_WINDOW_MS`（300）与 `TRANSLATION_CACHE_MAX_ITEMS`（200）。
5. **模型服务商池（ADR-0013 / #107）**：协议 / 能力枚举与模板收敛在 `constants/model-presets.ts`（`MODEL_PROTOCOLS` 含 `openai-compatible` / `typesafe-systemone` / `local-llama`，`MODEL_CAPABILITIES` / `MODEL_PROTOCOL_CAPABILITIES`、`LOCAL_LLM_PROVIDER_ID` (`snapword-local`) / `LOCAL_LLM_PROVIDER_NAME` / `LOCAL_LLM_PROTOCOL` / `BUILTIN_LOCAL_PROVIDER_BASE`、`MODEL_PROVIDER_PRESETS` 仅保留 `typesafe-systemone` 决策模型 / `CUSTOM_PROVIDER_PRESET` 覆盖所有 OpenAI 兼容服务商）；服务商池与场景指派契约收敛在 `schemas/model-providers.ts`（`ModelRef` / `ModelProvider` / `ModelProviderDto` 与 CRUD、密钥单向写入、指派更新、连通性测试、拉取模型入参 schema）。`config` 契约中 `providers / primaryModel / judgeModel` 为新结构真源，旧平铺字段（`apiBaseUrl` / `apiModel` / `apiTemperature` 等）由 Zod 静默剥离，不写历史迁移分支；#63 已删除迁移期临时垫片（`LegacyFlatConfigView` 等），消费方一律直接消费新结构。密钥脱敏状态 `SecretKeyStatus` 真源在 `schemas/secret-key-status.ts`，消费方按需直达该文件。
6. **浏览器扩展桥接契约（ADR-0014 / B-13）**：`schemas/extension-bridge.ts` 为主进程与 `@app/extension` 共用的唯一跨进程消息契约（`bridge.*` / `translate.*` / `history.record` 与协议版本/段长/护栏/在途上限常量），必须保持零 Node 依赖、浏览器安全；桥接层新增三个语义错误码（`BRIDGE_APP_NOT_RUNNING` / `BRIDGE_PROTOCOL_MISMATCH` / `BRIDGE_BUSY`）统一登记在 `constants/error-codes.ts`，`translateErrorSchema.code` 直接锚定 `ErrorCode`。B-13 §9 / B-04 §9.1 的扩展侧编排数值（并发上限 `EXTENSION_BRIDGE_MAX_CONCURRENT_SEGMENTS` = 3、`BRIDGE_BUSY` 退避 `EXTENSION_BRIDGE_BUSY_BACKOFF_MS` = 500 ms）同样收敛在该文件，扩展侧只引用不硬编码。
7. **网页翻译持久化常量（B-03 v2.5）**：TTL / 容量 / 合并窗口统一收敛在 `constants/extension-persistence.ts`（`TRANSLATION_CACHE_TTL_MS` / `TRANSLATION_CACHE_MAX_ENTRIES` / `PAGE_TRANSLATION_HISTORY_MAX_ITEMS` / `PAGE_TRANSLATION_HISTORY_MERGE_WINDOW_MS`）；提示词契约版本 `PROMPT_CONTRACT_VERSION` 收敛在 `constants/prompt-contract.ts`，主进程缓存世代校验与扩展共享，禁止散写字面量。
8. **扩展宿主与只读历史契约（spec #115）**：`constants/extension-bridge.ts` 固定宿主名 `com.snapword.bridge`、manifest 文件名、扩展 ID 与对应公钥（扩展 `manifest.json` 的 `key` 必须固定为同一公钥）；`schemas/page-translation-history.ts` 定义网页翻译记录只读列表入参与返回结构，通道 `IPC_CHANNELS.PAGE_TRANSLATION_HISTORY_LIST` 与契约成员 `ElectronApi[IPC_CHANNELS.PAGE_TRANSLATION_HISTORY_LIST]` 供 Spec B 渲染层复用。桌面端既有历史视图（语境侧栏与 `Ctrl+P` 面板，工单 #125）只读消费该契约：只允许 `list`，以及打开来源页面的只读导航 `openSource`（通道 `IPC_CHANNELS.PAGE_TRANSLATION_HISTORY_OPEN_SOURCE`，入参 `openPageTranslationSourceInputSchema` 复用 `schemas/shell.ts` 的 http/https 协议约束，不另立一套正则），**不得**在本层新增触发 / 停止 / 删除网页翻译的通道；状态与消耗文案真源在渲染层 `src/lib/page-translation-history.ts`，契约层只管数值与枚举。
9. **通道即键 ElectronApi 契约（ADR-0020）**：`types/api.ts` 的 `ElectronApi` 一律使用计算属性键 `[IPC_CHANNELS.<KEY>]` 扁平声明，禁止嵌套 `domain: { ... }` 或「域.方法」命名；invoke 成员签名为 `(payload, options?: IpcCallOptions) => Promise<Result<T>>`（payload 类型与可选性直接对齐主进程 Zod schema，不在 preload 另做参数包裹），推送成员必须声明为 `StickyEventSubscriber<T>` 或 `EventChannelSubscriber<T>`（品牌类型编译期互斥）。请求与事件通道名严格区分（如 invoke `CARD_OPEN_IN_HOME` vs 事件 `CARD_EVENT_OPEN_IN_HOME`）；派生联合类型 `IpcInvokeChannel` / `IpcStickyChannel` / `IpcEventChannel` / `IpcPushChannel` 由 `ElectronApi` 自动映射。仅不经 IPC 的同步本地桥（`getPlatform` / `getPathForFile`）保留非通道名称键并集中列在接口开头。
10. **首帧语言预置契约**：窗口查询键常量 `STARTUP_LANGUAGE_QUERY_KEY`（`'language'`）定义在 `constants/windows.ts`（与 `STARTUP_THEME_QUERY_KEY` 同文件）；`constants/preferences.ts` 的 `parseLanguageMode` 把 URL query / 外部字符串按 `LANGUAGE_MODES` 收窄并回退 `DEFAULT_LANGUAGE`，主进程写窗口 query 与渲染入口首帧读取共用同一枚举真源。
11. **自定义协议与深链动作契约（ADR-0018 / spec #153 / #155）**：`constants/custom-protocol.ts` 导出 `CUSTOM_PROTOCOL_SCHEME = 'snapword'`；`constants/settings.ts` 提升 7 个设置分组白名单单一事实源 `SETTINGS_SECTION_IDS` / `SettingsSectionId`（主进程深链路由校验与渲染层设置页共用）；`schemas/deep-link.ts` 定义 `deepLinkActionSchema`（`translate` 复用 `MAX_TRANSLATABLE_CHARS` 上限与可选 `truncated` 标记、`vocabulary`、`settings` 带可选 `SETTINGS_SECTION_IDS` 白名单 `section`）；推送通道 `IPC_CHANNELS.DEEP_LINK_EVENT_ACTION`（`'deep-link:action'`）在 `ElectronApi[IPC_CHANNELS.DEEP_LINK_EVENT_ACTION]` 声明为 `StickyEventSubscriber<DeepLinkAction>`（遵循 ADR-0020 扁平键与 ADR-0005 粘性重放）。
12. **端侧模型目录、按需下载与运行状态契约（#108 / #110 / ADR-0019）**：内置数据驱动模型目录收敛在 `constants/local-models.ts`（`LOCAL_MODEL_CATALOG` 含 `qwen3.5-2b` / `qwen3.5-4b` 两档 `Q4_K_M` 预设及 64 位 SHA-256、ModelScope 主源与 HuggingFace 备源、`LOCAL_MODEL_DISK_SPACE_MULTIPLIER = 1.2`）；入参与进度事件校验收敛在 `schemas/local-model.ts`（`downloadLocalModelInputSchema` / `cancelLocalModelDownloadInputSchema` / `deleteLocalModelInputSchema` / `localModelProgressEventSchema`）；纯返回快照与运行时状态结构体收敛在 `types/local-model.ts`（含 `LocalLlmRuntimeState` / `LocalLlmRuntimeBackend` / `LocalLlmRuntimeStatus` / `LocalLlmReleaseRuntimeResult`）；对应通道（`LOCAL_MODEL_LIST` / `LOCAL_MODEL_DOWNLOAD` / `LOCAL_MODEL_CANCEL` / `LOCAL_MODEL_DELETE` / `LOCAL_MODEL_EVENT_PROGRESS` / `LOCAL_MODEL_GET_RUNTIME_STATUS` / `LOCAL_MODEL_RELEASE_RUNTIME` / `LOCAL_MODEL_EVENT_RUNTIME_STATUS`）与错误码（`LOCAL_MODEL_*`）分别归口 `constants/ipc-channels.ts` 与 `constants/error-codes.ts`，`ElectronApi` 中均以扁平通道键声明；取词协议 `schemas/capture.ts` 新增 `dot_shown` 供主进程触发端侧圆点投机预热。

## 3. 命名规范

| 类别                     | 规范                        | 示例                                                              |
| :----------------------- | :-------------------------- | :---------------------------------------------------------------- |
| **文件名**               | `kebab-case.ts`             | `error-codes.ts`, `ipc-channels.ts`                               |
| **常量与枚举**           | `SCREAMING_SNAKE_CASE`      | `IPC_CHANNELS.CALCULATOR_CALCULATE`, `ErrorCode.VALIDATION_ERROR` |
| **Zod Schema**           | `camelCase` + 后缀 `Schema` | `calculateInputSchema`, `stepInputSchema`                         |
| **TypeScript 类型/接口** | `PascalCase`                | `Result<T>`, `CalculateInput`, `CalculateResult`, `ElectronApi`   |

## 4. 新增业务领域开发范式 (SOP 骨架)

以新增 `notes` 领域为例，无需在任何聚合文件中登记，直接在四个分层创建或追加对应契约：

```typescript
// 1. 运行时校验与推导类型 (src/schemas/notes.ts):
import { z } from 'zod';

export const createNoteInputSchema = z.object({
  title: z.string().min(1, '标题不能为空').max(100),
  content: z.string().default(''),
});
export type CreateNoteInput = z.infer<typeof createNoteInputSchema>;

// 2. 纯返回接口定义 (src/types/notes.ts):
export interface NoteItem {
  id: string;
  title: string;
  content: string;
  createdAt: number;
}

// 3. 通道常量声明 (src/constants/ipc-channels.ts):
export const IPC_CHANNELS = {
  // ... 其他通道
  NOTES_CREATE: 'notes:create',
  NOTES_LIST: 'notes:list',
} as const;

// 4. 全局 Bridge API 契约扩充 (src/types/api.ts，键即通道常量):
export interface ElectronApi {
  // ... 其他通道成员
  [IPC_CHANNELS.NOTES_CREATE]: (
    input: CreateNoteInput,
    options?: IpcCallOptions,
  ) => Promise<Result<NoteItem>>;
}
```

### 消费端按需直达示范（严禁通过根桶导入）

```typescript
// 主进程与 preload 为 CJS 打包、无 tree-shaking，按需直达具体文件可防止整包契约与 Zod 拖入运行时
import { ErrorCode } from '@app/shared/constants/error-codes';
import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import { createNoteInputSchema } from '@app/shared/schemas/notes';
import type { NoteItem } from '@app/shared/types/notes';
```

## 5. 提交前门禁

根目录执行：`pnpm typecheck`（确保跨端契约类型 100% 匹配）。
