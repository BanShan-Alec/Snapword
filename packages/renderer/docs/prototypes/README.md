# Snapword 定版原型（已定稿）

> **状态：已定版（2026-12-05 定版，2026-12-06 完成辅助色清洗与工程口径对齐），作为实现依据。** 本目录取代原 6 张草案画布（`01`–`06`），定版产物为单一可交互原型 `Snapword-Prototype.html`。视觉体系与 IA 决策由 [ADR-0010](../../../../docs/adr/0010-editorial-paper-shell-and-command-palette-ia.md)（取代 [ADR-0009](../../../../docs/adr/0009-monochrome-editorial-and-three-tab-ia.md)）定稿，配色定版为「燕子编辑部 · 纸感版 v3」（见 `polish-log.md` Round 5，完整色板与辅助色口径见 [DESIGN.md](../DESIGN.md) §3）。

## 怎么看

浏览器直接打开 `Snapword-Prototype.html`（单文件、无构建、无依赖安装；logo 已内嵌）。推荐 1440×900 视口、100% 缩放。

主要交互（真实手感）：

- 输入词/句回车翻译；浮卡内星标、重译（角色下拉）、生词本跳转
- `Ctrl+P` 统一命令面板：默认搜翻译历史，`>` / `Ctrl+Shift+P` 切命令与设置，`#` 搜生词本
- `Ctrl+N` 新建翻译；侧栏切换工作台 / 生词本 / 设置 / 词典

## 文件

| 文件                      | 内容                                           |
| :------------------------ | :--------------------------------------------- |
| `Snapword-Prototype.html` | 定版高保真原型（唯一实现依据）                 |
| `assets/`                 | logo 等品牌资产                                |
| `brand-spec.md`           | 品牌资产协议产物（logo 核验记录）              |
| `design-spec.md`          | 视觉规格（色板 / 字阶 / 组件映射）             |
| `direction-approved.md`   | 三方向门记录（用户选定原话）                   |
| `directions.md`           | 六张方向卡                                     |
| `polish-log.md`           | 打磨环全记录（Round 1–5，含配色定稿决策链）    |
| `scripts/`                | Node Playwright 回归脚本（本地保留，不入 git） |
| `_archive/`               | 探索过程文件（本地保留，不入 git）             |

## 约束（沿用原草案约定）

- 原型只做视觉与布局基准，**不是运行时代码**，不参与构建、packaging 与 typecheck。
- 交互行为与文案以 `docs/specs/interaction-spec-v2.md` 为准；原型内硬编码的示例文案不入 `messages.po`。
- 令牌落地以 `packages/renderer` 代码为单一真源（ADR-0008 §3）；本原型色板是设计侧输入。
