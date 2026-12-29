# @app/preload AGENTS.md — 安全桥接层规则

> 全局红线与全仓任务路由见 [根 AGENTS.md](../../AGENTS.md)。本文件为该包规则唯一真源。

## 1. 架构职责与分层

Preload 运行在拥有部分 Node 能力但启用了沙箱与上下文隔离的桥接环境中，`src/` 职责划分如下：

| 文件/模块                 | 核心职责                                                         | 依赖与可见性约束                                                                                 |
| :------------------------ | :--------------------------------------------------------------- | :----------------------------------------------------------------------------------------------- |
| `index.ts`                | 聚合实现并暴露 `apiBridge`（`contextBridge.exposeInMainWorld`）  | 必须显式声明类型为 `ElectronApi`，严禁泄露 Node 原生模块                                         |
| `env.ts`                  | 从启动参数解包运行环境（`resolveIsDev`）                         | 供 `logger.ts` 等非 `index` 入口复用；解包失败按非开发构建处理                                   |
| `logger.ts`               | 渲染进程全局 logger 桥接                                         | 静默直调 `ipcRenderer.invoke(DIAGNOSTICS_LOG)` 落盘，避免日志递归生成 span                       |
| `push-channels.ts`        | 推送事件通道原语（`createStickyChannel` / `createEventChannel`） | 粘性通道常驻缓存重放消灭时序竞态；事件通道成对释放，编译期品牌类型互斥                           |
| `telemetry/ipc-tracer.ts` | 跨进程全链路追踪桥接                                             | 生成或复用（`IpcCallOptions.traceId`）W3C traceparent，挂载 `__trace_carrier` 实现跨进程追踪透传 |

> **构建与挂载约定**：Vite 以 lib 模式输出 CJS 产物 `dist/index.cjs`（Electron 外置，`@sentry/electron` 经 `ssr.noExternal` 主动内联），主进程在创建窗口时以绝对物理路径挂载。

## 2. 核心架构铁律

1. **类型强绑定**：`apiBridge` 必须显式标注为 `@app/shared/types/api` 的 `ElectronApi`，确保编译期类型与渲染端 `window.api` 绝对对齐。
2. **强制全链路追踪 (`invokeTraced`) 与 Result 契约**：所有 IPC 通信必须通过 `telemetry/ipc-tracer.ts` 的 `invokeTraced` 包装以携带 traceparent，严禁直接调用原生的 `ipcRenderer.invoke`；业务调用统一返回 `Promise<Result<T>>`，严禁向渲染端透传未封装的裸响应。
3. **通道常量单一真源**：调用 channel 必须从 `@app/shared/constants/ipc-channels` 引入，严禁手写硬编码字符串。
4. **零业务逻辑与禁止求值期缓存**：Preload 仅作“透明请求转发器”，严禁在 Preload 内部做数据持久化、复杂运算或状态缓存；严禁在模块顶层求值期通过单次 Promise 缓存主进程状态（如已废弃的 `startupSnapshotPromise`），状态查询一律动态经由 IPC 请求主进程拉取最新快照。
5. **绝对沙箱隔离 (Zero Node Leak)**：在 `contextIsolation: true` 与 `sandbox: true` 约束下，严禁向渲染端暴露任何 Node.js 原生模块（如 `fs`、`child_process`）或 `electron` 原始对象。

## 3. 新增 Bridge API 开发范式 (代码骨架模板)

新增业务领域 API 桥接时，在 `src/index.ts` 中遵循以下骨架对齐实现：

```typescript
import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import type { ElectronApi } from '@app/shared/types/api';
import type { CreateNoteInput } from '@app/shared/schemas/notes';
import type { NoteItem } from '@app/shared/types/notes';
import type { Result } from '@app/shared/types/result';
import { invokeTraced } from './telemetry/ipc-tracer';

export const apiBridge: ElectronApi = {
  // ... 已有领域
  notes: {
    create: (input: CreateNoteInput): Promise<Result<NoteItem>> =>
      invokeTraced(IPC_CHANNELS.NOTES_CREATE, input),
    list: (): Promise<Result<NoteItem[]>> => invokeTraced(IPC_CHANNELS.NOTES_LIST),
  },
};

// 挂载至渲染进程 window.api
contextBridge.exposeInMainWorld('api', apiBridge);
```

**新增推送通道必须先声明类别**（粘性 / 事件）：在 `@app/shared/types/api.ts` 显式标注为 `StickyEventSubscriber<T>` 或 `EventChannelSubscriber<T>`（品牌类型编译期互斥）；粘性状态一律走 `src/push-channels.ts` 的 `createStickyChannel`，普通事件一律走 `createEventChannel`（无载荷通知直接 send 不传 payload，preload 透传 `undefined` 给回调，无需任何额外参数）。严禁将裸 `invokeTraced` 暴露到 `window.api`。消费侧契约详见 [renderer/AGENTS.md](../renderer/AGENTS.md) §4。

**ADR-0013 服务商池域桥接要点**（`modelProvider` 域实例）：`modelProvider`（create/update/delete/setApiKey/updateModelAssignments/fetchModels）、`config.testConnection`（`ProviderConnectivityTestInput` 面向服务商入参透传）与 `translation.translate`（可选 `modelOverride`，随整个入参原样转发）均为纯 `invokeTraced` 透明转发——入参零解析、零剥离、零业务逻辑（草稿 `apiKey` 原样进 IPC 载体，加密/校验全部归主进程）；密钥经 `config:provider:set-api-key` 单向写入、永不回读。桥接映射与「零加工透传」由 `tests/unit/api-bridge.test.ts` 契约测试守护：期望通道用手写字面量（独立真源，勿改用 `IPC_CHANNELS` 同源常量造成恒真），入参以引用相等断言未被克隆改写。

**卡片兜底 / 置顶 / 终止事件桥接要点（spec #93）**：`card.readClipboard`（`CARD_READ_CLIPBOARD`）是**用户显式触发的一次性只读**，preload 侧同样零参数解析、零加工透传，任何「后台监听剪贴板」的改造都属于红线违规；`card.setPin(pin)` 直转 `CARD_PIN_TOGGLE`（窗口置顶，不是旧「防误关」）；`translation.onAborted` 与其余 `translation.on*` 一样声明为**事件通道**（`createEventChannel`，错过即错过，不缓存重放），消费侧必须成对释放订阅、并按请求归属判据过滤。

**端侧模型按需下载与运行状态域桥接要点（#108 / #110）**：`localModel`（`list` / `download` / `cancel` / `delete` / `getRuntimeStatus` / `releaseRuntime`）经 `invokeTraced` 透明转发，严禁泄露 Node 文件系统模块；`localModel.onProgress` 声明为普通事件通道（`createEventChannel`，订阅必须成对释放，消费侧以 `localModel.list` 为状态真源），`localModel.onRuntimeStatus` 声明为粘性状态通道（`createStickyChannel`，挂载即得最新运行态快照并支持 `localModel.getRuntimeStatus` 回拉真源），由 `tests/unit/api-bridge.test.ts` 契约测试守护。

**网页翻译记录只读桥接要点（工单 #125 / spec #116）**：`pageTranslationHistory` 域**恰只暴露 `list`（只读列表）与 `openSource`（只读导航）两个方法**，纯 `invokeTraced` 透明转发到 `page-translation-history:list` / `page-translation-history:open-source`（入参引用原样、缺省不补值、Result 原样透传）；桌面端只读展示网页翻译消耗与打开来源页面，**严禁**在此域新增触发 / 停止 / 删除 / 清空方法。桥接形状由 `tests/unit/api-bridge.test.ts` 的 `apiBridge.pageTranslationHistory` 契约测试守护（期望通道用手写字面量，勿改用 `IPC_CHANNELS` 同源常量）。

**自定义协议深链粘性桥接要点（工单 #155 / ADR-0018 / ADR-0005）**：`deepLink.onAction` 使用 `createStickyChannel<DeepLinkAction>(IPC_CHANNELS.DEEP_LINK_EVENT_ACTION)` 暴露粘性重放订阅器（通道 `'deep-link:action'`），保证冷启动主窗口渲染层晚于主进程派发挂载时仍可经微任务零丢失消费；`tests/unit/api-bridge.test.ts` 以手写字面量 `'deep-link:action'` 守护注册、重放与解绑契约。

## 4. 提交前门禁

- 根目录执行：`pnpm typecheck`（重点校验 `apiBridge` 与 `@app/shared` 契约是否 100% 对齐）。
- 单元测试：根目录 `pnpm test` 收集本包 `tests/unit/**/*.test.ts`（api-bridge 契约测试 / ipc-tracer / push-channels），桥接行为变更必须同步该测试。
- 构建产物校验：`pnpm --filter @app/preload run build`。
