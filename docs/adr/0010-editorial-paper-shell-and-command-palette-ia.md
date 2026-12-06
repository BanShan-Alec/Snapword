# ADR-0010：燕子编辑部纸感视觉体系、统一外壳侧栏与 `Ctrl+P` 命令面板 IA

- 状态：已接受
- 日期：2026-12-06
- 取代：[ADR-0009](0009-monochrome-editorial-and-three-tab-ia.md)（沿用其浅色单主题、浮卡 `440×320` 几何、500 条 SQLite 历史持久化与本期裁减清单；更新视觉色板、主窗口 IA、命令面板与设计令牌工程链路）
- 相关：`packages/renderer/docs/DESIGN.md`、`packages/renderer/docs/prototypes/Snapword-Prototype.html`、`packages/renderer/docs/prototypes/_archive/direction-approved.md`（已归档的中间态门记录）、`packages/renderer/docs/prototypes/polish-log.md`、`docs/specs/PRD.md`、`docs/specs/interaction-spec-v2.md`、`packages/renderer/src/styles/design-tokens.ts`、`packages/renderer/src/styles/antd-theme.ts`

## 背景

[ADR-0009](0009-monochrome-editorial-and-three-tab-ia.md) 确立了浅色单主题、3 Tab 与 500 条历史落库方向，但在高保真可交互原型（[Snapword-Prototype.html](../../packages/renderer/docs/prototypes/Snapword-Prototype.html)）的 5 轮视觉与交互打磨中，原方案暴露出四类结构性问题：

1. **视觉与色阶**：纯白 `#FFFFFF` + 浅染棕 `#F7F1EB` 在大面积选中行/卡片底上显脏；同时当前代码仍耦合第三方 `paseo-antd-themes` 双主题包，全仓没有机器可读的自有令牌真源。
2. **主窗口 IA 与历史回溯**：顶栏 3 Tab 压缩了顶部动作空间；独立「历史」改为右侧 `420px` 抽屉覆盖翻译结果区后，与 `Ctrl+K` 命令面板职责重叠（用户要在 `Ctrl+H` 与 `Ctrl+K` 之间做心智区分），且设置页出现双侧栏嵌套。
3. **翻译角色与卡片改词**：角色是开放集合（不止 3 个），浮卡顶栏平铺角色按钮会随角色增加爆栏；底栏同时存在「在主窗口展开」与顶栏按钮重复；「改词」一词未覆盖切角色重译的真实语义。
4. **品牌标识一致性**：主窗口顶栏原本使用精简微标，桌面大视口下辨识度弱于完整版飞燕圆标。

## 决策

以已定版的可交互原型 [Snapword-Prototype.html](../../packages/renderer/docs/prototypes/Snapword-Prototype.html) 与 2026-12-06 对齐拍板的辅助色/工程口径为实现依据，冻结以下六项架构与体验决策（ADR-0009 中「浅色单主题、浮卡 `440×320` 固定视口、500 条 SQLite 历史 FIFO 落库、本期裁减项入 Backlog」四项继续有效）：

1. **视觉体系升级为「燕子编辑部 · 纸感版 v3」（浅色单主题，纯色三层暖灰，无 SVG 噪点）**：
   - 表面三阶：`--stage-bg: #E7E5DF` / 外壳 `--shell-bg: #F7F7F4` / 画布 `--canvas-bg: #FCFCFA`（辅以 `--surface-subtle: #F3F2EE` 与 `--surface-hover: #EDECE7`）；
   - 品牌栗棕 `#7D553B`（hover `#66432D`）严格限用：仅用于唯一实心主按钮（翻译/确认）、语境义左刻线、划词圆点纯色态、Switch/Radio/进度条与激活态深棕字；**所有浅底派生色块（`accent-soft: #F3F2EE`、`accent-border: #E6E4DF`、`<mark>` `#ECEAE4`）全部中性化**；焦点环统一中性主墨 `#141413`；
   - 补齐并校准四套语义辅助色（Success / Amber / Danger / Info），原型中残留的旧冷绿/薄荷色值一律收口到暖灰系，详见 [DESIGN.md](../../packages/renderer/docs/DESIGN.md) §3。
2. **主窗口改为「统一外壳 + 可折叠语境侧栏 + 右侧内浮画布」**：
   - 无框 `46px` 顶栏与左侧边栏共享 `#F7F7F4` 暖灰外壳，右侧承载圆角 `12px` + `1px` 发丝描边的 `#FCFCFA` 内浮画布；
   - 顶栏左区固定**完整高精度 `logo.svg`** + `Snapword` + 版本号 + 侧栏折叠键，中区为全局检索触发条（`Ctrl+P`）+ 轻量 `+ 新建翻译 (Ctrl+N)`，右区为 Windows 原生窗控；
   - 左侧边栏默认 `244px`，可经 `Ctrl+B` 或折叠键收窄为 **`56px` 窄图标轨**；顶置 `翻译 / 生词本 / 设置` 3 主导航，下半区随当前视图语境切换（翻译显示最近速览、生词本显示标签/排序筛选、设置直接承载 7 项设置分组目录，消除双侧栏嵌套）；
   - 底栏 `32px` 嵌入外壳底边，展示核心快捷键提示与就绪指示点。
3. **历史检索与命令面板合二为一（VSCode 式 `Ctrl+P` 统一浮层）**：
   - 取消独立 `420px` 历史抽屉，彻底移除 `Ctrl+K` / `Ctrl+H`；全软件只保留一套居中 `600×540` 统一命令面板；
   - **`Ctrl+P`** 默认进入「翻译历史」作用域（含词/句/划词/手动筛选与 500 条统计），输入 `>`（或隐藏别名 `Ctrl+Shift+P`）切入「命令与设置」（含实时开关行内翻转且保持浮层打开、翻译角色默认切换、设置分组跳转），输入 `#` 切入「生词本」，`Tab` 循环切换作用域。
4. **翻译角色快捷入口与浮卡「重译」收口**：
   - 主窗口输入卡顶栏右侧新增工作台角色 chip（切换仅对下一次翻译生效，不改全局默认）；
   - 浮卡顶栏（`38px`）改为只读角色徽标 + 3 静默图标（Pin / 最大化展开到主窗口 / 关闭），移除底栏重复的「在主窗口展开」；
   - 浮卡底栏（`40px`）「改词」更名为**「重译」**，点击向上弹出单行重译气泡（原文输入 + 重译按钮同行 + 角色下拉菜单，支持开放角色集合）。
5. **字体、字阶与对比度分级**：
   - 随包内置 `Plus Jakarta Sans` + `JetBrains Mono`，中文回退系统 `"Microsoft YaHei UI" / "PingFang SC"`；字重开放 `400 / 500 / 600 / 700`；
   - Tailwind `@theme` 字号收敛为离散标准阶 `12 / 13 / 14 / 16 / 18 / 22 / 28 px`（守住 `≥ 12px` 底线与 `verify-prebuild` 无 `text-[Npx]` 门禁）；
   - 文字对比度实行分级基线：一/二级正文与语义胶囊文字均 ≥ 4.5:1（WCAG AA）；三级弱化墨 `--ink-muted: #8A857E`（3.41–3.56:1）严格限用于非核心元信息、图标与占位符（≥ 3:1）。
6. **移除 `paseo-antd-themes`，确立代码侧单一色板真源**：
   - 放弃第三方 `paseo-antd-themes` 双主题依赖，改由 `packages/renderer/src/styles/design-tokens.ts` 统一声明浅色单主题色板常量，驱动自建 antd v6 `ThemeConfig` → `--ant-*` → `--color-*` → Tailwind v4 `@theme inline` 单向链路；
   - 主窗口首帧 `BrowserWindow.backgroundColor` 对齐 `#F7F7F4`，浮卡与更新窗对齐 `#FCFCFA`。

## 后果

- **ADR-0009 正式归档为 superseded**：研发与 AI 代理不再以原 6 张草案画布、顶栏 3 Tab、`420px` 历史抽屉、`Ctrl+K/H` 或 `paseo-antd-themes` 为目标态。
- **下游规格待随开发同步**：`docs/specs/interaction-spec-v2.md`、`docs/specs/PRD.md`、`docs/progress-checklist.md` 中仍残留的旧 IA/快捷键表述（`Ctrl+K`、`Ctrl+H`、`420px` 历史抽屉、「改词」）需在对应实施 PR 中同步修订（`GLOSSARY.md` 词条与 `DESIGN.md` 已先行对齐）。
- **代码实现分阶段落地**：当前代码库仍处于旧 `paseo-antd-themes` 双主题态；令牌真源替换、移除 `paseo-antd-themes`、外壳与 `Ctrl+P` 命令面板重构按 C-05 拆分子任务逐步交付并以 `verify:prebuild` + 单测 + 截图回归验收。

## 备选方案

- **保留顶栏 3 Tab + 420px 历史抽屉**：改动面小，但设置页双侧栏、历史与命令面板快捷键割裂、`新建翻译` 无合适落点三个痛点无法根治。
- **继续保留 `paseo-antd-themes` 并局部覆写**：会受 `paseo` 内部 `algorithm` 剥离 seed token 的制约，且保留已转入 Backlog 的双主题包袱，导致代码内依然没有自包含的色板真源。
- **叠加 SVG 纸感噪点图层并随包内置完整 Noto Sans SC**：视觉略增纹理与中文字体一致性，但会增加数 MB 安装包体积、额外合成开销与跨环境截图回归抖动，收益不及成本。
