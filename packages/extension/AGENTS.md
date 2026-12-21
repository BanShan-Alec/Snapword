# @app/extension — 浏览器扩展（网页翻译）

> 状态：**最小工作区骨架已落地**（`package.json` 无 `build` 脚本、`tsconfig.json`、`src/bridge/framing.ts` 与根 `tsconfig.json` references 已就位；`vite.config.ts`、`manifest.json` 及运行时模块待 Spec B 实现 PR 补齐）。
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

| 能力                                                   | 首版                                              |
| ------------------------------------------------------ | ------------------------------------------------- |
| 双语对照（`dual`）+ 段落级                             | 做                                                |
| 同源 iframe                                            | 做（MV3 `all_frames`，每 frame 一份脚本）         |
| Shadow DOM                                             | 做（遍历到 `shadowRoot` 即递归，样式注入该 root） |
| 「撑开被截断祖先」                                     | **核心能力**，不是可选项                          |
| 站点特化规则表 / 句级对照 / 仅译文 / 小圆点 / 自动翻译 | 不做                                              |
| 页面常驻 UI（悬浮球 / 工具栏）                         | **不做**：入口只用 popup + 快捷键                 |

## 4. 职责划分（编排全在扩展侧）

扩展负责：页面扫描与切块、1,500 字符聚合、并发 3、失败退避、视口懒加载、额度计数（20,000 字符 / 15 段 / 每次触发独立）、取消、历史记账、译文块插入与回滚。

主进程负责：提示词、占位符保护与还原、术语表注入、协议适配器、超时与重试一次、译文缓存读写。

**扩展不感知"发了几次请求给上游"**——它只知道每个 `translate.segment` 的 `fromCache`。

## 5. 与桌面端的契约要点

- 消息形状、封帧、错误码、版本协商一律以 B-13 为准；扩展内**不得**自建第二套错误分类（文案映射可以做，`code` 不可改）。
- **消息类型与 Zod schema 一律从 `@app/shared` 引**（`schemas/extension-bridge.ts`），本包不得另行声明一份消息形状；封帧实现见 `src/bridge/framing.ts`。
- 首次连接必须先 `bridge.hello`；`protocol` major 不一致就停用并提示，不做兼容猜测。
- **连接断开等价于全部 abort**：service worker 被回收时请求不得继续在桌面端跑。
- 取消必须触发 `translate.abort`（桌面端用 `AbortController` 真中断），不得只清本地队列。

## 6. 目录规划（落地时生效）

```text
packages/extension/
├── src/
│   ├── background/       # service worker：连接管理、消息路由、历史记账
│   ├── content/          # 页面运行：扫描/切块/插入/回滚/Observer
│   ├── bridge/           # B-13 客户端：封帧、握手、取消、错误映射
│   ├── shared/           # 额度计数、估算（ceil(chars/4)）、纯函数
│   └── manifest.json     # 必须含 key 字段以固定扩展 ID
└── vite.config.ts
```

## 7. 验证

- `pnpm typecheck`（接入根 references 后）· `pnpm lint` · `pnpm test`。
- 手动验证：加载已解压扩展 → 桌面端未启动时给明确文案 → 启动后翻译一篇文章 → 触顶提示可再次触发 → 历史中出现一条合并记录。
- **每次发布前的完整人工走查见 [docs/manual-acceptance-checklist.md](./docs/manual-acceptance-checklist.md)**（真实 Chrome，含固定扩展 ID、握手不兼容、截断容器撑开/还原与桌面端历史只读展示核对）；**不引入**真实 Chrome 的 CI E2E。
- **不得**在 CI 中跑真实模型请求。

## 8. 待落地清单

- [ ] `vite.config.ts`（`package.json` / `tsconfig.json` / `src/bridge/framing.ts` 与根 `tsconfig` references 已落地）
- [ ] `manifest.json`（含 `key` 字段固定扩展 ID）与 popup / 快捷键入口
- [ ] B-13 客户端与 Zod 校验
- [ ] 页面扫描、译文块插入、懒加载、额度护栏
- [ ] 历史记账（含 30 分钟窗口合并与 `running → 终态` 的 upsert）
