# @app/extension — 浏览器扩展（网页翻译）

> 状态：**MV3 构建骨架、通用 DOM 引擎与页面级编排均已落地**（`vite.config.ts`、`manifest.json`、B-13 客户端、service worker 会话编排与两步历史记账、content script 零规则表正文扫描 + 请求分段聚合 + 视口懒加载 + Shadow DOM 穿透 + 截断祖先撑开/回滚、popup/快捷键入口）。
>
> 上游决策：[ADR-0014](../../docs/adr/0014-extension-and-page-translation.md)。跨进程契约：[extension-bridge.md](../../docs/contracts/extension-bridge.md)（B-13）。领域术语：[GLOSSARY.md](../../GLOSSARY.md)。

## 1. 定位

在浏览器页面内把整页内容翻译为双语对照，交付物是一个 **MV3 扩展**，独立 Vite 构建、以「加载已解压扩展」分发，**不进 electron-builder 打包**（根 `package.json` 的 `dependencies` 仍只含 `@app/main`）。

它**强依赖** Snapword 桌面端处于运行状态：桌面端是唯一的模型出口，扩展本身不做任何上游请求。

## 2. 包级硬红线

1. **禁止出现任何模型凭据或端点**：不得有 `apiKey` / `baseUrl` / `https://…/chat/completions` 之类字面量；扩展无法表达"用哪个服务商"。
2. **禁止复制提示词**：`sentence-v1` 等模板只存在于 [`prompt-contract.md`](../../docs/contracts/prompt-contract.md) 与主进程；扩展内出现提示词文本即违规。
3. **禁止 Node 能力**：不得 `import 'node:*'`，不得用 `process` / `__dirname` / `Buffer`；扩展运行在浏览器沙箱。
4. **禁止复用 renderer 代码**：`@app/renderer` 的组件与样式绑定 Electron 运行时，不可跨用；需要共用纯函数时下沉到 `@app/shared`。
5. **禁止站点特化规则表**：不引入按域名硬编码的选择器表（ADR-0014 备选方案 D 已否决）。
6. **首版不做**：划词小圆点、句级对照、仅译文模式、按站点自动翻译。

## 3. 首版范围

| 能力                                                   | 首版                                                 |
| ------------------------------------------------------ | ---------------------------------------------------- |
| 双语对照（`dual`）+ 段落级                             | 做                                                   |
| 同源 iframe                                            | 做（MV3 `all_frames`，每 frame 一份脚本）            |
| 跨源 iframe                                            | **不做**：不扫描、不提交分段，因此不占用单次触发额度 |
| Shadow DOM                                             | 做（遍历到 `shadowRoot` 即递归，样式注入该 root）    |
| 「撑开被截断祖先」                                     | **核心能力**，不是可选项                             |
| 站点特化规则表 / 句级对照 / 仅译文 / 小圆点 / 自动翻译 | 不做                                                 |
| 页面常驻 UI（悬浮球 / 工具栏）                         | **不做**：入口只用 popup + 快捷键                    |

## 4. 职责划分（编排全在扩展侧）

扩展负责：页面扫描与切块、1,500 字符聚合、并发 3、失败退避、视口懒加载、额度计数（20,000 字符 / 15 段 / 每次触发独立）、取消、历史记账、译文块插入与回滚。

主进程负责：提示词、占位符保护与还原、术语表注入、协议适配器、超时与重试一次、译文缓存读写。

**扩展不感知"发了几次请求给上游"**——它只知道每个 `translate.segment` 的 `fromCache`。

### 4.1 数值真源（不得在本包另立一套）

| 口径                     | 真源（`@app/shared/schemas/extension-bridge`） | 契约依据              |
| ------------------------ | ---------------------------------------------- | --------------------- |
| 单请求分段上限 1,500     | `EXTENSION_BRIDGE_MAX_SEGMENT_CHARS`           | B-13 §7.1             |
| 单次触发字符上限 20,000  | `EXTENSION_BRIDGE_PAGE_MAX_CHARS`              | B-04 §9.2             |
| 单次触发分段上限 15      | `EXTENSION_BRIDGE_PAGE_MAX_SEGMENTS`           | B-04 §9.2             |
| 扩展侧并发上限 3         | `EXTENSION_BRIDGE_MAX_CONCURRENT_SEGMENTS`     | B-13 §9 / B-04 §9.1   |
| `BRIDGE_BUSY` 退避 500ms | `EXTENSION_BRIDGE_BUSY_BACKOFF_MS`             | B-13 §9               |
| 估算 token               | `ceil(chars / 4)`（`src/shared/estimate.ts`）  | B-04 §9.1 / B-13 §7.6 |

`BRIDGE_BUSY` 的**重试次数**契约未规定，扩展侧定为上限 3 次，超出后按 `retryable` 失败回传、允许用户手动重试（不得无限重试）。

## 5. 与桌面端的契约要点

- 消息形状、封帧、错误码、版本协商一律以 B-13 为准；扩展内**不得**自建第二套错误分类（文案映射可以做，`code` 不可改）。
- **消息类型与 Zod schema 一律从 `@app/shared` 引**（`schemas/extension-bridge.ts`），本包不得另行声明一份消息形状；封帧实现见 `src/bridge/framing.ts`。
- 首次连接必须先 `bridge.hello`；`protocol` major 不一致就停用并提示，不做兼容猜测。
- **握手由扩展侧计时**（B-13 §8 边界澄清）：默认 10 秒（`BRIDGE_HANDSHAKE_TIMEOUT_MS`），超时按 `BRIDGE_APP_NOT_RUNNING` 给出引导文案并关闭连接；**单段翻译仍不得由扩展侧计时**。
- **连接断开等价于全部 abort**：service worker 被回收时请求不得继续在桌面端跑。
- 取消必须触发 `translate.abort`（桌面端用 `AbortController` 真中断），不得只清本地队列。
- **手动唤起与 `launching` 冷启动等待（[ADR-0018](../../docs/adr/0018-custom-protocol-and-deep-link-security.md)）**：`BridgeStatus` 新增独立 `'launching'` 态（与既有 8 态并列，不改 `B-13` 错误码体系）。仅在 popup 中面对 `app-not-running` / `host-not-registered` 时渲染「启动 Snapword」按钮；用户点击后先通知后台 `popup:launch-app` 进入幂等 `launching` 等待（30 秒总窗口 / 1.5 秒间隔探测，单次握手仍为 10 秒超时保护，期间屏蔽中间态失败报错），再在 popup 用户手势上下文中发起 `snapword://open`（不新增 manifest 权限、不留空白标签页）。连上后转为 `connected` 且**绝不自动下发** `sw:start`；超时后退出 `launching` 并展示失败引导允许重试。快捷键（如 `Alt+T`）遇到未运行/未注册时严禁自动弹协议，仅通过 `sw:notice` 引导用户点击扩展图标中的「启动 Snapword」或手动启动桌面端。

## 6. 目录规划（落地时生效）

```text
packages/extension/
├── src/
│   ├── background/       # service worker：连接管理、消息路由、会话与历史记账
│   │   ├── service-worker.ts          # 只做 chrome API 接线：连接、标签页、存储、消息
│   │   ├── translation-session.ts     # 按标签页的触发会话：额度计数 + 两步历史 + 取消收尾
│   │   ├── translation-coordinator.ts # 受控并发队列、BRIDGE_BUSY 退避、abort 顺序
│   │   └── first-run-notice.ts        # 一次性首次告知（chrome.storage.local）
│   ├── content/          # 页面运行：扫描/聚合/调度/插入/回滚/Observer
│   │   ├── content-script.ts     # 只做 chrome.runtime 消息接线与浏览器 API 适配
│   │   ├── page-translator.ts    # 纯 DOM 编排：扫描 → 聚合 → 懒加载调度 → 插入 → 填充 → 回滚
│   │   ├── request-segments.ts   # 相邻块聚合与译文按空行切回（纯函数）
│   │   ├── block-scanner.ts      # 零规则表正文候选块扫描（含 Shadow DOM 递归）
│   │   ├── clipped-ancestors.ts  # 截断祖先识别、可逆撑开与还原
│   │   ├── translation-style.ts  # 译文块样式，按 document / Shadow Root 分别注入
│   │   ├── composed-tree.ts      # 穿过 Shadow 边界的组合树遍历
│   │   ├── frame-origin.ts       # 同源 frame 判定（纯函数；跨源 frame 不扫描、不占额度）
│   │   ├── markers.ts            # 扩展写入页面的全部属性名单一真源
│   │   └── translatable-text.ts  # 与 DOM 无关的文本判据与分段切分
│   ├── bridge/           # B-13 客户端：封帧、握手、取消、历史记账、错误映射
│   ├── popup/            # popup 入口（状态展示 + 触发/停止/关闭还原）
│   ├── shared/           # 扩展内部消息契约、额度计数、估算（ceil(chars/4)）、纯函数
│   │   ├── extension-messages.ts # 扩展内部 chrome.runtime 消息形状
│   │   ├── trigger-quota.ts      # 单次触发额度计数（契约常量真源）
│   │   ├── history-record.ts     # 两步历史记录的累计与快照
│   │   └── estimate.ts           # ceil(chars / 4)
│   └── manifest.json     # 必须含 key 字段以固定扩展 ID
└── vite.config.ts
```

### 6.1 DOM 引擎约定

- **零规则表**：候选块只按通用语义标签（`p / li / h1–h6 / blockquote / figcaption / td / th / dd / dt / summary`）选取，噪声过滤只用通用判据（代码类祖先、脚本/样式、可编辑区、隐藏节点、纯数字、纯 URL、过短片段、整段都是代码、已有译文块）。
- **同源 iframe 不跨 frame 遍历**：`all_frames` 下每个 frame 各跑一份脚本，扫描器只走本 document 与 Shadow Root。
- **跨源 frame 保守跳过**：`content-script.ts` 用 try/catch 读 `window.top.location.origin` 与自身 origin 比对（纯判据在 `frame-origin.ts` 的 `isSameOriginFrame`），读不到即视为跨源；跨源 frame **不扫描、不提交分段**，因此**不占用单次触发额度**（20,000 字符 / 15 段只统计同源内容）。manifest 仍保留 `all_frames`（同源 frame 需要注入）。
- **Shadow DOM**：遍历遇到 `shadowRoot` 即递归（仅 open 模式可穿透）；译文样式注入块所属的那个 root，关闭时随之移除。
- **截断祖先撑开判据**：命中信号为行截断（`-webkit-line-clamp`）、限高（`max-height`）、溢出裁剪（`hidden` / `clip`）；排除可滚动（`auto` / `scroll` / `overlay`）、固定/粘性定位、元素子节点多于 1 个的 flex/grid 布局容器，以及 `body` / `html`。还原以撑开前的 `style` 属性原值为准（整体写回或移除）。
- **译文块位置**：默认作为原文的下一个兄弟节点；父元素是 `UL / OL / TABLE / TBODY / THEAD / TFOOT / TR / DL` 时改为追加为原文块的最后一个子节点，保证结构合法。
- **顺序不变量**：插入时就按段落原序建好各分段占位，流式结果乱序到达只填自己的占位。
- **单段失败与重试**：`retryable` 的失败在对应分段内显示文案并给出「重试」按钮（点击即用新 `requestId` 重发该段）；不可重试的失败只显示文案。

### 6.1.1 请求分段聚合与切分（对齐 B-04 §9.1）

- **切分顺序严格为 空行 → 句末标点 → 字符硬切**（B-04 §9.1 跨端硬口径）：因此 `translatable-text.ts` 的分段**不做空白归一**（归一会抹掉「空行」这一档），归一只保留在 `shouldTranslateText` 的噪声过滤里。#123 早期的「词边界优先」实现与契约冲突，已按契约对齐；如发现硬切在真实文本上造成不可接受的质量问题，**不得自行加档**，应先回写 `prompt-contract.md` §9.1。
- **相邻短段落聚合**：按文档顺序把拼接后仍在 `EXTENSION_BRIDGE_MAX_SEGMENT_CHARS` 内的相邻块合并为一个请求分段，块间以**空行**拼接；**不引入任何自造标记**（B-04 §9.1「不做 marker 批处理」）。
- **译文切回各块**：`translate.done.text` 按空行切回各块并逐块填入自己的占位；段数多于块数时多余部分并入最后一块，少于块数时剩余块留空并标为可重试失败（重试时**单独重发该块原文**，不带聚合）。
- **聚合请求不做流式预览**：多块请求要等 `done` 才能安全切分，缓冲到完成后再填充；单块请求仍逐增量流式填充。
- **记账口径**：一个聚合请求 = 1 个请求分段（额度分段数、估算 token、`fromCache` 均按请求分段计）。

### 6.1.2 视口懒加载、额度护栏与回滚

- **视口懒加载**：`IntersectionObserver`（`rootMargin: 200px 0px`）观察每个待调度分组的首块，进入视口及邻近区域才调度；未提供观察器时一次性调度全部分组。已排队的块按块幂等判重（重新扫描不重复入队），调度完成 / 回滚 / 关闭时 `unobserve` 解除观察，`stop` / `close` 另以 `disconnect` 兜底。
- **动态正文**：`MutationObserver` 防抖后重新扫描，翻译开启期间按需处理新增正文；停止/关闭后不再处理。回调逐条消费 `records`：target 落在扩展自有节点（译文块 / 提示 / 注入样式）内、或增删节点全是扩展自有节点的记录一律丢弃，扩展自己的写入不触发重扫（判据在 `markers.ts` 的 `hasPageOwnedMutation`）。
- **额度护栏**：计数在会话层（service worker），按**每次触发独立**计数；触顶即停止入队 → `translate.abort` 全部在途 → 清空未发队列 → 上报 `limit-reached` → 页内提示「已达单次上限，可再次触发继续翻译」。
- **停止 / 触顶回滚**：未成功填充的占位连同空的译文块一并移除并取消已译标记，使这些块在下次触发时仍可翻译；已填充的译文保留。
- **全路径取消**：用户停止、关闭还原、标签页卸载（主 frame `pagehide`）与标签页移除都走同一收尾：先 `translate.abort` 在途，再清未发队列，并按同一 `recordId` 上报 `aborted`。

## 6.2 扩展身份与构建

- **扩展 ID 单一真源**：`src/manifest.json` 的 `key` 必须等于 `@app/shared/constants/extension-bridge.ts` 的 `EXTENSION_BRIDGE_MANIFEST_PUBLIC_KEY`（由该公钥派生的 ID 即桌面端宿主清单 `allowed_origins` 绑定的 `EXTENSION_BRIDGE_EXTENSION_ID`）。`tests/unit/manifest-identity.test.ts` 会重算派生 ID 并比对，改公钥必须同步改宿主侧。
- **私钥不入库**：未打包扩展只需公钥即可固定 ID，私钥由维护者离线保管，仓库内不得出现任何私钥文件。
- **权限最小集**：`nativeMessaging`（B-13 传输）+ `storage`（一次性首次告知的状态持久化）；另有 `host_permissions: ["<all_urls>"]`——service worker 需读 `tab.url` / `tab.title` 供 B-13 §7.6 历史记账，且 content script 以 `matches: ["<all_urls>"]` + `all_frames` 注入页面。不得为页面常驻 UI 或埋点追加权限（`tests/unit/manifest-identity.test.ts` 锁定该权限集合）。
- **独立构建**：`pnpm -C packages/extension run build`（`vite build` + `@crxjs/vite-plugin`）产出 `dist/` 已解压扩展目录；`dist/` 已被 `.gitignore` 忽略，且 `build/electron-builder.ts` 只收录声明了 `files` 的子包，本包不进安装包。
- **content script 构建形态**：`contentScripts.standaloneFiles` 把 `src/content/content-script.ts` 构建为自包含 IIFE，不依赖 `web_accessible_resources` 与动态 import 加载器。

## 7. 验证

- `pnpm typecheck`（接入根 references 后）· `pnpm lint` · `pnpm test`。
- **局部 DOM 测试环境**：包内 DOM 单测用文件头 `// @vitest-environment jsdom` 单独切到 jsdom（依赖 `jsdom` 写在本包 `devDependencies`），**不修改根 Vitest 默认 `node` 环境**；根 `pnpm test` 仍会跑到这些用例。
- 扩展包独立构建：`pnpm -C packages/extension run build`。
- 手动验证（每次发布前）：加载 `packages/extension/dist` 已解压扩展 → 桌面端未启动时触发翻译应看到「请先启动 Snapword」类明确引导文案 → 启动后翻译一篇文章 → 触顶提示可再次触发 → 历史中出现一条合并记录 → 停止/关闭验证 DOM 完整还原。
- **每次发布前的完整人工走查见 [docs/manual-acceptance-checklist.md](./docs/manual-acceptance-checklist.md)**（真实 Chrome，含固定扩展 ID、`snapword://` 注册与冷/热唤起、popup 手动启动 30 秒重连与取消超时、握手不兼容、截断容器撑开/还原与桌面端历史只读展示核对）；**不引入**真实 Chrome 的 CI E2E。
- **不得**在 CI 中跑真实模型请求。

## 8. 待落地清单

- [x] `vite.config.ts`（`package.json` / `tsconfig.json` / `src/bridge/framing.ts` 与根 `tsconfig` references 已落地）
- [x] `manifest.json`（含 `key` 字段固定扩展 ID）与 popup / 快捷键入口
- [x] B-13 客户端与 Zod 校验（握手、版本与能力协商、按 `requestId` 分发、取消、错误文案映射）
- [x] 页面扫描、译文块插入与回滚、Shadow DOM 穿透与样式注入、截断祖先撑开与还原
- [x] 请求分段聚合（空行拼接 / 按空行切回）与契约顺序切分
- [x] 视口懒加载、动态正文监听、受控并发队列与 `BRIDGE_BUSY` 退避
- [x] 单次触发硬护栏、一次性首次告知、全路径真中断
- [x] 历史记账（`running → 终态` 两步 upsert；30 分钟窗口合并由主进程负责）
