# @app/preload AGENTS.md — 安全桥接层规则

> 全局红线与全仓任务路由见 [根 AGENTS.md](../../AGENTS.md)。本文件为该包规则唯一真源。

## 1. 架构职责与分层

Preload 运行在拥有部分 Node 能力但启用了沙箱与上下文隔离的桥接环境中，`src/` 职责划分如下：

| 文件/模块                 | 核心职责                                                                               | 依赖与可见性约束                                                                                               |
| :------------------------ | :------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------- |
| `index.ts`                | 组织 `defineIpcBridge({ invoke, sticky, event })` 桥接表与同步本地桥并暴露 `apiBridge` | 必须显式声明类型为 `ElectronApi`，保留 `__APP_ENV__` 注入与 `logger` 桥，严禁泄露 Node 原生模块                |
| `ipc-bridge.ts`           | `defineIpcBridge` 桥接工厂：按键生成 invoke 转发器与推送订阅器                         | `invoke` 走 `invokeTraced`、`sticky` 走 `createStickyChannel`、`event` 走 `createEventChannel`；零逐项手写映射 |
| `env.ts`                  | 从启动参数解包运行环境（`resolveIsDev`）                                               | 供 `logger.ts` 等非 `index` 入口复用；解包失败按非开发构建处理                                                 |
| `logger.ts`               | 渲染进程全局 logger 桥接                                                               | 静默直调 `ipcRenderer.invoke(DIAGNOSTICS_LOG)` 落盘，避免日志递归生成 span                                     |
| `push-channels.ts`        | 推送事件通道原语（`createStickyChannel` / `createEventChannel`）                       | 粘性通道常驻缓存重放消灭时序竞态；事件通道成对释放，编译期品牌类型互斥                                         |
| `telemetry/ipc-tracer.ts` | 跨进程全链路追踪桥接                                                                   | 生成或复用（`IpcCallOptions.traceId`）W3C traceparent，挂载 `__trace_carrier` 实现跨进程追踪透传               |

> **构建与挂载约定**：Vite 以 lib 模式输出 CJS 产物 `dist/index.cjs`（Electron 外置，`@sentry/electron` 经 `ssr.noExternal` 主动内联），主进程在创建窗口时以绝对物理路径挂载。

## 2. 核心架构铁律

1. **类型强绑定与通道即键（ADR-0020）**：`apiBridge` 必须显式标注为 `@app/shared/types/api` 的 `ElectronApi`，由 `defineIpcBridge` 按 `invoke` / `sticky` / `event` 三组通道常量数组生成（漏登任一契约成员编译报错）。成员键就是 `IPC_CHANNELS.*` 通道字符串本身，严禁回到嵌套 `domain.method` 或手写「方法名 ↔ 通道」映射。
2. **强制全链路追踪 (`invokeTraced`) 与 Result 契约**：所有 IPC 通信必须通过 `telemetry/ipc-tracer.ts` 的 `invokeTraced` 包装以携带 traceparent，严禁直接调用原生的 `ipcRenderer.invoke`；业务调用统一返回 `Promise<Result<T>>`，严禁向渲染端透传未封装的裸响应。
3. **通道常量单一真源**：调用 channel 必须从 `@app/shared/constants/ipc-channels` 引入，严禁手写硬编码字符串。
4. **零业务逻辑与禁止求值期缓存**：Preload 仅作“透明请求转发器”，严禁在 Preload 内部做数据持久化、复杂运算或状态缓存；严禁在模块顶层求值期通过单次 Promise 缓存主进程状态（如已废弃的 `startupSnapshotPromise`），状态查询一律动态经由 IPC 请求主进程拉取最新快照。
5. **绝对沙箱隔离 (Zero Node Leak)**：在 `contextIsolation: true` 与 `sandbox: true` 约束下，严禁向渲染端暴露任何 Node.js 原生模块（如 `fs`、`child_process`）或 `electron` 原始对象。

## 3. 新增 Bridge API 开发范式 (代码骨架模板)

新增业务 API 桥接时，只需在 `src/index.ts` 的 `defineIpcBridge` 对应组数组中登记通道常量，无需手写转发函数：

```typescript
import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import type { ElectronApi } from '@app/shared/types/api';
import { defineIpcBridge } from './ipc-bridge';

export const apiBridge: ElectronApi = {
  ...defineIpcBridge({
    // 请求-响应：经 invokeTraced 原样转发 (payload, options)
    invoke: [
      IPC_CHANNELS.NOTES_CREATE,
      IPC_CHANNELS.NOTES_LIST,
      // ... 其余 invoke 通道
    ],
    // 粘性状态推送：createStickyChannel（常驻监听 + 缓存重放）
    sticky: [
      IPC_CHANNELS.CONFIG_EVENT_CHANGED,
      // ... 其余 sticky 通道
    ],
    // 普通事件推送：createEventChannel（错过即错过，取消时移除底层监听）
    event: [
      IPC_CHANNELS.PERSONAS_EVENT_CHANGED,
      // ... 其余 event 通道
    ],
  }),
  // 非通道同步本地桥（不经 ipcRenderer）：
  getPlatform: () => process.platform,
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
};

contextBridge.exposeInMainWorld('api', apiBridge);
```

**分组与载荷纪律**：

- `defineIpcBridge` 的三组键（`invoke` / `sticky` / `event`）都必须显式给出（空组传 `[]`），数组元素类型分别受 `IpcInvokeChannel` / `IpcStickyChannel` / `IpcEventChannel` 约束，放错组或键名拼错都会在编译期报错。
- invoke 成员载荷直接透传给 `invokeTraced(channel, payload, options)`，其 TS 入参必须与主进程 Zod schema 一致：无参通道传 `undefined`；需要字段包裹的通道由**调用方**传 schema 对象（如 `CARD_PIN_TOGGLE` 传 `{ pin }`、`CARD_COPY_TEXT` 传 `{ text }`、`VOCABULARY_GET_BY_WORD` 传 `{ word }`），preload 内不得再写特殊参数包装。
- 推送成员在 `types/api.ts` 显式标注为 `StickyEventSubscriber<T>` 或 `EventChannelSubscriber<T>`；普通事件无载荷通知（`EventChannelSubscriber`）preload 透传 `undefined` 给回调。严禁把裸 `invokeTraced` 暴露到 `window.api`。消费侧契约详见 [renderer/AGENTS.md](../renderer/AGENTS.md) §4。

**ADR-0013 服务商池域桥接要点**：`CONFIG_PROVIDER_CREATE` / `CONFIG_PROVIDER_UPDATE` / `CONFIG_PROVIDER_DELETE` / `CONFIG_PROVIDER_SET_API_KEY` / `CONFIG_UPDATE_MODEL_ASSIGNMENTS` / `CONFIG_FETCH_MODELS`、`CONFIG_TEST_CONNECTION` 与 `TRANSLATION_TRANSLATE`（含可选 `modelOverride`）都在 `invoke` 组纯透明转发——入参零解析、零剥离、零业务逻辑（草稿 `apiKey` 原样进 IPC 载体，加密/校验全部归主进程）。桥接映射与「零加工透传」由 `tests/unit/api-bridge.test.ts` 契约测试守护：期望键与期望通道均用手写线协议字符串字面量（独立真源，勿改用 `IPC_CHANNELS` 同源常量造成恒真），入参以引用相等断言未被克隆改写。

**卡片兜底 / 置顶 / 终止事件桥接要点（spec #93 / ADR-0020）**：`CARD_READ_CLIPBOARD`（`card:read-clipboard`）是**用户显式触发的一次性只读** invoke 通道，preload 侧零参数解析、零加工透传；`CARD_PIN_TOGGLE` 是窗口置顶 invoke 通道（入参 `{ pin: boolean }`），不是旧「防误关」；`TRANSLATION_EVENT_ABORTED` 在 `event` 组声明为**普通事件通道**（错过即错过，不缓存重放），与请求侧 `TRANSLATION_ABORT` 严格分开，消费侧必须成对释放订阅并按请求归属判据过滤。

**端侧模型按需下载与运行状态域桥接要点（#108 / #110 / ADR-0020）**：`LOCAL_MODEL_LIST` / `LOCAL_MODEL_DOWNLOAD` / `LOCAL_MODEL_CANCEL` / `LOCAL_MODEL_DELETE` / `LOCAL_MODEL_GET_RUNTIME_STATUS` / `LOCAL_MODEL_RELEASE_RUNTIME` 登记在 `invoke` 组经 `invokeTraced` 透明转发，严禁泄露 Node 文件系统模块；`LOCAL_MODEL_EVENT_PROGRESS` 登记在 `event` 组（普通事件通道，订阅成对释放，消费侧以 `LOCAL_MODEL_LIST` 为状态真源），`LOCAL_MODEL_EVENT_RUNTIME_STATUS` 登记在 `sticky` 组（粘性状态通道，挂载即得最新运行态快照并支持 `LOCAL_MODEL_GET_RUNTIME_STATUS` 回拉真源），由 `tests/unit/api-bridge.test.ts` 契约测试守护。

**网页翻译记录只读桥接要点（工单 #125 / spec #116 / ADR-0020）**：网页翻译历史只暴露 `PAGE_TRANSLATION_HISTORY_LIST`（只读列表）与 `PAGE_TRANSLATION_HISTORY_OPEN_SOURCE`（只读导航）两个 invoke 通道键，纯 `invokeTraced` 透明转发到 `page-translation-history:list` / `page-translation-history:open-source`（入参引用原样、缺省不补值、Result 原样透传）；桌面端只读展示网页翻译消耗与打开来源页面，桥对象中**不得**出现任何触发 / 停止 / 删除 / 清空网页翻译的通道键。`tests/unit/api-bridge.test.ts` 以字面量通道键与返回键集合守护该边界；`tests/unit/ipc-bridge.test.ts` 覆盖工厂三组的 invoke 追踪转发、无参转发、sticky 重放与 event 取消释放行为。

**自定义协议深链粘性桥接要点（工单 #155 / ADR-0018 / ADR-0005）**：深链动作在 `defineIpcBridge` 的 `sticky` 组登记 `IPC_CHANNELS.DEEP_LINK_EVENT_ACTION`，契约在 `ElectronApi[IPC_CHANNELS.DEEP_LINK_EVENT_ACTION]` 声明为 `StickyEventSubscriber<DeepLinkAction>`（通道 `'deep-link:action'`），由工厂走 `createStickyChannel` 暴露粘性重放订阅器，保证冷启动主窗口渲染层晚于主进程派发挂载时仍可经微任务零丢失消费；`tests/unit/api-bridge.test.ts` 以手写字面量 `'deep-link:action'` 键守护注册、重放与解绑契约。

## 4. 提交前门禁

- 根目录执行：`pnpm typecheck`（重点校验 `apiBridge` 与 `@app/shared` 契约是否 100% 对齐）。
- 单元测试：根目录 `pnpm test` 收集本包 `tests/unit/**/*.test.ts`（api-bridge 契约测试 / ipc-bridge 工厂测试 / ipc-tracer / push-channels），桥接行为变更必须同步该测试。
- 构建产物校验：`pnpm --filter @app/preload run build`。
