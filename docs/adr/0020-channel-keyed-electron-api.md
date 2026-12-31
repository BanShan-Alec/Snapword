# ADR-0020：ElectronApi 采用「通道即键」扁平契约与 defineIpcBridge 桥接工厂

- 状态：已接受
- 日期：2026-12-28
- 相关：上游 #160、规格 Issue #166 / 工单 #172、承接 [ADR-0005](0005-preload-sticky-action-replay.md)（粘性事件重放）；不涉及 [ADR-0014](0014-extension-and-page-translation.md) 的扩展 Native Messaging 线协议

## 背景

在旧契约中，`ElectronApi` 是按业务域嵌套的接口（如 `system.ping`、`card.onOpenInHome`），预加载层逐成员手写 `ping: (_payload, options) => invokeTraced(IPC_CHANNELS.SYSTEM_PING, ...)`，渲染层再通过 `callIpc('system.ping')` 之类的「域.方法」点分字符串寻址。这套结构存在三个结构性缺陷：

1. **方法名与通道是两句话**：桥接对象的属性名和 `invokeTraced` 的第一个参数各自独立书写。编译器只能校验函数签名兼容，校验不了「`ping` 配到了 `SYSTEM_GET_INFO`」或把事件通道误挂成 invoke 这类错位。
2. **寻址多一层运行时解析**：`lib/ipc.ts` 靠 `split('.')` 拆点分路径再取 `window.api[domain][method]`，格式错误要到运行时才暴露，且方法名与线协议通道字符串在日志、span 和调用点之间来回翻译，排障时无法用一个字符串搜全链路。
3. **隐藏参数封装漂移**：旧桥接在 preload 内为少数通道做特殊包裹（如 `card.setPin(pin)` 包成 `{ pin }`、`card.copyText(text)` 包成 `{ text }`、`vocabulary.getByWord(word)` 包成 `{ word }`），而其余通道直接透传 payload，造成契约签名与主进程 Zod schema 不一致。

## 决策

1. **`ElectronApi` 以通道常量为扁平计算属性键**：成员键一律写作 `[IPC_CHANNELS.<KEY>]`，invoke 成员签名为 `(payload, options?: IpcCallOptions) => Promise<Result<T>>`（payload 类型与可选性对齐主进程 Zod schema，无参通道 `_payload?: void`），推送成员显式声明为 `StickyEventSubscriber<T>` 或 `EventChannelSubscriber<T>` 品牌类型。本地契约共 88 个通道成员（69 invoke + 5 sticky + 14 event，含 T9 合入的 8 个 `LOCAL_MODEL_*` 通道），加上 2 个不经 IPC 的同步本地桥成员 `getPlatform` 与 `getPathForFile`，合计 90 个成员。派生联合类型 `IpcInvokeChannel` / `IpcStickyChannel` / `IpcEventChannel` / `IpcPushChannel` 由 `ElectronApi` 映射类型自动推导，不手工维护清单。
2. **预加载用 `defineIpcBridge` 按三组通道清单生成桥对象**：`packages/preload/src/ipc-bridge.ts` 导出 `defineIpcBridge({ invoke, sticky, event })`——`invoke` 组统一经 `invokeTraced` 转发（保留 W3C traceparent 注入、`IpcCallOptions` 透传与 `Result<T>` 透传），`sticky` 组统一走 `createStickyChannel`（常驻监听 + 缓存重放），`event` 组统一走 `createEventChannel`（订阅与取消成对释放底层监听）。`index.ts` 中 `apiBridge: ElectronApi = { ...defineIpcBridge({...}), getPlatform, getPathForFile }` 由编译器强制校验契约完整性；桥接层不再有逐项方法映射或特殊参数包裹，`CARD_PIN_TOGGLE` / `CARD_COPY_TEXT` / `VOCABULARY_GET_BY_WORD` 由调用方直接传 schema 对象。
3. **invoke 与推送通道语义严格分离**：线协议通道名本身区分请求与推送，例如卡片「在主窗口打开」请求走 invoke 通道 `IPC_CHANNELS.CARD_OPEN_IN_HOME`（`card:open-in-home`），主窗口承接交接的推送走事件通道 `IPC_CHANNELS.CARD_EVENT_OPEN_IN_HOME`（`card:event:open-in-home`）；翻译「一停全停」订阅 `TRANSLATION_EVENT_ABORTED`（`translation:event:aborted`）而非 `TRANSLATION_ABORT`。`ElectronApi` 中的 `IpcInvokeChannel` 与 `IpcPushChannel` 类型互斥，从类型层阻断混用。
4. **渲染层 IPC 原语直接以通道常量寻址**：`callIpc` / `useIpc` / `subscribeIpc` 的首参分别约束为 `IpcInvokeChannel` / `IpcPushChannel`，成员类型、payload 参数与返回 `data` 类型全部由 `ElectronApi[channel]` 推导；`callIpc` 内部按 `Object.hasOwn` 扁平查找（避免命中 `Object.prototype` 成员），保留 `IpcCallOptions` 尾参按需传递、`traceId` 小写归一与断链哨兵、`subscribeIpc` 取消函数返回语义。业务代码统一从 `@app/shared`（或子路径）导入 `IPC_CHANNELS`，禁止再写 `'domain.method'` 字符串或嵌套 `window.api.<domain>.<method>`。
5. **E2E 与浏览器扩展边界**：Playwright `page.evaluate` 闭包在浏览器上下文执行、不能引用 Node 侧 import 的常量，因此 E2E 在 Node 侧读取 `IPC_CHANNELS.*` 并作为参数传入 `page.evaluate`，闭包内以 `window.api[channel]` 调用。`packages/extension` 的 MV3 Native Messaging / `chrome.runtime` 协议是独立跨进程协议，不属于桌面 `ElectronApi`，保持原样。

## 权衡：放弃嵌套命名空间

- **嵌套命名空间的收益**：`window.api.config.get` 书写短、IDE 补全按域分组、`domain.method` 字符串读起来像调用方法。
- **放弃它的代价**：扁平通道键如 `callIpc(IPC_CHANNELS.CONFIG_GET)` 比 `callIpc('config.get')` 或 `window.api.config.get()` 冗长，常量名也偏长（如 `CONFIG_UPDATE_MODEL_ASSIGNMENTS`）；IDE 补全一次性列出全部通道，不再有按域分组的二级菜单。
- **取舍结论**：接受这份表面冗长，换取**键本身就是线协议通道名**。此后调用点、`lib/ipc` 日志（`[ipc] config:get ok/failed`）、主进程 `handleTraced` 注册与 span 名（`ipc.receive:config:get`）看到的是同一个字符串，「方法名 ↔ 通道」错位在类型结构上不再可能发生。仅 `getPlatform` / `getPathForFile` 两个本地同步桥保留语义化名称键，因为它们本来就不经过 IPC 通道。

## 备选方案

- **保留嵌套 `ElectronApi`，仅加 lint 规则检查方法名与通道注释一致**：无法覆盖运行时字符串寻址，lint 规则只能做文本匹配，跨包重构时依然脆弱。
- **桥接表项写成 `{ channel, encode }` 对象以保留 preload 参数包裹**：重新引入了每个通道一份自定义配置，且偏离上游 `defineIpcBridge` 的纯通道数组契约；改为让契约入参直接对齐 Zod schema 更干净。

## 后果

- 新增或修改一个跨端通道时，契约（`ipc-channels.ts` + `types/api.ts`）、preload 桥接表（`invoke` / `sticky` / `event` 数组）、主进程 `handleTraced` 与渲染层 `IPC_CHANNELS.<KEY>` 调用点共享同一常量锚点；漏登桥接表成员会导致 `apiBridge: ElectronApi` 编译失败。
- `card.setPin(pin)` 等旧标量参数写法改为 `callIpc(IPC_CHANNELS.CARD_PIN_TOGGLE, { pin })`；`vocabulary.getByWord(word)` 改为 `callIpc(IPC_CHANNELS.VOCABULARY_GET_BY_WORD, { word })`。
- 单元测试与 E2E 中 mock `window.api` 的键同步变为 `IPC_CHANNELS.<KEY>` 对应的通道字符串。
