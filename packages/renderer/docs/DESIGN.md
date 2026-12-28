# DESIGN.md — renderer 视觉与交互体验规范（燕子编辑部 · 纸感版 v3）

> **文档状态**：已定稿（2026-12-06 · 对齐 `Snapword-Prototype.html` 定版原型与 [ADR-0010](../../../docs/adr/0010-editorial-paper-shell-and-command-palette-ia.md)）
> **范围**：AI 与工程师在 `@app/renderer` 编写样式、封装组件与实现界面的执行层单一事实源。

## 0. 基线与品牌基因

- **美学定位**：**燕子编辑部 · 纸感版 v3（Editorial Paper Shell）**——通过纯色四层纸面阶差（舞台 `#E7E5DF` / 统一外壳 `#F7F7F4` / 内浮画布 `#FCFCFA` / 内容纸面 `#FFFFFF`）+ `1px` 发丝线分隔建立安静的阅读辞书质感；**不叠加 SVG 噪点图层**，摒弃厚重 Bento 卡片堆叠与后台仪表盘风格。
- **主题策略（浅色单主题）**：**本期仅提供浅色唯一模式**（暗色模式与任何主题切换入口均已转入 `docs/specs/PRD.md` §2.5 Backlog）。品牌强调色为单一栗棕 `#7D553B`，且**严格限用**，所有大面积浅底与高亮色块一律中性化。
- **固定品牌资产（Swallow 燕子徽标）**：
  - **完整版飞燕圆标**（`src/assets/logo.svg`、`build/resources/icon.png`）：用于主窗口 `46px` 顶栏品牌区（`26×26`）、软件更新与关于窗口头部（`64×64`）；
  - **精简版飞燕微标**（`src/assets/logo-compact.svg`）：用于 `20×20` 划词悬浮圆点（开启「圆点内显示 Logo」时）与设置页圆点实时预览；
  - 严禁拉伸、重画、以 CSS 图形或 Emoji 替代。
- **组件底座与单一令牌链路**：antd v6 + Tailwind v4；**已移除 `paseo-antd-themes` 第三方双主题包**，由 `src/styles/design-tokens.ts` 作为全仓唯一色板真源，驱动自建浅色单主题 `src/styles/antd-theme.ts` → `--ant-*` → `--color-*` → Tailwind `@theme inline`（根级 Impeccable 索引同步于 `packages/renderer/DESIGN.md` 与 `packages/renderer/.impeccable/design.json`）。

---

## 1. 五条工程纪律

1. **禁硬编码与单一色板真源**：tsx 与样式中颜色一律走 `var(--color-*)` / Tailwind 语义类；全仓仅允许 `packages/renderer/src/styles/design-tokens.ts`（`verify-prebuild.ts` 白名单）直接书写 hex 色值；字号严禁任意值 `text-[Npx]`；间距走 `4px` 阶。
2. **层级秩序**：`index.css` 首行 `@layer theme, base, antd, components, utilities`，`AppProviders` 用 `<StyleProvider layer>` 收敛 antd 样式。覆盖只看层：utilities 压 antd，自有组件类进 `components`，**不写层外裸样式**。唯一豁免：`tokens.css` 的 `:root` 平台原语令牌（`color-scheme` / 窗口首帧底色 / 滚动条 / 语法高亮）。
3. **品牌色唯一单向链路**：`design-tokens.ts`（唯一 hex 真源）→ `antd-theme.ts`（自建浅色 `ThemeConfig`，注入 `cssVar: { key: 'css-var-app' }`，`.css-var-app` 必须挂在 `<html>`）→ `index.css` 的 `:root` 将 `--ant-*` 映射为语义变量 `--color-*` → `@theme inline` 暴露为 Tailwind 语义类。业务组件严禁直接引用 `--ant-*`。
4. **antd 样式只经 `antd-theme.ts` / `ConfigProvider`**：不在业务组件里写 `:global` 或零散覆写 `.ant-*` 内部类；需要固定形态时封装语义组件（见 §7 recipes）。
5. **窗口首帧背景一致性**：`BrowserWindow.backgroundColor` 与对应窗口的 React 根容器不透明满幅底色严格一致，防止启动白闪——**主窗口外壳对齐 `#F7F7F4`**（`--color-bg-shell`），**划词浮卡与软件更新/关于窗对齐 `#FCFCFA`**（`--color-bg-canvas`）；renderer 的 `html, body` 恒透明叠于其上。

---

## 2. 十二个设计系统

| 系统                 | 取值                                                                                                                                                                                                                                 | 规则                                                                                                                                             |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| **font-size**        | `12 / 13 / 14 / 16 / 18 / 22 / 28 px`（`@theme` 语义字阶：`text-xs` / `text-13` / `text-sm` / `text-base` / `text-lg` / `text-xl` / `text-2xl`）                                                                                     | 严禁 `text-[Npx]` 与 `< 12px`；原型中的 `12.5px` 按场景收敛为 `12px`（次要元信息）或 `13px`（正文按钮/标签），`13.5px` → `14px`，`27px` → `28px` |
| **font-weight**      | `400 / 500 / 600 / 700`                                                                                                                                                                                                              | 正文 `400–500`，强调与控件标签 `600`，`700` **仅限大词头、关于窗标题与「本句含义」标签**；严禁 `< 400` 细体                                      |
| **line-height**      | 大词头 `1.2` · 控件与短列表 `1.45–1.5` · 长文译文与释义 `1.7–1.85`                                                                                                                                                                   | 随字号增大而收紧、随行宽加宽而放舒；不全局一刀切                                                                                                 |
| **color**            | 三层暖灰表面 + 三档暖墨 + 限用栗棕 + 中性化派生面 + 四套语义辅助色（§3）                                                                                                                                                             | 严禁混入冷灰/旧薄荷绿；严禁单靠颜色传递状态                                                                                                      |
| **margin / padding** | `4 / 8 / 12 / 16 / 20 / 24 / 32 px`                                                                                                                                                                                                  | **组外间距 > 组内间距**（组内 `4–8px`，组间 `16–24px`）；主窗口内浮画布右/底对外壳保持 `8px` 呼吸边距                                            |
| **width**            | 主窗口默认 `1280×800`（原型基准 `1240×760`，最小 `960×640`）；侧栏 `244px` ↔ `56px`；生词列表 `300px`；命令面板 `600×540`；通用弹窗 `440px`；浮卡 `440×320`；更新窗 `700×460`                                                        | 译文与释义行宽受控不拉超宽通栏；浮卡几何数值唯一真源为 `packages/shared/src/constants/window-geometry.ts`（ADR-0008 §3）                         |
| **height**           | 主窗口顶栏 `46px` · 底栏 `32px`；浮卡顶栏 `38px` · 底栏 `40px`；更新窗顶栏 `42px`；常规控件 `32`（SM）/ `36–40`（MD）                                                                                                                | 同排控件统一 `size` 档位；行内等高由 flex 承担；紧凑操作胶囊 `28px`                                                                              |
| **box-shadow**       | 全暖黑基准 `rgba(20,20,19,*)`：内浮画布 `0 2px 10px 0.045` · 浮卡 `0 14px 36px 0.14, 0 2px 8px 0.07` · 气泡 `0 10px 28px 0.15, 0 2px 6px 0.06` · 窗口/命令面板 `0 22px 60px 0.13, 0 4px 16px 0.06`                                   | 静态内容块零投影；**禁止冷绿/青黑阴影**                                                                                                          |
| **border-radius**    | 语义阶梯（只用令牌类，禁写裸值）：`rounded-chip` `5px` / `rounded-control` `6px` / `rounded-button` `8px` / `rounded-row` `9px` / `rounded-card` `10px` / `rounded-panel` `12px` / `rounded-window` `14px` / `rounded-pill` `9999px` | 性格温润克制，层级越外圆角越大，内嵌元素遵循同心圆角收窄（外 `panel` → 内 `card` → 行内 `chip`）；禁止同一块区域混用两个不相邻档位               |
| **border-width**     | `1px`（常规发丝线与强描边）/ `2px`（浮卡语境块左刻线、键盘焦点环）/ `3px`（主窗口语境义左刻线）                                                                                                                                      | 禁止「厚描边 + 重阴影 + 异色底」三重叠加                                                                                                         |
| **opacity / mask**   | 模态遮罩 `rgba(20,20,19,0.36)` + `backdrop-filter: blur(4px)`；弱分隔线 `rgba(20,20,19,0.09)`；强边框 `rgba(20,20,19,0.15)`                                                                                                          | 不用透明通道造灰字，三档墨色直出实色 hex                                                                                                         |
| **z-index**          | `20`（侧栏与图标轨 Tooltip）/ `30`（sticky 表头、更新窗更多菜单、重译气泡）/ `40`（软删除撤销条）/ `120`（命令面板与模态弹窗）/ `200`（全局 Toast）                                                                                  | 新增层级须先登记，严禁 `9999`                                                                                                                    |

### 排版与中英混排纪律

- **双字体体系（彻底禁用衬线体，兼顾桌面包体积与英文排版质感）**：
  - **主字体（Sans，全站 95% 内容）**：`"Plus Jakarta Sans", "Microsoft YaHei UI", "PingFang SC", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`——**`Plus Jakarta Sans` 随包本地内置 `.woff2`**，中文直接回退系统 `"Microsoft YaHei UI"` / `"PingFang SC"`（不打包数 MB 全量 Noto Sans SC）；
  - **功能等宽字体（Mono，仅限 4 类元素）**：`"JetBrains Mono", ui-monospace, SFMono-Regular, Consolas, monospace`——**`JetBrains Mono` 随包本地内置 `.woff2`**，仅用于 **行内代码保护胶囊（`.code-token`）、快捷键帽（`.kbd`）、版本号、耗时与数字统计（配合 `tabular-nums`）**。
- **混排对齐与截断**：
  1. 同行混排不同字号（词头 + 词性、标题 + 版本徽标）必须**基线对齐（`items-baseline`）**，禁用 `items-center`；
  2. 全大写英文标签搭配 `tracking-wider`；
  3. 超过 2–3 行的正文一律左对齐，`line-break: strict`；
  4. 单行省略一律使用 `EllipsisText`，**仅在实际溢出时**弹出 Tooltip；长代码 token 加 `break-words` / `break-all`。

---

### 圆角与等高契约（一律走令牌，禁裸值）

**圆角四层同心阶梯**（外层必须大于等于内层；内嵌元素按「外圆角 − 内边距」收窄）：

| 令牌类            | 值       | 适用                                    |
| :---------------- | :------- | :-------------------------------------- |
| `rounded-window`  | `14px`   | 独立窗口、命令面板、模态弹窗            |
| `rounded-panel`   | `12px`   | 内浮画布、浮卡语境框、设置分组容器      |
| `rounded-card`    | `10px`   | 纸面卡（`PaperCard`）、可选项卡、凹槽盒 |
| `rounded-row`     | `9px`    | 列表行的可点击圆角底（hover / 选中）    |
| `rounded-button`  | `8px`    | 常规按钮、输入框、下拉选择              |
| `rounded-control` | `6px`    | antd 小尺寸控件、行内芯片容器           |
| `rounded-chip`    | `5px`    | `.kbd`、`.code-token`                   |
| `rounded-pill`    | `9999px` | 状态胶囊、徽标、圆点、Toast             |

**同排等高契约**：

1. 同一行内的输入框 / 下拉 / 按钮 / 胶囊统一使用同一 `size` 档位（`28` 紧凑 / `32` 默认 / `36–40` 加宽），**禁止靠上下 `padding` 各自凑高度**；
2. 行内等高由 flex `items-center` 承担，行本身不固定 `height`，避免长文案被裁切；
3. 纯文字状态胶囊（`StatusTag`）用 `leading-none` + 微内边距，不参与主动控件等高对齐（它是附属信息，不是点击目标）；
4. 图标尺寸与相邻文字基线同源：行内图标 `size-3.5`–`size-4`，卡片标题图标槽 `size-5`，全部用 `lucide-react` 并统一 `strokeWidth`，禁止用字符/Emoji 代替图标。

---

## 3. 色彩与对比度规范（燕子编辑部 · 纸感版 v3）

### 3.1 暖灰表面与中性边框阶（禁止混用冷灰/冷绿）

| 语义角色                  | Hex / RGBA               | CSS Token（`--color-*`） | 用途                                                                                                                 |
| ------------------------- | ------------------------ | ------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| 舞台参考底（仅演示/外层） | `#E7E5DF`                | `--color-bg-stage`       | 原型舞台底 / 极少数高对比凹坑参照                                                                                    |
| 统一外壳底                | `#F7F7F4`                | `--color-bg-shell`       | 主窗口 `46px` 顶栏、左侧边栏、底部 `32px` 提示条、浮卡/更新顶栏；主窗口首帧底色                                      |
| 主画布 / 内浮纸面         | `#FCFCFA`                | `--color-bg-canvas`      | 主窗口右侧内浮画布、生词本详情、设置内容区、浮卡正文、命令面板、弹窗；浮卡/更新窗首帧底色                            |
| 内容纸面（最内层）        | `#FFFFFF`                | `--color-bg-paper`       | 内容块卡面（`PaperCard`）、可选项卡、弹层纸面；内浮画布内最亮一层，**只能靠 `1px` 发丝线分级**，不得再叠投影或异色底 |
| 次级凹槽 / 选中中性底     | `#F3F2EE`                | `--color-bg-sunken`      | 导航激活底、语境框底、代码保护胶囊底、浮卡底栏、日志框、搜索框凹槽                                                   |
| 悬停次级底                | `#EDECE7`                | `--color-bg-hover`       | 列表行/次级按钮悬停态、激活项 hover                                                                                  |
| 高亮标记底（`<mark>`）    | `#ECEAE4`                | `--color-bg-mark`        | 原句命中词高亮底（配 `#232221` 主墨字，中性化不泛黄/不泛绿）                                                         |
| Switch 关态轨道           | `#D6D3CD`                | `--color-control-track`  | 未开启的开关轨道背景                                                                                                 |
| 弱分隔发丝线              | `rgba(20, 20, 19, 0.09)` | `--color-split`          | `1px` 内浮画布边、分栏分隔线、列表行分隔                                                                             |
| 常规描边 / 强边框         | `rgba(20, 20, 19, 0.15)` | `--color-border`         | 输入框、次级按钮、键帽、命令面板与弹窗外框                                                                           |
| 中性强调边框              | `#E6E4DF`                | `--color-border-accent`  | 语境框、代码胶囊、激活标签胶囊边框（中性暖灰，非棕）                                                                 |

### 3.2 文字三档（分级对比度约束）

| 档位         | Hex       | Tailwind 类                 | 实测对比度（`#FCFCFA` / `#F7F7F4`） | 严格适用场景                                                                                         |
| ------------ | --------- | --------------------------- | ----------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 一级主墨色   | `#232221` | `text-foreground`           | `15.46:1` / `14.80:1`               | 词头、译文、激活标题、核心表单项（2026-12-10 由 `#141413` 降一档，解决「墨色过黑过硬」；字重不变）   |
| 二级辅助墨色 | `#57534E` | `text-foreground-secondary` | `7.43:1` / `7.11:1`                 | 释义说明、导航未激活态、表单标签、次级按钮文字、默认图标色                                           |
| 三级弱化墨色 | `#8A857E` | `text-foreground-muted`     | `3.56:1` / `3.41:1`（≥ 3:1）        | **仅限非核心元信息**（时间戳、字数、分组标题、占位符、弱图标）；**严禁用于正文、释义与核心可读标签** |
| 四级深字     | `#2A2927` | `text-foreground-strong`    | `14:1`（估）                        | **仅用于极少量标题强调**；不得铺到正文或二级信息，常规正文一律用一级主墨                             |
| 五级最小字   | `#6F6A63` | `text-foreground-faint`     | `6:1`（估）                         | **仅限原型/演示区内的模拟代码字法**；应用 UI 一律回到三级弱化墨，不新增治理外档位                    |

### 3.3 品牌栗棕强调色与「中性化派生」铁律

| 阶位             | Hex       | 对比度说明                                         | 严格限用范围                                                                                                             |
| ---------------- | --------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| 品牌主色         | `#7D553B` | 配纯白 `#FFFFFF` `6.49:1`；白纸 `#FCFCFA` `6.32:1` | **仅限 5 处**：唯一实心主按钮（翻译/确认）、语境义左刻线（`3px`/`2px`）、纯色划词圆点、Switch/Radio/进度条、激活徽标     |
| 品牌悬停/深字    | `#66432D` | 配 `#F3F2EE` 中性浅底 `7.79:1`                     | 主按钮 hover、导航激活文字、语境标签、关于页文字链接、命令面板激活图标字                                                 |
| 浅底派生（中性） | `#F3F2EE` | 配 `#66432D` `7.79:1`；配 `#7D553B` `5.80:1`       | **严禁使用浅棕底**（如旧 `#F7F1EB`）；导航选中、语境盒、选中芯片全部使用中性暖灰 `#F3F2EE`                               |
| 焦点环           | `#57534E` | `7.43:1`                                           | 键盘 `focus-visible` 轮廓 `2px solid #57534E`（offset `2px`）——**独立取值、不再复用一级主墨**；纸面卡聚焦改软环（见 §7） |

### 3.4 四套语义辅助色与平台特例色

| 语义角色                | 主色 / 图标 | 文字色（正文/标签）         | 浅底 (`-soft`) | 浅边 (`-border`) | 文字对比度（浅底 / 画布） | 用途                                                                                       |
| ----------------------- | ----------- | --------------------------- | -------------- | ---------------- | ------------------------- | ------------------------------------------------------------------------------------------ |
| **Success（成功）**     | `#3E9B63`   | `#236B42`                   | `#ECF5EF`      | `#C8E1D1`        | `5.80:1` / `6.28:1`       | 底栏就绪圆点（`#3E9B63`）、模型连通测试通过、更新已是最新                                  |
| **Amber（收藏/警示）**  | `#C08A1E`   | `#855E12`                   | `#FAF1DC`      | `#E7D9AC`        | `5.18:1` / `5.67:1`       | 收藏星标图标（`#C08A1E`）、`已收藏` 按钮、提醒/分析提示胶囊（文字 `#855E12` 稳过 WCAG AA） |
| **Danger（错误/破坏）** | `#AB2B3F`   | `#AB2B3F`（正文 `#6B2A28`） | `#F5E6E3`      | `#E5C6C2`        | `5.50:1` / `8.71:1`       | 错误面板、删除/清空二次确认主动作、hover `#8F2436`；浅底 hover `#EFDAD7`                   |
| **Info（信息）**        | `#7D553B`   | `#66432D`                   | `#F3F2EE`      | `#E6E4DF`        | `7.79:1` / `6.32:1`       | antd `colorInfo` 与常规信息态，**严禁回退 antd 默认蓝 `#1677ff`**                          |

**平台与微组件特例色（与定版原型 `Snapword-Prototype.html` 100% 同步）**：

- **划词来源微徽标**（历史列表区分「划词」vs「单词」）：采用低饱和石板灰蓝 `#EDF1F2` 底 + `#3B5560` 字（对比度 `6.96:1`），或直接中性化为 `--color-bg-sunken` + `--color-text-secondary`；
- **Win11 顶栏关闭按钮 hover**：保留系统习惯红 `#D9453F` + `#FFFFFF` 字，与业务 `--color-danger`（`#AB2B3F`）区分；
- **5 秒软删除撤销条**：独立深底 `#141413`（**不随一级主墨降档而变浅**）+ 纯白正字 `#FFFFFF` + 倒计时暖米 `#DDD5CA` + 撤销按钮 `rgba(125,85,59,0.22)` 暖棕浅底；
- **划词悬浮圆点三态**：标准暖米圆底 `#F3E0BE` + `rgba(125,85,59,0.28)` 描边；反色态**暖炭黑 `#1F1E1C`** + `rgba(255,255,255,0.35)` 描边（设置页深底预览块 `#181715`）；纯色态 `#7D553B` + 白色描边。

### 3.5 令牌落地单向链路（antd v6 映射规范）

`packages/renderer/src/styles/design-tokens.ts` 导出不可变 `PALETTE` 常量对象，供 `src/styles/antd-theme.ts` 构建浅色单主题 `ThemeConfig`（**不引入 `paseo-antd-themes`**）：

```ts
// antd v6 ConfigProvider token 核心映射基准（单一真源在 design-tokens.ts）
colorPrimary: '#7D553B';
colorPrimaryHover: '#66432D';
colorPrimaryActive: '#583925';
colorPrimaryBg: '#F3F2EE'; // 中性化派生底
colorInfo: '#7D553B';
colorSuccess: '#236B42';
colorSuccessBg: '#ECF5EF';
colorSuccessBorder: '#C8E1D1';
colorWarning: '#855E12';
colorWarningBg: '#FAF1DC';
colorWarningBorder: '#E7D9AC';
colorError: '#AB2B3F';
colorErrorHover: '#8F2436';
colorErrorBg: '#F5E6E3';
colorErrorBorder: '#E5C6C2';
colorBgLayout: '#F7F7F4'; // 统一外壳
colorBgContainer: '#FCFCFA'; // 内浮画布 / 纸面
colorBgElevated: '#FCFCFA'; // 弹窗 / 浮层
colorFillAlter: '#F3F2EE'; // 凹槽 / 次级面
colorText: '#232221';
colorTextSecondary: '#57534E';
colorTextTertiary: '#8A857E';
colorBorder: 'rgba(20, 20, 19, 0.15)';
colorSplit: 'rgba(20, 20, 19, 0.09)';
borderRadius: 6; // 控件默认 6px；卡片/弹窗按组件 token 覆写 10/12/14px
```

### 3.6 原型取样值不等于令牌（交接铁律）

`Snapword-Prototype.html` 是单文件静态原型（内置 Tailwind Play CDN、硬编码 hex、`data-theme` 切换、无构建），它是**视觉意图的证据**，不是代码依赖：

1. **上文的令牌表才是真源**；原型里出现、但上文未登记的 hex 一律视为**装饰值**，不得新增治理外档位。
2. 交接时 Agent **禁止**从原型 HTML 拷贝 class 串或 Tailwind 配置；只能引用本表格的 `--color-*` 令牌名。
3. 原型不参与构建、typecheck 与 Biome 检查（`biome.json` 局部豁免）；豁免仅针对 `prototypes/` 目录，不得扩大到 `src/`。
4. 图标灰 `#EDEAE5` / `#E5E2DC` 只作装饰描边，**不得用来表达可用状态**；暖棕浅底字 `#F4EBE2` 属装饰值，入代码前换成二级辅助墨或纯白；纯黑 `#000` 禁用，统一为一级主墨 `#232221`。
5. 若视觉确实需要新颜色，先在本文表格登记（含实测对比度与限用范围）再入代码；**不允许「先上色、后补文档」**。

---

## 4. 三窗口与核心视图架构（对齐定版原型）

> **定版原型依据**：单一可交互原型 [Snapword-Prototype.html](./prototypes/Snapword-Prototype.html) 已于 2026-12-05 定版、2026-12-06 完成辅助色与工程口径校准，**作为视觉与布局唯一基准**（原型本身不是运行时代码，不参与构建/打包/typecheck，内部示例文案不入 `messages.po`）。IA 与工程方向以 [ADR-0010](../../../docs/adr/0010-editorial-paper-shell-and-command-palette-ia.md) 为准。

> **本期明确不做（统一归入 `docs/specs/PRD.md` §2.5 Backlog，严禁出现在界面）**：
> 1. 朗读（TTS）按钮与音标（IPA）展示（主窗口、历史、生词本、浮卡全部不展示）；
> 2. 生词本/历史导出 CSV 与导出 JSON；
> 3. 主窗口翻译页「在悬浮卡片预览」按钮；
> 4. 暗色模式与任何主题切换入口（顶栏、`Ctrl+P` 命令面板、设置页均不放置）；
> 5. 独立顶栏「历史」Tab 与可编辑的「可选上下文语境 (Context)」输入框（仅在从划词卡片或划词历史带入时，以**只读引用条**展示 UIA 自动提取的原句语境）。

### 4.1 主窗口（统一外壳 + 可折叠语境侧栏 + 右侧内浮画布）

- **外壳与内浮画布骨架**：
  - 无框 `46px` 一体化顶栏 + 左侧可折叠侧栏 + 底部 `32px` 快捷键提示栏共享 **`#F7F7F4` 暖灰外壳**；
  - 右侧业务舞台为 **`#FCFCFA` 内浮画布**（`12px` 圆角 + `1px` `--color-split` 描边 + `--shadow-canvas` + 右侧 `8px` 呼吸边）。
- **一体化顶栏（`46px`，可拖拽区域内交互件须标 `.no-drag`）**：
  - **三列对称网格**：`grid-cols-[1fr_auto_1fr]` 绝对定位铺满标题栏的 **padding box**（= 窗口全宽），因此 win32 单边 WCO 右侧避让只收窄内容盒、不再把中区推离窗口中心；容器 `pointer-events-none` 保住整条拖拽区，交互件自身 `pointer-events-auto`；左右内边距必须对称（`px-3.5`，禁单边 `pl-*`）；
  - **左区**：**完整高精度 `logo.svg`**（`26×26`）+ `Snapword` + 等宽版本号徽标（无边框 `rounded-pill` + `bg-foreground/5` 中性墨底 + `text-foreground-muted`）+ 侧栏折叠键（`Ctrl+B`，`lucide-react` 的 `PanelLeftClose` / `PanelLeftOpen` 分栏图标，禁 antd `MenuFoldOutlined`）；
  - **中区**：居中全局检索触发条（`280px`，`rounded-button` 圆角 + `1px --color-split` 发丝线 + `--color-bg-canvas` 纸面底，hover 加深为 `--color-border` + `--shadow-canvas`，尾部 `Keycap variant="weak"` 展示 `Ctrl+P`）+ 紧邻轻量按钮 **`+ 新建翻译 (Ctrl+N)`**（`--color-primary-light` 暖灰浅底 + `--color-border-accent` 边 + `--color-text-primary` 深棕字，非实心主按钮）；
  - **右区**：Windows 11 原生 WCO 窗口控制区（`— □ ×`，关闭按钮 hover `#D9453F`；首次关闭弹出 `440px` 纸感确认弹窗（无右上角关闭叉，正文内嵌 `Alt+W` 唤回提示，底栏固定「取消 → 退出应用 → 留在托盘」，主动作自动聚焦，详见 §7「首次关闭确认弹窗」）；产品侧不复刻窗口控制按钮；
- **左侧语境化侧栏（`244px` 展开 ↔ `56px` 窄图标轨，快捷键 `Ctrl+B`）**：
  - **上半固定 3 主导航**：`翻译` · `生词本`（唯一带计数徽标的导航）· `设置`；激活项为**纸面抬升**：`--color-primary-light` 暖灰浅底 + `1px --color-border-accent` 发丝边 + `--color-text-primary` 深棕字 + `--shadow-canvas`（禁 `--color-bg-background-sunken` 灰盒）；
  - **收藏总数徽标两态**：展开态用行内计数胶囊（`rounded-chip` + 深棕字），折叠态一律降级为右上角 `6px` 描边圆点角标（`bg-primary` + `border-canvas`），**绝不撑开 `56px` 图标轨**；**计数徽标只服务生词本**（`翻译` / `设置` 没有待办量语义，永久无标），零计数两态都不渲染；
  - **下半语境区（随当前视图自动切换，彻底消除双侧栏嵌套）**：
    - `翻译` 视图：极简「最近翻译」速览列表（无搜索框、无筛选条，取最近 **7** 条）——**标题行右端保留命令面板检索入口（`Search` 图标 `20×20`，`Ctrl+P` 唤起；静息 `text-foreground-muted`，hover 升到 `text-foreground`）**，**两行纸片行**（第一行 `词`/`句` 微徽标 + 原文，第二行译文预览，**不展示时间戳、不放行内小图标**）+ `rounded-row` 行圆角，选中态抬升为纸面（`--color-bg-canvas` + `1px --color-border-accent` + `--shadow-canvas`）；列表底部为轻量脚注 `8/500`（紧凑容量、`tabular-nums`、`whitespace-nowrap` 永不换行）——**不重复放检索入口**（检索统一收敛在标题行右端 `Search` 图标）；
    - `生词本` 视图：**仅生词列表自身的标签筛选与排序控制（时间 / 字母）**——不再有「生词本 / 术语表」二级切换标签（术语表已整体迁至设置第 5 组）；
    - `设置` 视图：直接承载 7 项设置分组目录（7 选 1 单页切换，非页内锚点）；
  - **折叠态（`56px` Icon Rail）**：仅保留 3 主导航图标 + 底部 `Ctrl+P` 历史检索图标，每个图标按钮为 **`40×40` 正方形**（`56 − 左右各 8px` 内边距，禁 `36×40` 非方形），悬停/聚焦显示深色 Tooltip + 键帽。
- **底部状态提示条（`32px`）**：全行 `text-foreground-muted` 弱墨；左端按原型顺序展示核心快捷键（`Ctrl+P 检索历史与命令` · `Ctrl+N 新建翻译` · `Ctrl+B 折叠侧栏` · `Ctrl+↵ 立即翻译` · `Alt+W 全局划词`，键帽统一 `Keycap variant="weak"`——**不广告 `Ctrl+Shift+P`，彻底移除 `Ctrl+K` / `Ctrl+H`**），右端为语义绿 `StatusDot tone="success"` + 「本地词典已就绪」（禁 antd `Badge` 灰盒）。
- **Tab 1 · 翻译工作台（内浮画布内）**：
  - **阅读列（无外壳套娃）**：不套 `PaperCard` 外壳，输入卡与结果舞台直接排在内浮画布上，整列收敛至 `720px`（宽度只在本层限定，滚动交给外壳）；块间 `24px` 留白、卡内块间 `10px`。
  - **输入卡（一张纯白纸面）**：`rounded-panel`（`12px`）+ 纯白底 + `1px --color-split` 描边，聚焦时描边转 `--color-border` + `2px` `focus-ring`，内部不再叠灰底块；顶部工具行为**全圆角胶囊轨道**（`自动识别` / `单词词典` / `句子翻译`，激活项纯白纸面 + 字重加强、其余二级墨色）+ 右侧 **工作台角色 chip**（初值=全局默认角色，下拉含「默认」标记，切换仅对下一次翻译生效、不改全局默认）+ 裸文字等宽字符计数，工具行底以通栏 `1px` 发丝线与正文分栏；正文为 **`borderless` 文本域**（多行自适应，无内框、无灰底、无描边）；底部动作条再以 `1px` 上发丝线收边：左为语言方向与「`Ctrl` `↵` 立即翻译，自动保护代码标识符」键帽提示，右为「清空」文字钮与**唯一实心主按钮 `翻译`**（流式时原位换成中性「停止」钮，不使用 danger 红）；
  - **结果舞台**：
    - **单词态**（两阶段极速查词）：词头独占一行（`28px / 700`），下一行为来源状态胶囊（`本地词典` / `离线词典` / `AI 生成`）与进行中的 `正在结合语境分析…`（`warning` 琥珀胶囊），同一行右侧为星标收藏钮与**「复制释义」**——复制内容为完整释义纯文本（`formatWordResultCopyText`：词头 → `语境义：…` → `pos def` → 缩进英文例句 → 「捕获原句」，空字段整行省略），骨架与生词本 `formatVocabularyCopyText` 同构；**语境释义高亮框**（`#F3F2EE` 中性底 + `1px #E6E4DF` 边 + `3px #7D553B` 左刻线 + 产出角色徽标 + 仅划词带入时展示的只读原句引用——**捕获原句用下沉淡底块（`--color-bg-sunken` + `6px` 圆角 + 零边框），不再自带画布底与栗棕刻线，避免「卡中卡」**）；常用词典义项为**逐条纯白卡**（`10px` 圆角 + `1px` 发丝线；浅暖灰底词性标签 + 释义 + 无圆点中性 `语境命中` 胶囊 + `2px` 左竖线单行英文例句，不编号、不再整块灰底）；
    - **句子态**：产出角色与状态胶囊 + 纯白纸面流式中文译文（`10px` 圆角 + `1px --color-split`）+ `JetBrains Mono` 行内代码保护胶囊（`.code-token`）+ 正文下方以 `1px` 上发丝线分隔的受保护标识符胶囊条（`已保护 N 处代码` + 逐枚 `.code-token`）+ 复制译文。
- **Tab 2 · 生词本（纯粹 `300px` 列表列 + 右侧详情区，详情内宽 `600px`）**：不再有「术语表」二级切换标签与多选批量工具条——术语表规则由设置中心第 5 组承载；
  - 左列：搜索框 + 清空全部（弹出二次确认输入 `delete`）+ 词条列表（单词 + 最多 2 个无边框标签胶囊，选中项呈纯白纸面抬升态，底部 `20px` 柔和淡出遮罩）；
  - 右详情：词头 + 收藏时间 + 复制/删除 + 标签管理 + 语境义高亮区（`2px` 栗棕左刻线）+ 完整义项 `PaperCard`（语境命中的义项高亮并带 `语境命中` 胶囊、例句 `2px` 灰左竖线且**非斜体**）+ 自动采集的只读原句引用；
  - 单条删除不经阻断确认框，直接软删除并触发 **5 秒软删除撤销条**（`#141413` 独立深底 + 倒计时暖米字 + 撤销按钮），撤销条相对生词本画布底部（`18px`）水平居中浮出，而非按整窗居中。
- **Tab 3 · 设置中心（左侧栏 7 组目录 + 右侧单页内容区，7 选 1）**：
  - **骨架契约**：左侧目录切换 → 右侧**只渲染当前分组单页**（同一时刻仅 1 个分组标题可见）；内容区居中收敛 `660px` 最大宽度；每页顶部为**纯纸面页头**（分组标题 `18px / 600` + 一句话描述 `13px` + `1px` 发丝线，无灰底、无卡片包裹），正文 `1–3` 张 `PaperCard`，卡内行项一律 `<HairlineRow>`（透明无圆角，仅发丝线分隔），行标题 `14px` / 说明 `13px`；
  - **目录选中态**与主窗口侧栏语境区一致**抬升纸面**（`bg-paper` + `border-split` + `shadow-raised` + `9px` 圆角），`aria-current="page"` 暴露当前位置；
  - **分组注册表单一事实源**：顺序/标题/描述在 `features/settings/lib/settings-groups.ts`（`SETTINGS_GROUP_IDS`），图标与正文渲染入口在 `features/settings/components/SettingsGroupRegistry`（`SETTINGS_GROUP_ENTRIES`：`id` + `icon` + `render(ctx)`）；新增分组只补这两处，目录高亮、深链解析、分组记忆、切换后滚动归零由骨架统一处理（`data-testid`：`settings-nav-<id>` / `settings-group-<id>` / `settings-group-heading-<id>`）；
  - **分组清单**（顺序即目录顺序）：

```text
1. 通用与语言          界面语言 / 关闭保留托盘 / 开机自启 / 恢复默认
2. 取词与圆点          浅深双底 20px 圆点实时预览 / 燕标开关 / 反色开关 / 查词链路 / 热键录制
3. 模型与接口          服务商池 / 场景指派 / 三步配置向导
4. 翻译角色            角色列表（默认单选）与新增编辑弹窗
5. 术语表              保持不译 / 固定译法规则的内联增删改
6. 备份与迁移          导出快照 / 导入合并或覆盖
7. 软件更新与自检诊断  版本、检查更新、8 项自检诊断
```

- **分组要点**：
  1. **通用与语言**：界面语言（跟随系统 / 简体中文 / English）、关闭主窗口行为（保留在托盘 / 退出）、开机自启、恢复默认；文案只讲用户价值，不出现工程内部版本注记，下拉框与其他控件等高；
  2. **取词与圆点**：浅/深双底 `20px` 圆点实时预览（**直接铺在纸面上，不套外层灰框**；示例词用无衬线正文）、圆点内显示 Logo 开关、圆点反色模式开关、单词查词链路（两阶段极速查词 / 纯大模型，**整卡可点击的 `ChoiceCard`**）、全局划词热键（**单按钮直接录制生效**，默认 `Alt+W`）、取词边界仅一行说明；
  3. **模型与接口**：两张平级 `PaperCard`——① **当前模型指派**（主翻译模型 / 阶段 2 语境决策模型两行下拉，**改选即生效、卡内无保存按钮**，卡头右端一枚中性胶囊说明参数由系统自动锁定）+ ② **模型服务商**（卡头为全组唯一实心动作「添加服务商」；卡内发丝线单行 = 微标 + 名称 + 服役标签（`主翻译` / `语境` / `仅语境协议`，最多两枚）+ 端点与模型数，右侧为密钥状态与无边框文字动作「测试连接 / 配置」；空态为安静文字 + 次级按钮，不用灰盒插画）；新建与编辑统一走**三步配置向导**（连接信息 → 密钥与验证 → 模型列表），步骤条去图标、选项选中态用中性强描边（不用品牌棕实边）、删除服务商常态为弱化危险文字；
  4. **翻译角色**：单张 `PaperCard`（`flush` 行列表）呈现角色行——左侧单选决定默认角色、`14px` 角色名 + `13px` 背景 Prompt、`当前默认` / `系统内置` 两枚 `StatusTag`，系统内置的 `通用技术` 不可删除；右上角「新增角色」打开新增/编辑弹窗（名称 ≤ 12 字 + 背景 Prompt ≤ 300 字，两处上限由 `features/settings/lib/personas.ts` 的 `validatePersonaDraft` 单一实现校验）；无角色时用 `EmptyState` 安静文字空态；
  5. **术语表**：**设置页内联完成增删改**（不再跳到生词本二级视图）——上方表单 `PaperCard` 填词条 / 匹配方式（完全匹配 / 包含匹配 / 正则）/ 处理方式（`保持不译` / `固定译法`）+ 固定译法，下方 `PaperCard`（`flush` + `HairlineRow`）逐行列出规则，每行含匹配方式文字、`保持不译`（`info`）或 `固定译法「…」`（`success`）状态胶囊、`已停用` 胶囊、启停开关与编辑/删除（`Popconfirm` 二次确认）；空态与筛选无结果态均用 `EmptyState`；术语逻辑（长度上限、校验错误码、筛选语义）与状态 hook 收敛到跨域层 `src/lib/glossary.ts` + `src/hooks/useGlossary.ts`，与生词本语境共用同一实现且**不改术语表数据契约与备份格式**；
  6. **备份与迁移**：单张纸面卡的两行发丝线（导出 / 导入）——导出行为全组**唯一实心主按钮**，并在行内展示「当前可导出：N 条生词、N 条术语、N 个角色及偏好设置」动态摘要（三路计数取自既有只读通道 `vocabulary.getCount` / `terms.list` / `personas.list`，任一路不可用时整块隐藏而非用 `0` 冒充空库）；导入弹窗拓宽至 **`540px`**，以**文件名胶囊 + 4 枚统计胶囊 + 两张整卡可点选的 `ChoiceCard`**（智能合并 / 完整覆盖）替代带网格线的详情表格，覆盖模式追加黄色警示条；快照仍为单文件纯业务 JSON（含配置/角色/术语/生词本，不含 500 条历史；无凭据加密、无迁移口令，ADR-0013）；
  7. **软件更新与自检诊断**：两张纸面卡——①「当前版本」行（等宽版本号 + 全组**唯一实心主按钮「检查更新」**，唤起独立更新窗口；同卡「反馈问题」行指向 Issues）②「8 项自检诊断」行（`运行诊断` / `复制诊断信息` / `打开日志目录` 为次级按钮，`清空日志` 常态为弱化文字态危险按钮且必须二次确认）；自检结果与最近 50 条脱敏错误日志收敛为**单框发丝线列表**，8 项检查项一项不裁，空态仍完整预告 8 项检查清单。
- **VSCode 式 `Ctrl+P` 统一命令面板（`600×540` 居中浮层，取代原 `420px` 历史抽屉与 `Ctrl+K/H`）**：
  - **纸面骨架**：单张纸卡（`bg-canvas` 面 + `rounded-window` 14px + `1px --color-border` 强描边 + `--shadow-modal`），自上而下「检索行 / 作用域胶囊栏 / 滚动列表 / 键帽页脚」四段，段间统一 `1px --color-split` 发丝线，禁止灰底工具条堆层级；
  - **检索行**：`bg-paper` 纯白纸面顶条，左侧静默搜索图标 + 无边框透明输入，右侧常驻 `Esc` 键帽按钮（可点击关闭，键帽形态统一为 `5px` 圆角 + `--color-border` 边）；
  - **作用域胶囊栏**：`bg-shell` 浅底条 + 三枚全圆角 `rounded-pill` 胶囊（`> 命令与设置` / `# 生词本` / `翻译历史`），激活态 `border-border-accent` + `bg-canvas` + `text-primary-hover` + `shadow-canvas`，前缀徽标与计数胶囊激活时转暖棕浅强调 `bg-primary-light`；不带 `Tab` 提示（提示统一收敛到页脚）；
  - **列表行**：`rounded-row`（9px）行 + `28px` 无边框凹槽图标底（`bg-shell`），激活态 `bg-primary-light` + `border-border-accent` 实底强调（视觉权重高于悬停），标题激活转 `text-primary-hover`，右侧「元信息 ↔ 动作区」占同一位置原地互换；列表容器底部用 `palette-scroll-mask` 做 `20px` 渐隐（用 mask 而非半透层，避免滚动内容被压暗、且不常驻滚动条空槽）；
  - **键帽页脚**：`bg-background-sunken` 底 + `Keycap variant="weak"` 六组提示（`>` 命令 / `#` 生词本 / `↑↓` 选择 / `↵` 执行 / `Tab` 切换 / `Esc` 关闭），随作用域联动；
  - 视觉表达式统一收敛在 `packages/renderer/src/components/layout/CommandPalette/lib/palette-visual.ts`（`paletteRowStateClass` / `paletteScopeTabClass` / `paletteSubPillClass` 等纯函数），三个作用域列表共用，禁止各写一套三元表达式。
  - 默认停在 **翻译历史** 作用域（500 条 SQLite FIFO 持久化档案，支持词/句/划词/手动筛选、按日分组、点击载入主画布、单条删除与清空确认）；
  - 输入 `>` 或按隐藏别名 `Ctrl+Shift+P` → **命令与设置** 作用域（主页面 / 快捷动作 / 实时开关 / 翻译角色默认切换 / 设置分组；**实时开关行内直接翻转且保持浮层打开** + Toast 反馈）；
  - 输入 `#` → **生词本** 作用域（直达词条并触发短暂定位高亮）；`Tab` 在三作用域间循环，页脚键帽提示随作用域联动。

### 4.2 划词翻译卡片（`440×320` 固定视口）

- **物理边界**：固定 `440 × 320` DIPs（真源在 `window-geometry.ts`，含高缩放/小屏夹限），Win11 原生无边框 `frame: false` + 系统圆角投影；流式期间零 `card:resize` 重排；出现时不抢焦点。
- **顶栏（`38px`，`#F7F7F4`，水平内边距 `10px`、元素间距 `6px`）**：拖拽握把 + 模式胶囊（`词典` / `翻译`，无状态圆点，仅靠色调区分）+ **只读角色徽标**（方圆角 `rounded-control`、无边框、`#F3F2EE` 浅底，提示切角色走底部「重译」）+ 右侧 3 枚 `26px` 静默图标（Pin 防误关 / `maximize-2` 在主窗口打开 / 关闭）；Pin 激活时图标底叠 `#EEEDE9` 浅底。
- **正文区（`#FCFCFA`）**：单词态 `18px/600` 词头独占一行、来源标（`StatusTag`）下沉次行（不再使用底部分隔线与嵌套子卡）；紧接 `2px #7D553B` 左刻线「本句含义」+ 编号义项。句子态展示 **约 `34px` 单行可展开原文条**（复制与「展开原文」与原文同行，无独立页脚行）+ 流式译文与代码胶囊；未取到选中文本的提示态保持居中轻量卡片，**错误态改为贴顶**（`danger-text` 标题占首行 + 措施按钮紧随，不再居中大卡片），错误不再吞掉底栏的「重译 / 复制」入口。内容溢出时底部出现 `18px` 渐变淡出遮罩。
- **底栏（`40px`，`#F3F2EE`）**：流式时「停止」/ 停止后「重试」（右侧对齐，不挤占常驻动作位）；常驻动作严格收敛且**靠左排列**为 **`重译`**（点击向上弹出重译气泡）、**`复制`**、**`收藏`（仅单词，已收藏再点弹出「是否使用当前语境更新」气泡，使用 `warning` 淡黄底以示「已在库」而非危险操作）**——**已移除底栏重复的「在主窗口展开」按钮**。
- **重译气泡（P0 裁切修复）**：`336px` 宽、**高度随内容自适应**并封顶 `calc(100vh − 86px)`（视口 `320` − 顶栏 `38` − 底栏 `40` − 间距 `8`，即约 `234px`）；**根节点禁止任何 `overflow`**（角色/模型菜单靠 `bottom-full` 上弹，滚动祖先会连带裁掉菜单）；首行输入框与实心「重译」按钮同为 `28px` 行高，次行为「角色：X ▾ / 模型：X ▾」无边框栗棕文字链（`#7D553B`）两端对齐，模型下拉右对齐展开（`right-0 left-auto`）避免右溢，仅气泡内错误横幅的文本自身限高 `64px` 内滚。
- **Detach-to-Pin**：抓取顶栏拖离原位超过 `6px` 自动点亮 Pin 并防外部点击误关。

### 4.3 划词悬浮圆点（`20px` 纯圆 · `48×48` 物理热区）

- 视觉直径 **`20 × 20 px`**，居中绘制在 `48 × 48 px` Win32 透明分层热区窗口内（`native/dot-window`）；不夺焦、不做加载态、不出现主题色外圈光晕；
- 支持 **显示精简版燕子 Logo**（`logo-compact.svg`）与 **反色样式**（暖炭黑 `#1F1E1C`）两项独立开关，与设置页浅/深双底实时预览联动。

### 4.4 软件更新与关于窗口（`700×460`）

- 独立无框窗口（底色 `#FCFCFA`，`42px` `#F7F7F4` 顶栏含右上角「更多（自动检查开关）」与关闭按钮，左侧标题 `13px / 600`）；
- 顶栏「更多」为**自定义纸面气泡**（`224px` 宽、`10px` 内边距、白底 + `1px` 描边 + `shadow-popover`），不用 antd `Dropdown` 默认菜单容器；气泡与按钮落在拖拽区矩形内，**必须显式挂 `.no-drag`**；
- 上半部应用信息头：`64×64` 完整 `logo.svg` + `Snapword`（`22px / 700`）+ 版本（等宽 `tabular-nums`）与 MIT 胶囊 + 定位语 + **单行外链**（开发者 / 仓库 / 更新日志 / 问题反馈）——同一 URL 只出现一次；信息头水平内边距 `32px`；
- 下半部更新状态舞台（`padding: 22px 32px 26px`，整窗**唯一**滚动容器）覆盖 4 态：发现新版本（`#F3F2EE` 变更日志盒，保留「另有 N 项」折叠与「N 项未在此显示」截断语义）/ 下载中（裸排 `#7D553B` 进度条，**全窗只保留动作行一处百分比等宽读数**）/ 已是最新版本（左对齐 `#F3F2EE` 提示块）/ 检查失败（`#F5E6E3` 三段式错误面板 + 可选中的原始错误文本）；
- **动作行沉底右下角**：状态舞台以 `min-h-full + justify-between` 把主/次动作压在滚动区底部右侧，状态标题行不再与按钮同行；空态不整窗居中；
- 能力边界说明条仅在**便携版 / 源码运行 / 平台受限**时按 `unsupportedReason` 渲染（`bg-canvas` 底 + `StatusTag`），安装版不常驻占位；
- `380px` 为最低可用高度硬下限：该高度下四态内容不溢出，超出部分由 `main` 的 `overflow-y-auto` 承担。

---

## 5. 动效规范（克制微动效基线）

所有交互动效压在 `50–220ms`，**严禁**：骨架屏 shimmer、超过 `300ms` 的动画、弹跳曲线（bounce）、持续呼吸装饰动画、`transition-all`。

| 环节                          | 时长         | 曲线 / 缓动                                   | 视觉属性变化                                                                   |
| ----------------------------- | ------------ | --------------------------------------------- | ------------------------------------------------------------------------------ |
| **圆点出现**                  | `90ms`       | `ease-out`                                    | `opacity 0→1`，`translateY(+3px→0) scale(0.72→1)`                              |
| **圆点悬停**                  | `100ms`      | `ease-out`                                    | 干净中性抬升：`scale(1.08)` + 中性阴影加深；**严禁主题色光晕环**               |
| **圆点按下 / 消失**           | `50 / 70ms`  | `linear` / `ease-in`                          | 按下 `scale(0.92)`；消失 `opacity 1→0`                                         |
| **卡片出现 / 关闭**           | `150 / 80ms` | `cubic-bezier(0.2, 0.85, 0.2, 1)` / `ease-in` | 出现 `opacity 0→1, scale(0.95→1)`；关闭 `opacity 1→0, scale(1→0.98)`           |
| **骨架 → 内容**               | `120ms`      | `ease-out`                                    | 仅 `opacity` 交叉淡入，无位移动画                                              |
| **侧栏展开 / 折叠**           | `220ms`      | `cubic-bezier(0.22, 1, 0.36, 1)`              | 仅过渡 `width` 与 `padding`（`244px ↔ 56px`）                                  |
| **重译气泡 / Toast / 撤销条** | `140–180ms`  | `ease`                                        | `opacity` + 轻位移 `translateY(+6~14px→0)`                                     |
| **常规控件**                  | `140–160ms`  | `ease`                                        | 仅过渡具体属性（`background-color` / `border-color` / `color` / `box-shadow`） |

豁免项：主窗口启动壳 Swallow Logo 入场（实现位于 `entries/home/index.html` 内联 HTML）；全局加载图标 `AppLoadingIcon` 的功能性持续旋转（内层 `<g>` 的 `1s linear infinite`，非装饰性呼吸或位移）。

---

## 6. 内容列与滚动模型

高度链纪律（从外壳根容器、内浮画布到最内层可滚动数据区的每个 flex 祖先）：

1. 每个允许子元素收缩的 flex 祖先必须加 `min-h-0`（仅有 `flex-1` 不够，默认 `min-height: auto` 会撑破高度）；横向分栏同样加 `min-w-0`。
2. 链上**恰好一个** `overflow-auto`（最内层数据区）；需要钳制的祖先用 `overflow-hidden`；禁止出现两个竞争滚动区。
3. 非滚动区（顶栏、工具条、底栏、页脚提示）一律 `shrink-0`。
4. 长滚动列（最近历史速览、生词本列表、浮卡正文、命令面板列表）底部叠加 `18–22px` `pointer-events: none` 渐变淡出遮罩，起色透明、止色与该列真实底色（`--color-bg-shell` 或 `--color-bg-canvas`）完全一致，避免硬裁切。
5. sticky 表头必须是滚动区的**第一个子元素**，自带不透明背景 + `border-b` + 已登记 z-index（`30`）。

---

## 7. 组件 recipes

### 纸面容器：`PaperCard` / 发丝线分区

- 主窗口由「外壳 `#F7F7F4` + 内浮画布 `#FCFCFA`（`12px` 圆角 + `1px` `--color-split` + `--shadow-canvas`）」建立大骨架；画布内部优先用留白与 `1px` 发丝线分隔，仅需明确聚组的块（输入卡、义项卡、设置分组卡）使用 `PaperCard`（纯白纸面 `#FFFFFF` + `10px` 圆角 + `1px` `--color-split` 描边，**零投影**）。
- `PaperCard` 是纸面分组的**唯一**容器（`AppCard` 与 `.app-card` 基座已删除）：头部不带灰底条、不带悬浮抬升，标题左对齐、动作区右对齐；可点击的整张卡自行追加 hover 反馈。
- 列表内相邻条目之间用 `<HairlineRow>`（透明行 + `1px` 上发丝线 + 统左右内边距），**严禁卡片套卡片、灰底块堆层级**；分组首行传 `first` 去掉上发丝线（避免与外层卡头双线）。
- 卡内就是行列表时给 `PaperCard` 传 `flush`：主体内边距归零，呼吸全部交给 `HairlineRow`，避免「卡内边距 `12px` + 行内边距 `12px`」叠成双层留白。
- 同一块区域不同时叠加「重描边 + 投影 + 异色底」。

### 首次关闭确认弹窗（`close-behavior`）

- 几何：`440px` 宽纸卡 + `14px` 圆角 + `1px --color-border` 强描边 + `22px 24px` 内边距，遮罩 `backdrop-blur-[4px]`；**无右上角关闭叉**，点遮罩 / `Esc` 均不关闭（必须先做选择）。
- 文案：标题 `text-base font-bold`；正文两段二级墨阶，第二段内嵌 `.code-token` 形态的 `Alt+W` 唤回提示，指向「设置 · 通用与语言」可改默认行为。
- 底栏：右对齐三按钮，顺序固定 **`取消`（文字按钮）→ `退出应用`（次级）→ `留在托盘`（唯一主按钮，自动聚焦）**；主按钮是全弹窗唯一品牌栗棕实底。
- 提交失败不静默：Toast 报错后重新弹窗，保留用户选择机会。

### 行内代码保护胶囊与快捷键帽

- 代码保护胶囊（`.code-token`）：`#F3F2EE` 底 + `1px #E6E4DF` 边 + `5px` 圆角 + `JetBrains Mono` `12px` + 主墨色 `#232221`，`vertical-align: baseline`。
- 快捷键帽（`.kbd`）：`#FCFCFA` 底 + `1px` `--color-border` + `5px` 圆角 + `JetBrains Mono` `12px` `font-medium` + 二级墨色 `#57534E`。

### 状态胶囊：`StatusTag` / `StatusDot`

五档 tone 与令牌严格一对一（业务侧不传颜色类、不自拼状态色）：

| tone      | 浅底                   | 浅边                    | 文字                        | 圆点                  |
| :-------- | :--------------------- | :---------------------- | :-------------------------- | :-------------------- |
| `success` | `bg-success-soft`      | `border-success-border` | `text-success-text`         | `bg-success-icon`     |
| `warning` | `bg-warning-soft`      | `border-warning-border` | `text-warning-text`         | `bg-warning-icon`     |
| `danger`  | `bg-danger-soft`       | `border-danger-border`  | `text-danger-text`          | `bg-danger`           |
| `info`    | `bg-info-soft`         | `border-info-border`    | `text-info-text`            | `bg-primary`          |
| `neutral` | `bg-background-sunken` | `border-border-accent`  | `text-foreground-secondary` | `bg-foreground-muted` |

```tsx
<StatusTag tone="success" dot>已连接 · 380 ms</StatusTag>
<StatusDot tone="warning" /> {/* 列表行首的纯圆点，不带文字 */}
```

胶囊一律全圆角（`rounded-full`）、`leading-none`、**零隐性外边距**（不继承 antd `Tag` 的 `margin-inline-end`），横向间距交给父级 `gap`；语义圆点默认不渲染，显式传 `dot` 才出现，从不单靠颜色传递状态。

### 空态：`EmptyState`

- 安静文字空态：两行墨阶文字（标题 `text-foreground` / 说明 `text-foreground-muted`），可选一个安静文字按钮；
- **禁止灰盒插画**与带边框的空态卡片，也不复用 antd `<Empty>` 的默认插画；
- 空态时隐藏无意义的筛选/排序工具条。

### 可选项：`ChoiceCard`

- 整卡可点击的二选一/多选一形态，`selected` 只改**描边**（`border-foreground` ↔ `border-split`），不用品牌栗棕实边；
- 品牌色只留给唯一主按钮，选项被选中属于「当前位置」而非「主要动作」。

### 快捷键帽：`Keycap`

```tsx
<Keycap variant="weak">Ctrl</Keycap>
<Keycap variant="accent">↵</Keycap>
```

- `default`：一般内联位置（`.kbd`）；
- `weak`：顶栏 / 侧栏 / 页脚等低噪声位置（半透弱边框）；
- `accent`：唯一主按钮与命令面板激活行内（暖棕浅强调）；
- 三者圆角均为 `5px`，字体为 `JetBrains Mono` `12px`。

### 图标：`Icon`（`lucide-react`）

```tsx
import { Copy, Plus } from 'lucide-react';
import { Icon } from '@/components/ui/Icon';

<Icon glyph={Plus} size="md" />;
```

- 图标本体一律从 `lucide-react` 按名导入（tree-shaking 友好），统一经微件 `components/ui/Icon` 渲染；禁止 `@ant-design/icons`、图标字体与 Emoji 伪图标；
- 尺寸只走 `sm` / `md` / `lg` 三档（14 / 16 / 20px，随 13/14/18 字阶微调），线宽固定 `ICON_STROKE_WIDTH = 1.75`，两者均由 `components/ui/Icon/constants.ts` 兜住，业务侧不得手写 `size={N}` / `strokeWidth` / 任意 px；
- `Icon` 只负责字形与尺寸，颜色继承 `currentColor`（跟随 `text-*` 语义类）；“实心”语义（收藏星、置顶钉）用 `fill="currentColor"` 区分，不另建实心图标集；
- 纯图标按钮必须有走 `t` 宏的 `aria-label`。

### 工具提示：何时才该有

- **带可见文字的控件一律不叠加快捷键 tooltip**：按钮自身文案 + 行内 `Keycap` 已表达动作与键位，再弹一层「文案 + 快捷键」纯属噪音（顶栏「新建翻译」「搜索历史、命令与设置」即此例）；
- **纯图标控件才用 tooltip**：折叠侧栏、图标轨导航、命令面板 `Esc` 之类，靠 tooltip 补语义 + 键位；
- `EllipsisText` 的溢出 tooltip 不受此限（那是内容截断补偿，不是快捷键提示）；
- 拖拽区内的浮层根节点仍必须挂 `.no-drag`（见 `packages/renderer/AGENTS.md` §5.3）。

### 焦点态：键盘环 + 纸面软环（两套，互不混用）

- **键盘焦点（`focus-visible`）**：`2px solid var(--color-focus-ring)` + `outline-offset: 2px`，环色独立取值 `#57534E`（对画布 `7.43:1`），**不得复用一级主墨**；
- **纸面卡聚焦（`focus-within`）**：用 `packages/renderer/src/styles/index.css` 的 `.focus-ring-soft` —— `1px` 边框转 `--color-focus-border`（`rgba(35,34,33,.32)`）+ `0 0 0 3px var(--color-focus-halo)`（`rgba(35,34,33,.07)`）；**禁止**用 `ring-2 ring-focus-ring` 铺 2px 近黑环；
- 判据：卡片聚焦是「面色变化」，键盘焦点是「可定位的硬环」，两者不能互相替代。

### 截断文本：`EllipsisText`

- 单行省略一律使用 `EllipsisText`，不手写原生 `title`：仅在实际溢出时才弹出 antd Tooltip；自带 `min-w-0`。

### 表单行、诊断输出与只读数值读数

- 标签 `12–13px` `text-foreground-secondary`；控件高度 `32px`（small）或 `36–40px`（middle）；
- 诊断信息、错误原文、变更日志统一使用凹槽盒（`#F3F2EE` 底 + `1px` `--color-split` + `10px` 圆角 + `select-text`）；
- 耗时、进度百分比、字符计数不得借用 `disabled` 按钮，统一用等宽胶囊（`font-mono text-xs tabular-nums`）。

### 无边框拖拽区与浮层命中（Electron）

- 顶栏 `.drag-region` 内的所有可交互元素必须加 `.no-drag`；
- **WCO 避让补偿**：`base.css` 对 `.drag-region` 施加的单边 padding（win32 右侧、darwin 左侧）会收窄其内容盒——需要「相对窗口居中」的顶栏内容必须绝对定位到 `inset-x-0` 铺满 padding box，再用 `1fr auto 1fr` 三列网格取中，否则中区会被推到窗口中心之外；`platforms/updater` 等自绘标题栏仍可用 `.no-wco` 的例外逃生用全宽布局；
- Portal 浮层（`Dropdown` / `Popover` / `Tooltip` / 命令面板 / 重译气泡）必须把 `.no-drag` 挂在 **popup 根节点**（`rootClassName="no-drag"` / `overlayClassName="no-drag"`），详见 [../AGENTS.md](../AGENTS.md) §5.3；
- 纯图标按钮用原生 `<button type="button">` + 纸面 hover 类（`rounded-button` + `hover:bg-background-hover`），仅带 `loading` / 浮层强制克隆等 antd 能力时才用 `Button type="text"`；两种都必须有走 `t` 宏的 `aria-label`。

### 空态 / 加载 / 错误

- 依赖数据的视图必须提供明确空态（未配置 API、无历史、生词本为空、检索无结果），**空态时隐藏无意义的筛选/排序工具条**；
- 首次加载用静态 `Skeleton`（禁 shimmer）；异步提交中用按钮 `loading`；
- **全局加载图形唯一实现**：`src/components/ui/AppLoadingIcon`（双弧 + 发丝连线的 `1em` SVG，`currentColor` 继承宿主文字色，外层 `.app-loading-icon` 为 `display: inline-block` 内联尺寸查询容器），由 `AppProviders` 的 `ConfigProvider` 一处挂到 `button.loadingIcon` / `spin.indicator` / `select.loadingIcon`；业务侧只写 `loading` / `<Spin>`，不自行拼图标。只收 `className` / `style`，`aria-hidden="true"` 语义交给宿主。
- 描边与动画单一来源在 `src/styles/antd-behaviors.css`（入 `@layer components`）：`stroke-width: min(18cqw, 5px)`（图标边的 18%，12px 字号下 2.16px，约 ≥27.8px 封顶 5px）+ `vector-effect: non-scaling-stroke`（两者必须成对——svg 带 `viewBox="0 0 12 12"`，缺了 `non-scaling-stroke` 的 px 会被放大 `1em/12` 倍，5px 封顶失效）+ svg `container-type: inline-size`；旋转挂内层 `<g className="app-loading-spin">`（`transform-box: fill-box`），外层 `1em` 盒子不动，小尺寸描边不抖。
- 报错态统一三段式（发生了什么 + 为什么 + 可恢复动作），翻译场景始终提供「复制原文」兜底。

---

## 8. 动作层级（金字塔）

- **一级主动作（实心栗棕 `#7D553B` + `#FFFFFF`，hover `#66432D`）**：每屏 / 每张卡最多 **1 个**（如「翻译 Ctrl+↵」「保存」「立即更新」「重译」确认钮）；
- **二级动作（纸面白底 `#FCFCFA` + `1px` `--color-border` + 主/次墨字）**：辅助工具动作（如 `+ 新建翻译`、「测试连接」「导出快照」「添加角色」）；
- **三级动作（无边框纯文字 / 图标按钮，hover 显 `#EDECE7`）**：`清空`、`复制`、`收藏`、`单条删除`、顶栏折叠与窗控；
- **破坏性动作（`清空历史`、`清空生词本`、`删除`）**：常态保持三级弱化（无边框 `border-transparent` + `text-foreground-secondary`），仅在 hover / focus 时浮出柔红警示（`--color-danger-soft` 底 + `--color-danger-border` 边 + `--color-danger` 字），禁用态降 `opacity-50` + `cursor-not-allowed`；只在二次确认弹窗的最终按钮升格为实心 `--color-danger`（或搭配 5 秒软删除撤销条）。

---

## 9. 可访问性基线（WCAG 分级达标）

- UI 全站字号 ≥ `12px`；
- **正文与语义标签强制 WCAG AA（≥ 4.5:1）**：一/二级墨（`15.46:1` / `7.43:1`）、品牌栗棕配白字与中性浅底（`6.49:1` / `7.79:1`）、Success（`5.80:1`）、Amber（`5.18:1`）、Danger（`5.50:1`）均稳过 4.5:1；
- **弱化元信息分级约束（≥ 3:1）**：`#8A857E`（`3.41–3.56:1`）仅限占位符、时间戳、分组标题与装饰图标，禁止承载正文与操作说明；
- 自定义可点元素必须具备 `focus-visible` 焦点环（`2px solid #57534E`，offset `2px`），严禁 `outline: none` 无替代；
- 纯图标按钮必须具备 `aria-label`（文案走 `t` 宏）。

---

## 10. 提交前清单

1. `pnpm typecheck`、`pnpm lint`、`pnpm test`、`pnpm verify:prebuild` 全绿。
2. 无 `text-[Npx]`、无 `design-tokens.ts` 之外的硬编码 hex、无直接引用的 `--ant-*`、无冷绿残留色值。
3. 核查每屏唯一实心主动作（≤ 1）、大面积浅底中性化（无浅棕底）、正文/语义标签对比度 ≥ 4.5:1、混排 `items-baseline` 对齐。
4. 新组件优先复用 `src/components/ui/` 微件（`PaperCard` / `HairlineRow` / `StatusTag` / `StatusDot` / `EmptyState` / `ChoiceCard` / `Keycap` / `CardTitle` / `CodeHighlight` / `EllipsisText`），交互原语（弹层/表单/键盘导航）才走 antd v6。
5. 颜色链路改动后确认 `<html>` 挂载 `css-var-app` 且 `--color-primary` 解析为 `#7D553B`，主窗口/浮卡首帧底色与 `BrowserWindow.backgroundColor` 一致。
6. 改文案后跑 `pnpm i18n:extract` + `pnpm i18n:check`，并在中英双语下确认顶栏、侧栏、浮卡底栏不溢出挤压。

---

## 指针

- 视觉与 IA 架构决策：[docs/adr/0010-editorial-paper-shell-and-command-palette-ia.md](../../../docs/adr/0010-editorial-paper-shell-and-command-palette-ia.md)（取代 [ADR-0009](../../../docs/adr/0009-monochrome-editorial-and-three-tab-ia.md)）
- 定版可交互原型：[Snapword-Prototype.html](./prototypes/Snapword-Prototype.html)（决策链见 [polish-log.md](./prototypes/polish-log.md) Round 1–5；更早的中间态门记录已本地归档至 `prototypes/_archive/` 且不入 git，不具规范效力）
- 代码令牌与主题实现：`src/styles/design-tokens.ts`、`src/styles/antd-theme.ts`、`src/styles/index.css`、`src/styles/tokens.css`
- 上游需求与 Backlog：[docs/specs/PRD.md](../../../docs/specs/PRD.md)
- 交互细则：[docs/specs/interaction-spec-v2.md](../../../docs/specs/interaction-spec-v2.md)
- 数据契约：[docs/contracts/data-model.md](../../../docs/contracts/data-model.md)
