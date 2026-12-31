# @app/renderer AGENTS.md — 渲染进程架构与规则

> 全局红线与全仓任务路由见 [根 AGENTS.md](../../AGENTS.md)。本文件为该包规则唯一真源。
> 视觉与 token 纪律另见 [docs/DESIGN.md](./docs/DESIGN.md)；事件推送侧契约见本文 §4。

## 1. 架构分层与所有权

- **单向流动**：`entries ➔ features ➔ 跨域层 (components/hooks/lib/stores)`。Feature 间严格互相独立、禁止互相 import；跨域组合仅限 `dashboard` 编排域。
- **所有权原则**：业务代码就近收敛在 `features/<domain>/`，仅当真实出现第 2 个独立消费者时才上提到全局跨域层。
- **副作用隔离**：`features/<domain>/hooks/` 统一持有状态与 IPC（输出 ViewModel）；`features/<domain>/components/` 保持纯展示，不碰 IPC、不持有跨卡片状态。
- **应用身份信息**：名称、作者、许可证与仓库链接统一从 `window.__APP_ENV__.appInfo` 读取（经 `@/lib/app-info.ts` 的 `resolveAppInfo` 派生 releases / issues 子路径），严禁引入 `__APP_INFO__` 编译期全局常量。

## 2. Feature 规范

1. **入口驱动**：每个 feature 的 `index.tsx` 是唯一允许被外部 import 的文件，仅负责调用本域 hook 并向卡片传递 props，严禁深层路径引用（如 `@/features/x/hooks/...`）。
2. **状态下沉**：hook 必须在 feature 内部实例化，严禁在顶层 App 集中实例化导致壳层耦合。
3. **子域组织**：默认保持扁平；复杂父域允许二级 `sections/`（自包含且深度上限 2 层，section 间禁止互相 import）。
4. **Hook 书写结构**：新建或修改自定义 hook 时遵循七段式语义顺序与请求托管约定，模板与豁免边界见 §6.3 与 §3。

## 3. 请求层与 manual-only 铁律

所有 IPC 通信必须走「通道即键」安全包装层（ADR-0020），首参一律传 `IPC_CHANNELS.<KEY>` 常量；严禁手写 `window.api.<domain>.<method>` 嵌套调用、点分字符串或 `window.api[...]` + `if (!res.success)` 散装解构。

- **调用原语**：单接口请求一律使用 `useIpc(IPC_CHANNELS.<KEY>)`；多通道业务编排使用 `useManualRequest` 并在内部按需调用 `callIpc(IPC_CHANNELS.<KEY>, payload?)`——payload 直接传与主进程 Zod schema 对齐的业务入参（如 `CARD_PIN_TOGGLE` 传 `{ pin }`、`VOCABULARY_GET_BY_WORD` 传 `{ word }`），无参通道不传 payload。需要同步非通道本地桥时用 `window.api.getPlatform()` / `window.api.getPathForFile(file)`。
- **选项只落 hook 层**：`recordSuccess` 这类可序列化的调用选项写在 hook 的 options 里（`useIpc(IPC_CHANNELS.<KEY>, { … })`），由 hook 交给 lib，调用点不必在实参里排位置。
- **traceId 默认由 preload 现造，预生成只留给「发起前必须上屏」的定向场景**：常规调用不传 `traceId`，`callIpc` 的 options 只承载调用选项，id 由 preload 在 `invokeTraced` 里生成。当前本仓暂无预生成调用点；仅当后续页面确实需要在「调用发起前」把号摆上屏展示与对账时，才在 service 里用 `generateTraceId()` 现造并经 `callIpc(IPC_CHANNELS.<KEY>, payload, { traceId })` 传入，且须遵守两条：一次调用一个 id，严禁复用；不要把 id 塞进 hook options——hook 的 options 每次渲染只求值一份，会被该渲染内的每次 `run` 重复使用，在主进程造出并列的多条根链路。
- **manual-only 铁律**：所有异步请求写死 `manual: true`，严禁隐式轮询/自动触发，触发点必须显式（事件回调或挂载 `useEffect`）；防抖用 `useDebounceFn`，轮询用 `useInterval`。
- **请求状态归请求 hook 托管**：请求结果与在途状态直接消费 `useIpc` / `useManualRequest` 返回的 `data`、`error`、`loading`、`run`/`runAsync`、`refresh`（ahooks 内建 take-latest 丢弃过期响应，卸载自动使迟到回调失效）。请求结果只保留这一份来源：不要把 `data`/`error` 再镜像进 `useState`，不要手写 `mounted` 守卫，挂载首拉在 `useEffect(() => { run(); }, [run])` 里调 `run` 触发（`run` 引用恒定，写入依赖数组符合 exhaustive-deps），不要在 effect 里写 `callIpc(...).then(setX)`。
- **状态托管特例（写明理由）**：「当前在执行哪个动作」（如 `activeAction` 驱动单按钮反馈）等纯交互控制状态、粘性推送单一数据源状态机（如 `useUpdater`）、带乐观回滚的本地开关等可保留必要的 `useState`/`ref`，放在本地状态段并附一行 `// 状态托管特例：<原因>`。
- **首屏骨架看数据，慢加载看在途 `loading`**：`useManualRequest` 默认 `loadingDelay: 150`，150ms 内完成的请求 `loading` 全程为 `false`（挂载触发前首帧也是 `false`），因此 `loading` 只用于按钮刷新等慢加载/在途反馈；首屏骨架按「数据未返回」判定：
  - hook 把数据字段映射为 `data ?? null` 返回并透传 `error`（如 `personas: personas ?? null`），不新增首屏状态字段，也不要用 `?? []` 把首屏数据兜底成空数组（会抹掉「未返回」与「空列表」的区别）。
  - 组件在「④ 数据转换 / 派生」段内联写 `const showSkeleton = data === null && !error;`（`data` 指 hook 返回的可空数据字段）驱动首屏骨架：数据到达渲染真实内容与空态，首拉失败退出骨架走回退分支（ahooks 重试成功前保留 `error`，重试中不闪回骨架）。
  - 判据要求通道成功返回值非 `null`；若接口成功本身返回 `null`，在 service 中映射为非空对象或哨兵值。
- **安全纪律**：仅记录 channel、耗时与结果状态；严禁在日志中打印包含敏感路径与 URL 的入参 body。

## 4. 事件通道契约（主进程 ➔ 渲染层推送侧）

所有主进程 ➔ 渲染层推送通道，在 `@app/shared` 声明时必须**显式归类**为以下二选一，并在 `ElectronApi` 类型上可区分：

| 类别                  | 语义                                                     | preload 实现                                                                             | 渲染层消费契约                                                                      |
| :-------------------- | :------------------------------------------------------- | :--------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------- |
| **粘性状态** (Sticky) | 最新一条事件即当前状态（快照型：更新器状态机、配置变更） | `createStickyChannel` 包装（`StickyEventSubscriber<T>`）：常驻监听 + 缓存重放 + 引用守卫 | 经 `subscribeIpc(IPC_CHANNELS.<EVENT_KEY>, cb)` 挂载即得最新值，返回取消函数        |
| **普通事件** (Event)  | 错过即错过（Toast 型、一次性提示、进度脉冲）             | `createEventChannel` 包装（`EventChannelSubscriber<T>`），返回取消函数                   | 经 `subscribeIpc(IPC_CHANNELS.<EVENT_KEY>, cb)` 订阅，在 `useEffect` cleanup 中释放 |

**判据**：渲染层挂载迟到时，丢一条消息会不会导致 UI 显示错误状态？会 ➔ 粘性；只是少一次闪烁/提示 ➔ 事件。

铁律：

1. **事件不是状态源**。任何由事件驱动的 UI 状态，必须存在对应的 `invoke` 重取路径；事件只做「提示该刷新了」。渲染层持有的是缓存，不是第二真相源——缓存过期以重取为准，不以上次收到的事件为准。
2. **订阅必须成对释放**。消费侧 hook 的 effect cleanup 必须调用订阅返回的取消函数；禁止组件卸载后仍持有监听（泄漏的监听会在事件到达时对已卸载组件 setState）。
3. **高频流必须收敛**。速率可能达到每秒十次级的通道（进度、日志、字节级推送），消费侧必须节流 / 合并 / 窄选后再进状态，禁止逐事件 `setState` 引发整卡重渲染。工具：`useDebounceFn` / `useInterval`（同上一节），或自建 rAF 批量提交。
4. **禁止绕过包装层**。业务与壳层代码不得直接手写 `window.api[IPC_CHANNELS.<EVENT_KEY>]` 订阅；新增通道先在 `ElectronApi` 声明品牌类型并加入 preload `defineIpcBridge` 对应组数组，再通过 `lib/ipc.ts` 的 `subscribeIpc(IPC_CHANNELS.<EVENT_KEY>, cb)` 消费。

## 5. UI 组件选型与分层边界 (Interaction vs. Presentation)

**交互由组件库做，视觉由令牌做。** 不要求每一个视觉区块都套用 antd 组件，也不允许任何业务组件手写颜色与骨架。

两层边界（ADR-0010（editorial paper shell））：

| 层             | 职责                                                                  | 技术选择                                                                                                                                                                 |
| :------------- | :-------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **交互层**     | 弹层、焦点困闭、键盘导航、表单校验、虚拟滚动、消息提示、日期/下拉选择 | antd 组件（`Select` / `Input` / `Modal` / `Popover` / `Dropdown` / `message`）                                                                                           |
| **视觉呈现层** | 纸面卡、列表行、状态胶囊、空态、步骤条、详情表、图标                  | 本仓微件（`PaperCard` / `HairlineRow` / `StatusTag` / `EmptyState` / `ChoiceCard` / `Keycap` / `StatusDot` / `Icon`） + 设计令牌（`Icon` 的图标本体来自 `lucide-react`） |

硬规则：

1. **裸交互原语必须走 antd**：需要弹层、焦点管理、键盘导航、表单校验或虚拟滚动时，禁止手搓原生实现（例如禁止手写 `div` + `role="dialog"` 代替 `Modal`）。
2. **呈现形态不继承组件库皮肤**：卡片、列表行、状态标签、空态、步骤条等“只负责长什么样”的位置，**不再被要求套用 `Card` / `Tag` / `Empty` / `Steps` / `Descriptions`**，改用上表微件；这些微件内不带 `--color-*` 以外的颜色，也不暴露 className 让业务侧覆写颜色。
3. **禁止覆写 `.ant-*`**：业务组件内不得覆写 antd 类名；组件库皮肤差异只能在 `src/styles/antd-theme.ts` 的 `ConfigProvider` token 层修正。
4. **全部颜色走令牌**：只允许 `var(--color-*)` 与 Tailwind 语义类（`bg-paper` / `text-foreground-secondary` / `border-split` …）；hex 只允许出现在 `src/styles/design-tokens.ts`（`scripts/verify-prebuild.ts` 白名单），禁止 `text-[Npx]`。
5. **全局加载图标统一走 `AppLoadingIcon`**：加载图形唯一实现为 `src/components/ui/AppLoadingIcon`（双弧 + 发丝连线 `1em` SVG，颜色继承 `currentColor`），由 `AppProviders` 的 `ConfigProvider` 一处挂到 `button.loadingIcon` / `spin.indicator` / `select.loadingIcon`；业务侧只写 `<Button loading>` / `<Spin>` / `<Select loading>`，不手搓 Spinner SVG、不单独覆写 `loadingIcon` / `indicator`。旋转挂内层 `<g className="app-loading-spin">`，描边与关键帧单一来源在 `src/styles/antd-behaviors.css`（`min(18cqw, 5px)` + `vector-effect: non-scaling-stroke` 成对生效，设备像素下约 ≥27.8px 封顶 5px）。

包装组件的具体用法与 recipes 另见 [docs/DESIGN.md](./docs/DESIGN.md) §7。

### 1. 规范矩阵与查对表

| 业务场景 / UI 需求      | 优先标准组件 / 规范                                                                      | 严禁的重复造轮子 Anti-Pattern                                                                 |
| :---------------------- | :--------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------- |
| **状态小圆点 / 徽标**   | `<StatusDot tone="..." />`（列表行）或 `<Badge color="var(--color-*)" />`（需数字时）    | 裸手写 `<span className="size-2 rounded-full ..." />`                                         |
| **状态标签 / 业务标记** | `<StatusTag tone="success\|warning\|danger\|info\|neutral" dot? />`                      | 裸手写 `div/span` 拼装背景色与文字，或业务侧自带颜色类                                        |
| **交互提示 / 悬浮说明** | `<Tooltip title="...">` 或 `<Popover>`                                                   | 裸手写 CSS `hover:block` / 自定义悬浮层                                                       |
| **操作按钮与加载反馈**  | `<Button loading={...}>`（配合 `loadingDelay`）                                          | 裸手写 `<button>` 并手动插入 Spinner SVG                                                      |
| **数据展示与空态骨架**  | 空态 `<EmptyState />`；加载 `<Skeleton />`；数值/键值表按 §视觉呈现层微件                | 裸手写无数据提示（灰盒插画）、加载骨架占位                                                    |
| **卡片与容器布局**      | `<PaperCard />`（纸面分组的唯一容器，含 `title`/`subtitle`/`extra`/`flush`）· `<Flex />` | 自造第二套卡片基座、随意手写裸 `div.card` 并覆盖边框与阴影（`AppCard` 与 `.app-card` 已删除） |
| **可选中的配置项**      | `<ChoiceCard selected onSelect />`                                                       | 手搓整卡点击 + 选中态覆写品牌色                                                               |
| **列表分组分隔**        | `<HairlineRow first? />`                                                                 | 卡片套卡片、灰底块堆层级                                                                      |
| **快捷键提示**          | `<Keycap variant="weak\|accent" />`                                                      | 手拼 `<kbd>` 底色与边框                                                                       |
| **图标**                | `lucide-react` 按名导入 + `<Icon glyph={X} size="sm\|md\|lg" />`（尺寸/线宽由微件兜住）  | `@ant-design/icons`、图标字体、Emoji 伪图标、手写 `size={N}`                                  |

### 2. context7 MCP 文档即时查阅机制 (Docs-First)

在编写、封装或重构涉及第三方库（尤其是 Ant Design 组件、图标与 React 特性）的代码时，**严禁凭历史记忆盲猜 API、属性名或破坏性变更**：

1. **即时查阅最新契约**：必须调用 `context7` MCP 工具（先经 `resolve-library-id` 解析库标识如 `antd`，再通过 `query-docs` 查询精确组件 API 与用法示例）。
2. **版本与规范对齐**：本项目使用 Ant Design 现代版本，组件属性必须符合当前官方最新规范，禁止引入已过时或已被弃用的废弃属性。
3. **定制边界**：当组件库原生确有无法覆盖的特异化场景时（如 4 阶段多色堆叠进度条），允许使用语义化容器（如 Flex + ARIA）扩展，但前缀/后缀、小圆点及 Tooltip 交互仍必须最大化复用 AntD 基础原语。

### 3. 无边框窗口的拖拽区与浮层命中（Electron）

无边框窗口（`frame: false`）靠 `.drag-region`（`-webkit-app-region: drag`）让区域可拖动。**Electron 判定拖拽区是按几何矩形，而不是按 DOM 绘制层级**：任何 portal 浮层叠在拖拽区上方时，鼠标事件会被当成「拖窗口」吞掉，表现为 **hover 无高亮、点击无反应**，而键盘依然可用（不经过命中测试）—— 这个不对称是判断此问题的关键证据。

规则：

1. 拖拽区内的可交互元素（链接、按钮、开关）必须加 `.no-drag`；
2. **浮层要把 `no-drag` 挂在浮层根节点上**，而不是只加在触发按钮上：`<Dropdown rootClassName="no-drag">`、`<Popover rootClassName="no-drag">`、`<Tooltip overlayClassName="no-drag">`（antd 各组件挂载位置不同，以实际 popup 根节点为准；改完用 `getComputedStyle(popup).webkitAppRegion === 'no-drag'` 自检）；
3. 模态层（`Modal` / `message`）通常居中、不落在拖拽区内，但若浮层贴顶（如顶部溢层菜单），同样适用第 2 条。

> 实例：更新窗口的信息区整块是拖拽区，右上角「更多」菜单弹出后落在该矩形内，未加 `no-drag` 时用户手点无效、自动化测试却点得动（CDP 注入事件绕过浏览器进程的命中测试）—— 单靠 e2e 无法发现，必须真窗口手验。

## 6. 组件书写约定与七段式语义模板

### 1. 结构与导出纪律

- **一组件一文件夹**：组件一律为 `Xxx/index.tsx`（PascalCase 目录，本体实现而非桶文件，不触发 Biome `noBarrelFile`）。
- **Props 接口规范**：Props 类型必须使用 `export interface XxxProps` 声明（空 props 统一采用 `export type XxxProps = Record<string, never>`），禁止行内字面量。
- **导出与 Memo 规范**：展示卡片统一使用具名导出并包裹 `memo`（`export const X = memo(_X)`，杜绝 `export default`）；入口容器组件使用 `export { XFeature }`，不套 memo。
- **React Compiler 纪律**：全仓由 React Compiler 全自动接管依赖记忆化，禁止手写样板式 `useMemo` 与 `useCallback`；遵守组件纯函数渲染，严禁在 render 期间读写 `ref.current`（Biome `useReactCompiler` 为 error 刚性阻断）。展示组件按约定包裹外层 `memo(_Xxx)` 导出以阻断跨组件重渲染。

### 2. 组件代码七段式语义模板

组件源码必须严格按以下语义块自上而下单向布局，禁止状态、异步与副作用穿插混杂：

```tsx
// 1. 私有常量（模块级静态配置，组件外声明避免 re-render 重复分配内存）
const DEFAULT_PAGE_SIZE = 20;

// 2. 可抽离的纯逻辑/子渲染函数（无外部 hook 依赖，便于单独单测）
function formatItem(item: Item) { return ...; }

// 3. 组件本体（私有命名 _Xxx）
const _UserCard = (props: UserCardProps) => {
  // ① 变量声明、解构（Props 属性、全局 Store / Context / 多语言订阅）
  const { title, userId, onRefresh } = props;
  const { message } = App.useApp();
  useLingui(); // 多语言上下文订阅（与 App.useApp() 同属 ①）

  // ② 组件状态（useState, useRef, useReducer 等本地可变状态）
  const [filterText, setFilterText] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);

  // ③ 网络IO / 异步操作（useIpc, useManualRequest 等通信 Hooks）
  const { data, loading, runAsync } = useIpc(IPC_CHANNELS.PERSONAS_LIST);

  // ④ 数据转换 / 派生（React Compiler 自动记忆化推导，无需手动 useMemo）
  const filteredList = data?.filter((item) => item.name.includes(filterText)) ?? [];

  // ⑤ 逻辑处理函数（事件响应回调、交互处理 handler）
  const handleItemClick = (id: string) => { ... };

  // ⑥ 组件 Effect（useEffect 外部系统同步、事件监听与清理）
  useEffect(() => { ... }, [userId]);

  // ⑦ 组件渲染（返回单一或片段 JSX 结构）
  return <PaperCard title={title}>...</PaperCard>;
};

// 4. Props 类型定义（必须具名 export interface）
export interface UserCardProps {
  title: string;
  userId: string;
  onRefresh?: () => void;
}

// 5. 导出与 Memo（展示组件统一 memo 包装具名导出）
export const UserCard = memo(_UserCard);
```

> **语义分块纪律**：
> 1. **静态在外、动态在内**：常量与纯函数必须提取到组件函数体外部，不占用重渲染开销。
> 2. **单向线性流**：函数体内严格遵循 `解构 ➔ State ➔ IO ➔ 派生 ➔ Handlers ➔ Effect ➔ JSX`。
> 3. **无内容跳过不颠倒**：若无“网络IO”或“Effect”，可保留单行注释占位或自然跳过，但绝不可颠倒相对顺序。

### 3. 自定义 Hook 七段式语义模板

自定义 hook 按与组件一致的语义顺序组织，属于**结构约定**：只锁各段相对顺序，**空段直接跳过、不写占位注释**。请求结果归 ③ 托管的边界与首屏骨架判据见 §3，订阅成对释放见 §4。

- **模块外层**：私有常量 → 可抽离纯函数（无 hook 依赖的数据映射/格式化，便于单测）→ `export function useXxx` 本体（具名导出）。入参类型复杂或返回契约被外部 Props 引用时可声明 `UseXxxOptions` / `UseXxxResult` interface；简单 hook 靠 TypeScript 推导返回类型即可。
- **函数体内顺序**：`① 参数与上下文解构 ➔ ② 本地交互 State/ref ➔ ③ 网络 IO（useIpc / useManualRequest）➔ ④ 数据转换与派生 ➔ ⑤ 动作与事件处理函数 ➔ ⑥ Effect ➔ ⑦ 返回契约对象`。
  - ② 放搜索词、选中项、`activeAction` 等本地 UI/交互状态；④⑤ 遵守本节 1 的 React Compiler 纪律。
  - ⑦ 返回一个集中的契约对象（ViewModel 与业务动作函数）；透传受控变更时用 `onXxxChange` 等业务语义命名，不把一组裸 `setXxx` 散给组件。

```ts
import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import { useEffect, useState } from 'react';
import { useIpc } from '@/hooks/useIpc';

// 可抽离纯函数（无 hook 依赖，便于单测；私有常量同样声明在模块外层）
const matchesKeyword = (title: string, keyword: string) => title.includes(keyword);

export function useNotes() {
  // ② 本地交互 State（搜索词等纯 UI 状态；空段 ① 直接跳过）
  const [keyword, setKeyword] = useState('');

  // ③ 网络 IO（单接口 useIpc；多通道编排 useManualRequest）
  const {
    data,
    error,
    loading: isLoading,
    run: fetchNotes,
    refresh,
  } = useIpc(IPC_CHANNELS.NOTES_LIST);

  // ④ 数据转换与派生（data ?? null 约定与首屏骨架判据见 §3）
  const notes = data?.filter((n) => matchesKeyword(n.title, keyword)) ?? null;

  // ⑤ 动作与事件处理函数
  const handleRefresh = () => void refresh().catch(() => undefined);

  // ⑥ Effect（挂载首拉显式触发；订阅释放见 §4）
  useEffect(() => {
    fetchNotes();
  }, [fetchNotes]);

  // ⑦ 返回契约对象（集中暴露 ViewModel 与业务动作）
  return {
    notes,
    error,
    isLoading,
    keyword,
    onKeywordChange: setKeyword,
    onRefresh: handleRefresh,
  };
}
```

## 7. 国际化 (i18n)

- **源码直书中文**：文案以 LinguiJS 的 `t` 宏包裹（`t`文案``），中文原文即 msgid（Source-as-Key），杜绝层级 JSON 键名。
- **提取与完整性校验**：改动文案后必须在根目录执行 `pnpm i18n:extract` 抽词条，**补译 `en-US/messages.po` 前必须先读 [.agents/rules/i18n-copy.md](../../.agents/rules/i18n-copy.md)**（遵守 R1–R11、术语表、长度预算与自检清单），随后运行 `pnpm i18n:check`（缺译即失败）。
- **动态按需加载**：`locales/i18n.ts` 经 `dynamicActivate` 动态加载语言包 Chunk（已加载 catalog 走 `loadedLocales` 去重），组件通过 `useLingui()` 响应式监听语言切换；已静态内联场景用 `activateLocaleSync` 同步装载并激活。
- **首帧语言引导**：主进程 `HomeWindowModule` / `UpdaterWindowModule` 创建窗口时把语言偏好（`parseLanguageMode` 收窄）写进 URL query（`STARTUP_LANGUAGE_QUERY_KEY` = `'language'`），渲染入口挂载 React 前完成激活，保证首帧即为目标语言，不闪 Source-as-Key 中文：home 入口在 `bootstrap()` 中 `await activateStartupLocaleSafely()` 动态语言包 Chunk（内部调 `activateStartupLocale()`，启动壳遮罩期间预激活，Chunk 加载失败记英文错误日志并降级挂载不卡启动壳）；updater 入口静态内联两个语言包（`locales/preloaded-messages.ts`）并 `activateStartupLocaleSync()` 同步激活，首帧即带文案、无空白帧。运行时切换仍由 `AppProviders` 经 `IPC_CHANNELS.CONFIG_GET` 与 `IPC_CHANNELS.CONFIG_EVENT_CHANGED` 驱动。

## 8. 提交前门禁

- 根目录执行：`pnpm typecheck` · `pnpm lint` · `pnpm test`。
- 文案改动追加执行：`pnpm i18n:check`。

## 9. 视觉真源与定版原型

- **视觉唯一真源**：[docs/DESIGN.md](./docs/DESIGN.md)（燕子编辑部 · 纸感版 v3 浅色单主题，三层暖灰 `#E7E5DF/#F7F7F4/#FCFCFA` + 限用栗棕 `#7D553B` + 中性化派生面，已移除旧 `paseo-antd-themes` 双主题依赖，单一色板真源落地于 `src/styles/design-tokens.ts` → `src/styles/antd-theme.ts` → `src/styles/index.css`）；方向与 IA 决策见 [ADR-0010](../../docs/adr/0010-editorial-paper-shell-and-command-palette-ia.md)（取代 [ADR-0009](../../docs/adr/0009-monochrome-editorial-and-three-tab-ia.md)），Impeccable 根级索引见 [DESIGN.md](./DESIGN.md) 与 [.impeccable/design.json](./.impeccable/design.json)。
- **定版原型**：[docs/prototypes/Snapword-Prototype.html](./docs/prototypes/Snapword-Prototype.html) 已于 2026-12-05 定版、2026-12-06 完成辅助色清洗同步（已取代原 `01`–`06` 六张草案画布），**作为视觉与布局实现依据**；原型本身**不是运行时代码**：不参与构建与打包，不受 `pnpm typecheck` 与 Biome 检查约束（已在 `biome.json` 排除），内部示例文案不进 `messages.po`。
- **同步义务**：调整设计规范或原型时，同 PR 同步更新 `docs/DESIGN.md`、`DESIGN.md` / `.impeccable/design.json`、本文件与 `docs/README.md` 索引。

## 10. 模型服务商池与场景指派的渲染层落位（ADR-0013）

- **设置中心 7 选 1 单页骨架 + 分组注册表**（`features/settings`）：左栏 7 组目录与右侧单页同源——顺序/标题/描述在 `lib/settings-groups.ts`（`SETTINGS_GROUP_IDS` / `settingsGroupTitle` / `settingsGroupDescription` / `settingsGroupTestIds`），深链协议（存储键 / 事件名 / 别名归一化，复用 `@app/shared/constants/settings` 的 7 个分组 ID 白名单单一事实源）在跨域层 `src/lib/settings-sections.ts`（`SETTINGS_SECTION_IDS` / `resolveSettingsSectionId` / `consumePendingSettingsSection`，命令面板与设置页共用此一份，禁止再在 `CommandPalette/lib/palette.ts` 复写），图标与正文渲染入口在 `components/SettingsGroupRegistry`（`SETTINGS_GROUP_ENTRIES`：`id` + `icon` + `render(ctx)`；`SettingsGroupContext` 只注入跨分组共用的偏好配置（`appConfig` / 自动启动状态 / 写入回调）与模型分组写入能力，角色、术语表、备份、诊断四组的 hook 由各自正文组件按需实例化，切走即卸载）。后续票据只补这两处并用 `SettingsGroupPage` 包裹正文，目录高亮、深链（`snapword:settings-section`）、分组记忆（`snapword:settings-active-group`）、切换后滚动归零统一由 `index.tsx` 处理；内容区收敛 `660px`，页头「标题 + 描述 + 发丝线」，正文 1–3 张 `PaperCard`（行列表用 `flush`）+ `HairlineRow`，测试定位约定 `settings-nav-<id>` / `settings-group-<id>` / `settings-group-heading-<id>`。
- **设置页行排版与浮层契约**（`features/settings/lib/surface-style.ts`）：`SETTINGS_ROW_LABEL_CLASS` / `SETTINGS_ROW_TITLE_CLASS` / `SETTINGS_ROW_DESC_CLASS` 三件套与变体（`_STATIC` 不可选中 / `_STACKED` 多控件堆叠 / `_RELAXED` 长段落 / `_INLINE` 内嵌控件）加 `SETTINGS_POPUP_CLASS_NAMES` / `SETTINGS_SELECT_POPUP_CLASS_NAMES` / `SETTINGS_MODAL_CLASS_NAMES` 是唯一来源，分组卡只 import 不复写；改行距、字号或 `.no-drag` 纪律只改此文件。
- **设置页「备份与迁移」发丝线双行 + 导入预览胶囊化**（`features/settings`）：`components/BackupCard` 为单张 `PaperCard flush` + 两行 `HairlineRow`（导出 / 导入），导出行为全组唯一实心主按钮，行内摘要文案由 `lib/backup-summary.ts` 的 `resolveExportSummary` / `formatExportSummary` 生成（三路条数由 `hooks/useBackup.ts` 经既有只读通道 `IPC_CHANNELS.VOCABULARY_COUNT` / `IPC_CHANNELS.TERMS_LIST` / `IPC_CHANNELS.PERSONAS_LIST` 拉取，任一路失败即整块隐藏）；`components/BackupImportModal` 宽 `540px`，用 `formatBackupFileName` 文件名胶囊 + `summarizeBackupPreview` 四枚统计胶囊（`import-stat-vocabulary|terms|personas|settings`）+ 两张 `ChoiceCard`（`import-strategy-merge|overwrite`）替代 `Descriptions` 表格，覆盖模式追加 `Alert` 警示；备份快照结构与导入合并/覆盖语义不变（ADR-0013）。
- **设置页「软件更新与自检诊断」单框发丝线列表**（`features/settings`）：`components/UpdatesDiagnosticsCard` 两张 `PaperCard flush`——「当前版本」行（`检查更新` 为全组唯一实心主按钮，唤起 #85 更新窗）与「8 项自检诊断」行（`运行诊断` / `复制诊断信息` / `打开日志目录` 次级，`清空日志` 常态 `type="text"` 危险态 + `Popconfirm` 二次确认）；检查项语气与文案映射收敛在 `lib/diagnostic-status.ts`（`EXPECTED_DIAGNOSTIC_CHECK_IDS` / `resolveDiagnosticTone` / `diagnosticStatusLabel` / `diagnosticCheckTitle`），8 项检查项一项不裁；保留 testid `run-diagnostics-btn` / `copy-diagnostics-btn` / `diagnostics-empty-state` / `diagnostics-results-list` / `diagnostic-item-<id>` / `diagnostics-error-logs`。
- **设置页「模型与接口」路由表 + 端侧引擎管理卡 + 分步 Modal 向导**（`features/settings`）：外层统一使用 `PaperCard` + `CardTitle`（右上唯一主按钮「添加服务商」）；上半区 `ModelAssignmentCard` 紧凑双行「场景路由」——「主翻译模型」与「阶段 2 语境决策模型」可搜索下拉（按服务商分组、按能力过滤并跳过空模型服务商，语境决策首项固定「跟随主翻译模型」空串哨兵，附单槽测速与缺密钥快捷跳转），改选即经 `IPC_CHANNELS.CONFIG_UPDATE_MODEL_ASSIGNMENTS` 持久化并生效；模型服务商区域置顶 `LocalEngineCard`（「Snapword 端侧引擎」管理卡片，由 `SettingsGroupRegistry` 的独立子组件 `LocalEngineSection` 按需实例化 `hooks/useLocalModels.ts` 经 `IPC_CHANNELS.LOCAL_MODEL_*` 通道驱动（120ms 进度更新仅重渲染 `LocalEngineCard`，不波及指派表单与服务商池），纯格式化与运行态映射在 `lib/local-model-format.ts`），顶部实时展示引擎运行态徽标（未下载 / 已休眠 / 唤醒中 / 切换中 / 运行中 / 异常）、硬件加速后端标签（`Vulkan GPU` / `Metal GPU` / `CPU` / GPU 降级提示）与「立即释放内存 / 重置引擎」按钮，并列出两档 Qwen3.5 端侧模型体积/硬件建议/安装态与已安装总磁盘占用，支持一键下载、实时进度条与取消、删除及一键「设为默认主翻译模型」；翻译卡片（`features/card`）经 `lib/local-wakeup.ts`（`doesRequestUseLocalModel` / `shouldShowLocalModelWakeupHint`）与 `useCardTranslation` 订阅 `IPC_CHANNELS.LOCAL_MODEL_EVENT_RUNTIME_STATUS`，在端侧唤醒/切换且尚未收到首包流式片段或词典结果时于 `CardSkeleton` 展示轻提示「正在唤醒本地模型…」，首包到达无缝切回正常展示；下半区 `ProviderPoolCard` 为发丝线单行服务商清单（对内置 `snapword-local` 展示「系统内置」「内置端侧 · 免密钥」与「测试连接」，隐藏「配置」与删除入口）；新增与编辑收敛至三步 `ProviderWizardModal`（连接信息 → 密钥与验证 → 模型列表），服务商模板仅保留「自定义（OpenAI 兼容）」与「System One 决策模型」，支持草稿直测连接、端点路径实时预览与 `/models` 搜索勾选。零调参生效后温度滑块等高级调参控件已整体移除。
- **命中词高亮切分共享纯函数**：`src/lib/highlight.ts`（跨域层）导出 `splitHighlightSegments` / `HighlightSegment`，翻译页「只读捕获原句」（`features/translation/components/TranslationResult`）与生词本「语境原句」（`features/vocabulary/components/VocabularyDetail`）共用：词边界 `\b` 全量命中优先，无边界时退回 `indexOf` 首次子串命中（CJK / 屈折 / 连字符场景），禁止再在 feature 内另写一份切分算法。
- **翻译历史速览摘录共享纯函数**：`src/lib/history-preview.ts` 导出 `formatHistoryPreview`，侧栏「最近翻译」（`features/translation/components/RecentTranslations`）与命令面板「历史」作用域（`components/layout/CommandPalette/components/HistoryScopeList`）共用：以 `item.result.mode` 为判别式，句子取译文、词条优先语境义、否则首条词典义并保留「词性 + 释义」。spec #93 起第二个入参 `HistoryAbortPreviewText`（`superseded` / `userStopped`）承载终止原因兜底文案：`status === 'aborted'` 且无有效部分译文时回退展示终止原因，避免列表空白行；两处列表对 aborted 条目统一渲染 `<StatusTag tone="warning">已终止</StatusTag>`。归一逻辑只有 `normalizeHistoryAbortReason` 一份（`translation-lifecycle.ts` 的 `resolveHistoryReplayFlags` 也调它）。
- **终止原因文案唯一产出点**：`src/lib/history-abort-copy.ts` 导出 `abortReasonLabel(reason)` 与 `historyAbortText()`，结果区提示条（`TranslationResult`）与两处历史列表共用；「因发起新翻译已终止 / 用户手动停止」严禁在组件里再写一遍。`t` 宏留在此文件（编译期宏，非运行时 lingui），`history-preview.ts` 保持文案无关、仍由调用方注入。
- **主窗口跨窗口请求生命周期**（`features/translation`）：`lib/translation-lifecycle.ts` 承载三条纯判据——`resolveHandoffRequestId`（仅 `inFlight && requestId` 才续接）、`decideHandoffBackfill`（交接竞态用 `IPC_CHANNELS.HISTORY_GET`（`{ id }`）幂等回填；空结果是缓存命中的正常路径，且仅在仍绑定该 `requestId` 时覆盖）、`resolveHistoryReplayFlags`（aborted 历史带回终止原因）。`hooks/useTranslation.ts` 订阅 `IPC_CHANNELS.TRANSLATION_EVENT_ABORTED` 实现一停全停；停止/清空传 `reason: 'user_stopped'`、发起新翻译传 `reason: 'superseded'`（不依赖 abort 返回值）；「重试 / 重新翻译」经 `handleRetranslate` 带 `bypassCache: true`；点开 aborted 历史只回填不发请求，结果区按 `abortReason` 渲染原因条与「重新翻译」。
- **文本匹配键归一化共享纯函数**：`src/lib/text-match.ts` 导出 `normalizeMatchKey`（`trim` + NFC + `toLowerCase`，有意不用 NFKC），术语去重（`lib/glossary.ts`）、生词聚焦定位（`features/vocabulary/hooks/useVocabulary.ts`）与语境义比对（`features/vocabulary/lib/vocabularyHelpers.ts` 的 `resolveMatchedSenseIndex`）共用，禁止再内联手写归一化链。
- **能力过滤共享纯函数**：`src/lib/model-capability.ts`（跨域层）导出 `protocolSupportsCapability` / `filterProvidersByCapability`，三处「服务商×模型按 MODEL_PROTOCOL_CAPABILITIES 过滤并展平」统一复用（`features/settings/lib/model-options.ts` 的 `buildAssignmentGroups` / `buildJudgeOptions`、`features/card/lib/retranslate.ts` 的 `buildModelChoices`、`CommandPalette/lib/palette.ts` 的 `buildPrimaryModelOptions`）；`lib/` 内纯函数零 IPC、零 React，供组件与无头测试直接复用。
- **翻译卡片重译气泡**（`features/card`）：底栏「重译」弹出的 `CardEditBubble` 内「角色」与「模型」下拉并排（向上滚动菜单）；子菜单互斥收起（开「角色」即收「模型」，反之亦然，点击气泡外部收起整个气泡，Spec §5）；`lib/retranslate.ts` 提供 `buildModelChoices`（仅 translate 能力模型，typesafe-systemone 自动过滤）/ `resolveInitialModelRef` / `buildTranslationPayload`；重译经 `IPC_CHANNELS.TRANSLATION_TRANSLATE` 入参可选 `modelOverride` 仅本次生效，不写回全局 `primaryModel`。
- **翻译卡片划词失效兜底与窗口生命周期**（`features/card`，spec #93）：`CardNotice` 四路分流顺序即语义优先级——`failureCode === 'PasswordField'` 硬拦截态（零剪贴板/零 OCR 入口）→ 带 `failureCode` 的兜底引导态（差异化原因 + 剪贴板预览盒/读取引导 + 置灰禁用「截图 OCR 取词」外包 `<span>` 配 `Tooltip title="规划中"` + 全块唯一实心栗棕主按钮）→ 运行期报错态（#84 贴顶红字，保留底栏）→ 纯提示态；文案映射在 `lib/notice-copy.ts`（`captureFailureNotice` / `captureFailureHint` / `clipboardFallbackGuide` / `clipboardFallbackHint`，兜底引导行按 `clipboardFallback.status` 差异化：`empty` / `non_english` / `too_long`（含 20,000 字上限）/ `ready_preview`，主进程只下发结构化快照、不再持有文案表），「读取剪贴板」裁决在 `lib/clipboard-fallback.ts`（`decideClipboardFallback` 只认 `ready_preview` 且带文本时开译，否则只更新卡内联提示）。顶栏图钉语义为**窗口置顶**（`置顶卡片（切到其他窗口仍保持最前）` / `取消置顶`，经 `IPC_CHANNELS.CARD_PIN_TOGGLE` 直控 `win.setAlwaysOnTop`），`inputSource === 'clipboard'` 时在模式胶囊后追加中性「剪贴板」`StatusTag`；`auto_pin` 自动防误关浮条已整体删除。`CardFeature` 在 `document` 上监听 `keydown`，经 `lib/escape-priority.ts` 的 `resolveCardEscapeAction` 裁决：重译气泡已展开（DOM 存在 `[data-testid="card-retranslate-bubble"]`）时 Esc 归气泡，否则 `hideCard()`；**判据不得改用 `event.defaultPrevented`**（与气泡同为 `document` 层监听时注册顺序不可靠）。`useCardTranslation` 的 `hideCard` / `openInHome` **不再中止在途请求**，`openInHome` 携带 `requestId` + `inFlight` + `streamingText` + `lookupPhase` + `inputSource` 交接；中止只留两条路径：显式「停止」→ `user_stopped`、发起另一个任务 → `superseded`（`lib/request-lifecycle.ts` 的 `shouldSupersedeActiveRequest`，同归一化文本+语境+模式交由主进程 Single-Flight 合并，归一化统一引用 `@app/shared/utils/text` 的 `normalizeDedupeText`，与主进程指纹同口径），显式重译/重试带 `bypassCache: true`；收到 `notice` 动作**不得**以 `superseded` 中止在途请求（提示态不是新翻译），只把卡片从该请求上摘下。**流式事件归属统一走跨域 `@/lib/translation-event` 的 `shouldHandleTranslationEvent`**（缓存命中的 `FINISH` 与合并回放先于 `requestId` 返回，必须认领，否则卡骨架屏）；卡片与主窗口共用同一判据，两处 hook 只负责维护 `activeRequestIdRef` / `awaitingRequestIdRef` / `inFlightRef` 三个引用，**禁止各自复制一份身份比较**；「拿到终态就释放两个在途引用」统一走跨域 `@/lib/request-release` 的 `releaseActiveRequest(activeRequestIdRef, inFlightRef)`。卡片点「停止」时若 `requestId` 尚未返回，经 `features/card/lib/stop-intent.ts` 置「已停止意图」：迟到事件一律被 `allowsResultEvent` 拒写，id 一到由 `resolveRequestIdBinding` 补发 `abort(user_stopped)`（`features/card` 与 `features/translation` 不得互相 import，第二个消费者出现时按 §1 上提到 `lib/`）。卡片兜底引导态在 `ready_preview` 且 `autoDowngradedReason === 'length_limit'` 时追加一句轻提示「内容超过 2,000 字，已改为先预览确认」（`data-testid="card-notice-auto-downgraded"`，走 `text-foreground-muted` 既有节奏，不新增视觉）。
- **命令面板**（`components/layout/CommandPalette/lib/palette.ts`）：`buildPrimaryModelSwitchEntries` 动态生成「切换主翻译模型」候选（仅 translate 能力模型并标注当前使用），回车经 `IPC_CHANNELS.CONFIG_UPDATE_MODEL_ASSIGNMENTS` 更新全局指派。
- **命令面板纸感视觉表达式**（`components/layout/CommandPalette/lib/palette-visual.ts`）：`paletteRowStateClass` / `paletteRowTitleClass` / `paletteIconBoxClass` / `paletteRightGroupClass` / `paletteScopeTabClass` / `paletteSubPillClass` / `paletteScopePrefixClass` / `paletteScopeCountClass` / `paletteToggleStateClass` 等纯函数与 `PALETTE_LIST_CLASS` 常量，供历史 / 命令 / 生词三个作用域列表共用；行内不写视觉三元表达式，新增态一律先扩此文件（单测 `tests/unit/palette-paper.test.ts` 锁定），只消费 `bg-primary-light` 等既有令牌，不引入裸 hex。
- **密钥纪律**：渲染层仅见脱敏 `apiKeyStatus`，API Key 写入经 `IPC_CHANNELS.CONFIG_PROVIDER_SET_API_KEY` 单向通道（null / 空串 = 清除），永不回读明文或密文。
- **设置第 4/5 组：翻译角色与术语表**（#81）：`PersonasCard` 在第 4 组纸面化（`PaperCard` + `HairlineRow` 行列表：单选默认角色、`当前默认` / `系统内置` 胶囊，系统内置 `通用技术` 不可删；新增/编辑用 `Modal`，长度上限真源在 `@shared/schemas/personas`（`PERSONA_NAME_MAX_LENGTH` / `PERSONA_PROMPT_MAX_LENGTH`，渲染侧 `features/settings/lib/personas.ts` 的 `validatePersonaDraft` 直接引用、禁止放宽））；术语表在第 5 组内联增删改，原「前往术语表管理」入口卡已删除。术语表纯逻辑（`validateTermDraft` / `filterGlossaryTerms`）与状态 hook（`useGlossary`）按「第 2 个独立消费者才上提」收敛到跨域层 `src/lib/glossary.ts` + `src/hooks/useGlossary.ts`，长度上限 `MAX_TERM_LENGTH` / `MAX_TERM_TRANSLATION_LENGTH` 同样直接引用 `@shared/schemas/terms`（不在渲染侧复刻字面量），设置域与生词本语境各自 import，feature 之间仍零 import；术语表数据契约与备份格式未变，删除不挂撤销条（设置页即时完成并 toast）。**#79 拆死角入口后**：生词本语境侧栏只剩生词列表（标签筛选 / 排序 / 清空），不再消费 `useGlossary` 的规则计数与筛选，`VocabSubView` 与 `snapword:vocab-tab` 深链协议已随二级切换一并删除；`useGlossary` 当前唯一消费者是设置第 5 组。
- **网页翻译记录只读展示**（工单 #125 / spec #116）：状态语义档位与消耗文案的唯一产出点在跨域层 `src/lib/page-translation-history.ts`（`PAGE_TRANSLATION_STATUS_TONES` / `pageTranslationStatusLabel` / `pageTranslationCostText`，五种状态 `running` / `ok` / `partial` / `aborted` / `limit-reached` 一一映射 StatusTag 档位），两处消费者共用、禁止各自内联文案：① 语境侧栏 `features/translation/components/PageTranslationHistory`（数据来自 `hooks/usePageTranslationHistory.ts`，挂载时经 `callIpc(IPC_CHANNELS.PAGE_TRANSLATION_HISTORY_LIST, { limit })` 显式拉一次、上限 `SIDEBAR_PAGE_HISTORY_LIMIT`，manual-only 无轮询）；② 命令面板历史作用域 `components/layout/CommandPalette/components/HistoryScopeList` 顶部只读分组（`PALETTE_PAGE_HISTORY_LIMIT` + `lib/palette.ts` 的 `filterPageTranslationItems`，条目纳入扁平下标与键盘导航，回车 / 外链按钮经专用只读通道 `callIpc(IPC_CHANNELS.PAGE_TRANSLATION_HISTORY_OPEN_SOURCE, item.url)` 打开来源页面——**不得**借道 `IPC_CHANNELS.SHELL_OPEN_EXTERNAL`（受主进程 origin 白名单约束会被静默拦截），且打开失败必须经 `message.error` 提示用户、不得静默吞掉）。两处一律**只读**：不提供删除 / 清空 / 触发 / 停止入口（写入只归主进程桥接处理器），不新增桌面独立窗口，不扩充 PRD `IA-01`～`IA-44` 验收矩阵；展示单测见 `tests/unit/page-translation-history-view.test.ts`。
- **自定义协议深链消费（工单 #155 / ADR-0018）**：`entries/home/App.tsx` 经 `subscribeIpc(IPC_CHANNELS.DEEP_LINK_EVENT_ACTION, ...)` 订阅主进程粘性深链通道并委托跨域纯函数 `src/lib/deep-link.ts`（`applyDeepLinkAction`，内部以对象引用 `WeakSet` 防止粘性通道重挂载重复消费，同时保留连续触发同 URL 新对象的响应能力）。`vocabulary` 导航 `/vocabulary`；`settings` 若带白名单 `section` 则写入该分组，无 `section` 时回落默认分组 `'general'`，均写入 `SETTINGS_SECTION_STORAGE_KEY` 并派发 `SETTINGS_SECTION_NAVIGATE_EVENT` 后导航 `/settings`；`translate` 经 `useAppStore.pendingDeepLinkTranslate` 交接给 `TranslationFeature` 并仅调用 `handleTextChange` 填词与聚焦光标（超限截断时弹 warning 提示），**严禁**调用 `handleTranslate` 或 `callIpc(IPC_CHANNELS.TRANSLATION_TRANSLATE, ...)`；单测见 `tests/unit/deep-link-consumer.test.ts`。
