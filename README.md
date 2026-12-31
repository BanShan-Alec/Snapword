# Snapword

> 划词即译的 Windows 桌面工具。选中英文 → 点一下 → 译文出现在屏幕上，不切窗口、不打断阅读。

[![CI](https://github.com/BanShan-Alec/Snapword/actions/workflows/ci.yml/badge.svg)](https://github.com/BanShan-Alec/Snapword/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D24.0.0-339933?logo=node.js&logoColor=white)](https://nodejs.org)

**当前状态：P5 主链路完成，进入 P6 发布准备（进度以 [docs/progress-checklist.md](docs/progress-checklist.md) 为唯一真源）。**

产品与交互设计、4 份阻塞契约（架构 / 取词服务协议 / DB / 提示词）、UIA 技术验证（D-1 30/30，P95 16.2/24.2ms，Q-6 93.3%，同源 iframe 10/10）均已完成，主链路（取词 → 圆点 → 卡片 → 收藏）已闭环。P6 剩安装包 / 便携版构建、发布物料与评测集。

---

## 这是什么

阅读英文资料时，理解一个词或一句话的现行做法是：选中 → 复制 → 切到翻译网站 → 粘贴 → 读 → 切回原窗口 → 找回阅读位置。一次至少 6 个动作、2 次窗口切换，**打断了阅读的连续状态**。

Snapword 把划词链路压到 2 个动作：**选中 → 点圆点**；主窗口翻译页也可手动输入或粘贴文本。

| 能力       | 说明                                                                                                                 |
| ---------- | -------------------------------------------------------------------------------------------------------------------- |
| 划词取词   | 通过 Windows UI Automation 读取其他应用的选中文本，**不模拟按键、不碰剪贴板**                                        |
| 单词词典化 | 本地词典（`ecdict-core.db`）0ms 召回 + **该词在当前句子中的准确语境义**（取所在段落后本地切句）                      |
| 句子翻译   | 流式输出，分段处理长文，翻译前给出消耗预估                                                                           |
| 代码保护   | 自动识别代码、变量名、命令行、URL，避免被翻译成中文                                                                  |
| 术语表     | 自定义「保持不译 / 固定译法」，保证技术术语一致                                                                      |
| 生词本     | 一键收藏、搜索、标签筛选、排序与 5 秒软删除撤销                                                                      |
| 翻译历史   | 本地 SQLite 持久化（500 条 FIFO），经 `Ctrl+P` 统一历史与命令面板回溯                                                |
| 隐私       | 无服务器、无账号；默认无统计上报，生产构建可选 Sentry 崩溃上报（需显式配置 DSN）；选中内容只发往**你自己配置的**接口 |

## 当前进度

当前阶段、完成度与待办以 [docs/progress-checklist.md](docs/progress-checklist.md) 为唯一真源；本文件不维护状态副本。

## 仓库架构

```text
snapword/
├── packages/
│   ├── main/          # 主进程：Controller/Service + 取词 / DB / 窗口（Drizzle 迁移在 packages/main/drizzle）
│   ├── preload/       # 安全桥：apiBridge 封闭暴露面 + invokeTraced 链路追踪
│   ├── renderer/      # 渲染进程：React 19 + Feature 驱动 + 浅色纸感单主题 + LinguiJS
│   ├── shared/        # 跨进程契约层：IPC_CHANNELS / Result<T> / zod schemas
│   ├── capture-service/ # 取词服务 + 原生插件：Rust N-API 工作区（uia-probe / dot-window）+ TS 深模块
│   ├── pr-review/     # OCR 覆盖裁决、五态状态查询与安全合入护栏 CLI
│   └── tsconfig/      # base / node / react 编译配置继承包
├── .agents/           # AI 横切规则与 pr-review skill
├── .github/           # CI / CodeQL / OpenCodeReview / Release
├── biome.json / vitest.config.ts / commitlint.config.ts / changelog.config.ts  # 跨包编排配置（根级白名单见 CONTRIBUTING §三）
├── build/             # electron-builder + Sentry 构建配置
├── docs/              # PRD / 交互规格 / 功能规格 / 技术契约 / ADR / 研究
├── e2e/               # Playwright 桌面端 E2E（tests/ 用例 · helpers/ 夹具 · artifacts/ 生成物）
├── resources/         # 打包资源（应用图标等）
└── scripts/           # dev / build / verify:prebuild / verify:postbuild / i18n-check
```

各业务包的职责、README 与规则文件都在 `packages/<name>/` 下，AI 协作者从根 [AGENTS.md](AGENTS.md) 的任务路由进入。

## 快速开始

| 依赖    | 版本要求                         |
| :------ | :------------------------------- |
| Node.js | >= 24.0.0                        |
| pnpm    | ^12.0.0（仓库锁定 pnpm@12.15.0） |

```bash
pnpm install   # 安装工作区依赖（.npmrc 已内置 npmmirror 镜像加速）
pnpm dev       # 开发模式：Vite DevServer + Electron 双进程热重载
```

| 命令                     | 用途                                                         |
| :----------------------- | :----------------------------------------------------------- |
| `pnpm dev`               | 开发模式（Vite + Electron 热重载）                           |
| `pnpm preview`           | 生产预览（构建后以生产形态启动；`pnpm start` 为等价别名）    |
| `pnpm build:win`         | Windows 打包（NSIS 安装包 + portable）                       |
| `pnpm build:unpack`      | 仅生成未打包目录，用于验证产物                               |
| `pnpm test`              | Vitest 单元测试（`pnpm test:pr-review` 单独跑 pr-review 包） |
| `pnpm test:e2e`          | Playwright 桌面端 E2E                                        |
| `pnpm typecheck`         | TypeScript 全工作区类型检查                                  |
| `pnpm lint` / `lint:fix` | Biome 检查 / 自动修复                                        |
| `pnpm i18n:extract`      | 提取中文词条到 PO 字典（改文案后执行）                       |
| `pnpm i18n:check`        | 校验英译完整性（CI 门禁）                                    |
| `pnpm pr-review <cmd>`   | OCR 与合入护栏：`merge` / `review-status` / `verify-run`     |

完整命令清单见根 `package.json` 的 `scripts`。

## 文档

完整文档体系与分层规范见 [docs/README.md](docs/README.md)（含研发玩法与契约先行原则）：

| 分类         | 文档                                                                 | 内容                                                                                                                                                                                       |
| :----------- | :------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **规格**     | [docs/specs/](docs/specs/)                                           | PRD v3.2、交互规格 v2.3，以及翻译角色 / 两阶段查词 / 设置与备份 / 卡片固定视口四份功能规格                                                                                                 |
| **契约**     | [docs/contracts/](docs/contracts/)                                   | B-01 架构、B-02 取词服务协议、B-03 数据模型、B-04 提示词                                                                                                                                   |
| **术语**     | [GLOSSARY.md](GLOSSARY.md)                                           | 划词/取词、三窗口、语境、请求分段、翻译历史、固定视口等标准用词                                                                                                                            |
| **决策**     | [docs/adr/](docs/adr/)                                               | 10 条架构决策记录：占位符 PUA、temperature=0、Drizzle、Sentry、粘性事件重放、卡片固定视口、凭据存储、文档权威链、旧单主题 3 Tab IA（已被取代）、燕子编辑部纸感版 v3 与 `Ctrl+P` IA（现行） |
| **视觉**     | [packages/renderer/docs/DESIGN.md](packages/renderer/docs/DESIGN.md) | 燕子编辑部 · 纸感版 v3 浅色单主题令牌、字号/间距、对比度规则；定版交互原型见 [prototypes/](packages/renderer/docs/prototypes/)（唯一真源 `Snapword-Prototype.html`）                       |
| **调研**     | [docs/research/](docs/research/)                                     | UIA 取词验证、沉浸式翻译交互剖析、原型定稿到 Agent 交接（均为带日期的快照，非现行口径）                                                                                                    |
| **完整索引** | [docs/README.md](docs/README.md)                                     | 文档体系、分类代号（P/B/C/FR/IA/ADR）与研发阅读路线                                                                                                                                        |

## 关键设计决策

这些是设计阶段做过的取舍，都有明确理由，不是随手选的：

| 决策               | 选择                                                               | 理由                                                                                                 |
| ------------------ | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| 取词方式           | **纯 UIA**，取不到就不弹                                           | 不模拟按键（不会被杀软判为键盘记录器）、不读写剪贴板（无污染、无密码泄露风险）                       |
| 是否用模拟复制兜底 | **永久不做**                                                       | 致命问题有两个：无法拦截密码框会导致明文密码外发；终端里 Ctrl+C 是中断信号会杀掉用户正在运行的命令   |
| 取词失败怎么办     | `RangeFromPoint` 取鼠标下的词 → 主窗口翻译页手输                   | 两条都不碰剪贴板                                                                                     |
| 触发与呈现         | **圆点 → 翻译卡片 → 主窗口**三层                                   | 圆点只做入口，卡片只做这一次翻译，主窗口负责历史/生词本/设置；入口不夺焦                             |
| 译文呈现           | 贴选区的翻译卡片，**出现时不夺取键盘焦点**                         | 卡片在视线附近，可拖拽、防误关；管理动作移到主窗口                                                   |
| 卡片尺寸           | 固定 440×320 DIP（仅屏幕可用空间不足时夹限），仅拖动位置，不可缩放 | 自适应会跳动干扰阅读；固定视口保证流式输出与拖拽时窗口不动                                           |
| 翻译引擎           | 仅 OpenAI 兼容接口，用户自填 Key                                   | 无服务器成本；开源项目不该替用户承担接口费用与合规责任                                               |
| 单词结果           | 本地 `ecdict-core.db` 0ms 召回 + LLM 结合所在句语境决策            | 既秒出基础义项又准确回答"这词在这句话里什么意思"，并可离线兜底                                       |
| 生词本             | 只记主动收藏，不做复习                                             | 翻译工具不该长成背单词软件                                                                           |
| 历史记录           | 本地 SQLite 持久化（500 条 FIFO，不进备份）                        | 跨会话回查最近翻译，同时控制备份包体与同步复杂度                                                     |
| 数据层             | SQLite + **Drizzle ORM** + Node 内置 `node:sqlite`                 | schema-as-code 单一事实源、迁移可 review、少一个原生依赖；Electron 42/45 已实测；rc.5 迁移缺陷有规避 |
| 删除与同步         | 软删除 + 墓碑，5 秒撤销；同步用每设备快照 + 按记录 LWW（v1.1）     | 撤销真实可恢复；不把 DB 文件放进云盘；无服务器、无账号                                               |
| 协议               | MIT                                                                | 传播最广、企业可用、条款最短                                                                         |

## 已知限制

| 限制                                    | 说明                                                                                 |
| --------------------------------------- | ------------------------------------------------------------------------------------ |
| 仅 Windows                              | macOS 的取词实现完全不同，暂不支持                                                   |
| 仅 Chrome / Edge **138+**               | 依赖 Chromium 138 起默认启用的原生 UIA provider；旧版与企业策略回退不做              |
| 全屏应用卡片置顶暂不支持                | 圆点不显示；热键仍可用，但卡片不保证可见；失败时托盘提示并打开主窗口（Q-2 不再验证） |
| 多显示器第二屏暂不支持                  | 仅保证主显示器；第二屏不承诺取词/卡片位置                                            |
| 跨域 iframe 暂不支持                    | 仅同源 iframe 已验证                                                                 |
| 管理员权限窗口暂不支持                  | UIA 跨完整性级别访问未验证                                                           |
| 仅英文 → 简体中文                       | 其他语种不支持                                                                       |
| 不支持 canvas 渲染的页面                | 在线文档、部分在线表格的文本无法通过 UIA 读取，这是硬限制                            |
| 不支持 IDE / 终端 / Office / PDF 阅读器 | 不承诺可用，也不作为缺陷处理                                                         |
| 无代码签名                              | 首次安装会有 SmartScreen 提示，属正常现象                                            |

## 数据与隐私

| 文件/数据                         | 位置                                | 说明                                                                                               |
| --------------------------------- | ----------------------------------- | -------------------------------------------------------------------------------------------------- |
| 生词本 / 术语表 / 翻译历史 / 设置 | `%APPDATA%\Snapword\vocab.db`       | 明文 SQLite；生词/术语/角色含软删除墓碑；`translation_history` 仅本机 500 条 FIFO（不进备份/同步） |
| 设备本地配置                      | `%APPDATA%\Snapword\config.json`    | 非机密项：热键、圆点外观、Base URL、窗口关闭偏好等                                                 |
| API Key / 设备机密                | `%APPDATA%\Snapword\secrets.json`   | `safeStorage`（DPAPI）密文；明文与密文均不回传渲染进程                                             |
| 备份                              | `%APPDATA%\Snapword\vocab.db.bak-*` | 迁移前 / 清空全部数据前自动生成；保留最近 3 份                                                     |
| 日志                              | `%APPDATA%\Snapword\logs\`          | 脱敏，保留 7 天                                                                                    |
| 云盘同步（v1.1）                  | 用户选择的云盘文件夹                | 每设备一份快照 JSON；明文；**不**把 `vocab.db` 放进云盘                                            |

数据库不存完整原文段落、API Key、Base URL 或日志正文；导出与同步文件同样不包含这些内容。同步默认不同步语境片段，可在设置中开启。

## 贡献

欢迎 PR。动手前请读 [CONTRIBUTING.md](CONTRIBUTING.md)；提交信息遵循 Conventional Commits，且 subject 必须包含简体中文（commitlint + husky 自动校验）。使用 AI 协作者请先读 [AGENTS.md](AGENTS.md)。文档与代码不一致时以代码为准，并欢迎提 PR 修正。

## License

[MIT](LICENSE)
