# Polish Log · 三方向初稿打磨记录

> 日期：2026-12-04
> 校验方式：本机系统浏览器（Playwright）1440×900 逐屏原尺寸截图目检 + 自动化 DOM/图片/报错检查（注：环境未装 Python 版 `playwright`，`design_lint.py` 跳过，改以同口径 Node Playwright 脚本逐项核验并通过）。

---

## 方向 1 · 精密光学取词仪（`design-demos/dir-1.html`）

### Round 1 看图发现最伤的三处

1. **第三屏（`#scene-updater`）高度不足导致串场**：`scene-updater` 原高 623px，点击顶栏「更新窗口」滚到底部时，视口上方仍露出一截第二屏浏览器底边与悬浮卡片底部，破坏独立窗口的专注感。
2. **第一屏顶栏右侧露出草稿尺寸字样**：`Dark Obsidian Studio 1440×900` 带着视口分辨率数字，读起来像调试草稿而非成品展示。
3. **第二屏 `440×320` 浮卡细节**：琥珀底语境盒内的英文原句文字偏暗（对比度临界），且卡片底部义项区缺乏柔和溢出渐变提示。

### 本轮修复

- 为 `.scene` 统一设定 `min-height: calc(100vh - 40px)` 并居中对齐，三屏各自独占视口、零串场。
- 去掉顶栏右侧的 `1440×900` 调试数字。
- 提亮 `.fc-context-src` 至 `#BCC4D0` 确保稳过 4.5:1 对比度，并在 `.fc-body` 底部加入渐变淡出遮罩提示可滚动；两枚官方 SVG Logo 全量 base64 内嵌为单文件 HTML。

---

## 方向 2 · 书页眉批辞书（`design-demos/dir-2.html`）

### Round 1 看图发现最伤的三处

1. **第二屏选区圆点压字**：浏览器中 `reconcile` 右下角的 `20×20` 燕子圆点向右偏移过大，轻微遮挡了同行后方单词 `the` 的首字母 `t`。
2. **第二屏 `440×320` 活页卡片底部硬裁切**：第一条命中义项及其 `语境命中` 朱砂方章被卡片底栏横向切掉下半截，且浏览器代码块在浮卡左侧轻微溢出容器。
3. **第二/三屏顶部多余分隔线**：`.screen-section + .screen-section` 的 `border-top` 在锚点跳转后紧贴顶栏下方留下一道多余横线。

### 本轮修复

- 将 `.selection-dot-anchor` 调至选区右下角外侧（`right: -10px; bottom: -18px`），彻底避开同行后续英文。
- 精细收紧 `440×320` 卡片内词头、眉批盒与义项行高并加底部柔和淡出，确保首条语境命中义项与方章 100% 完整露出；给 `.article-code` 补上 `overflow-x: auto`。
- 去除 `.screen-section + .screen-section` 多余顶线；两枚官方 SVG Logo 全量 base64 内嵌。

---

## 方向 3 · 冷瓷建筑工作台（`design-demos/dir-3.html`）

### Round 1 看图发现最伤的三处

1. **第三屏（`#screen-about`）高度不足导致串场**：原高 614px，跳转到更新窗口时顶部露出第二屏浏览器和浮卡底栏。
2. **第二屏 `440×320` 空间浮卡底部第 3 条义项硬裁切**：第 3 条义项文字上半截紧贴底栏被切开，缺少自然的底部溢出淡出视觉提示；选区右下角圆点位置偏上略压字母 `e` 右侧。
3. **第一屏左侧历史轨列表密度**：微调 `.history-item` 内边距与行距，让单屏历史列表节奏更紧凑平衡。

### 本轮修复

- 为 `.screen-section` 设定 `min-height: calc(100vh - 40px)`，让更新窗口完整居中展示、零串场。
- 为 `.fc-body` 增加底部 20px 平滑渐变淡出遮罩，并将 `.floating-dot-anchor` 下移至选区右下角自然位置（`translateY(7px)`）。
- 优化历史列表项内边距；两枚官方 SVG Logo 全量 base64 内嵌。

---

## 备选 4 · 静水流深阅读伴侣（`design-demos/dir-4.html`）

### Round 1 看图发现最伤的三处

1. **第一屏高度超出一屏导致第二屏顶栏露出阴影**：`#screen-main` 上方双行大标题叠加 760px 窗口将首屏撑至 885px，滚到第二屏时顶部残留主窗口底边阴影。
2. **第二屏悬浮卡片内 `<mark>` 闪出浏览器默认荧光黄**：原句高亮 `reconcile` 呈现 `#FFFF00` 刺眼黄，与整套雾白松石温润色系冲突。
3. **第一屏左侧历史清单底部生硬截断**：最后一条历史项紧贴底栏。

### 本轮修复

- 收敛第一屏标题为紧凑单行并将主窗口微调至 748px，确保第一屏完全落入 1440×900 视口内，第二屏顶部彻底干净零串场。
- 统一自定义 `mark` 样式为淡松石薄荷底 `#D8EFE9` + 深松墨字 `#0F4F44`。
- 为 `.history-list` 补上 18px 底部柔和淡出过渡；两枚官方 SVG Logo 全量 base64 内嵌。

---

## 备选 6 · 宋刻本双线辞海（`design-demos/dir-6.html`）

### Round 1 看图发现最伤的两处

1. **第二屏 `20×20` 燕子圆点位置偏低一行**：因 `.doc-selection-wrap` 继承了段落的 `line-height: 2.25`，导致圆点掉到下一行文字右侧空白处，与选中的 `reconcile` 视觉距离过远。
2. **第一屏左侧词目索引底部徽标半截裁切**：最底一条 `coalesce` 的方印被底栏横切。

### 本轮修复

- 为 `.doc-selection-wrap` 独立设定 `line-height: 1.35` 并微调 `.doc-selection-dot-anchor` 偏移，使燕子圆点紧贴 `reconcile` 选区右下角外侧，清晰串联「选词 → 圆点 → 浮卡」且零压字。
- 为 `.history-list` 补上 18px 底部柔和淡出过渡；两枚官方 SVG Logo 全量 base64 内嵌。

---

## 正式版原型 · Snapword（`Snapword-Prototype.html`）两轮深度打磨

### Formal Round 1 看图发现与修复

1. **小字红灯与折叠图标轨徽标微调**：左侧栏「展开 `Ctrl+H`」键帽与折叠图标轨徽标/Tooltip 键帽存在 `11px` 字号（低于 12px 底线）；统一升至 `12px`，同时微调 `56px` 图标轨中生词本数字徽标偏移（`top: 1px; right: 1px`），使其清晰错开书签图标肩部。
2. **居中 `840×540` 历史检索弹窗与生词本滚动边缘**：历史弹窗左栏列表与右栏预览区底部硬裁切，生词本中间词条列底部 `orchestration` 被硬切；微调历史右栏内边距与间距使首条命中义项自然露头，并为四处滚动列统一补齐 20px 底部平滑渐变淡出遮罩。
3. **更新窗口标题模板味消除**：将「发现新版本 v1.1.0」中单给版本号换色的写法改为独立胶囊徽标 `<span class="pill accent tabular">v1.1.0</span>`。

### Formal Round 2 复检与单文件打包结论

- 复检覆盖全部 7 个关键视态（主窗口翻译页、56px 折叠图标轨、840×540 历史检索弹窗、生词本页、无双侧栏设置的统一侧栏、第二屏划词与 440×320 浮卡、第三屏 700×460 更新窗口）。
- 全站 `smallCount = 0`、`brokenImgs = 0`、`overflowX = false`、`errors = []`。
- 官方高精度 `logo.svg`（2 处）与精简 `logo-compact.svg`（3 处）已全量 base64 内嵌为可断网直开的独立单文件 HTML。

---

## 正式版原型 · VSCode 式统一命令面板升级（`Snapword-Prototype.html`）

> 日期：2026-12-05 · 背景：用户拍板参考 VSCode `Ctrl+Shift+P`，在方案二统一浮层基础上把命令与设置全部收进命令面板，默认作用域改为搜翻译历史。

### 交互变更要点

- `Ctrl+K` / `Ctrl+H` / 点 Header 搜索条 → 打开统一浮层，默认停在「翻译历史」作用域（12 条分组列表 + 类型筛选 + 500 条统计 + 清空历史）。
- 输入 `>` 或按 `Ctrl+Shift+P` → 切入「命令与设置」作用域：主页面 / 快捷动作 / 实时开关 / 设置分组 四组，支持模糊搜索；实时开关（开机自启、托盘常驻、划词开关、全局热键）行内直接翻转且**浮层保持打开**（返回 `keep-open`），同步 Toast 反馈。
- 输入 `#` → 「生词本」作用域（14 词条 + 标签/语境释义）。
- `Tab` 在三作用域间循环；`Enter` 按作用域执行（历史载入主画布 / 命令执行或跳转 / 生词直达生词本）；页脚键帽提示随作用域联动（如「Enter 载入主画布」↔「Enter 执行命令」）。
- 移除旧版独立 `840×540` 历史弹窗与「全部」作用域，全软件只保留一套 `600px` 单栏浮层。

### Round 1 看图发现与修复

1. **页脚键帽提示行溢出**：六组键帽 `gap:16px` + `flex-wrap:wrap` 在 600px 宽下换行；收紧为 `gap:10px` + `nowrap`，文案精简（「命令与设置」→「命令」、「切换作用域」→「切换」）。
2. **历史占位文案缺少前缀教学**：默认占位补上「（> 命令与设置，# 生词本）」引导，对齐 VSCode quick open 的可发现性。
3. **更新窗口演示更新日志陈旧**：同步为命令面板新交互描述；底部状态栏快捷键条同步为 `Ctrl+K 翻译历史 / Ctrl+Shift+P 命令与设置`。

### 自动化验证（Node Playwright 1440×900，脚本 `verify-cmdpalette.mjs`）

- `Ctrl+K` 默认历史作用域 ✓、`>` 前缀切命令作用域（4 组 16 行含 4 实时开关）✓、`#` 切生词本（14 行）✓、`Ctrl+Shift+P` 直达命令作用域并预填 `>` ✓、`Tab` 循环 vocab→history ✓。
- 实时开关 `Enter` 翻转（autostart true→false）且浮层保持打开 + Toast ✓；命令搜索「托盘」命中 3 行 ✓；「术语」命令 Enter 跳转设置页术语表并关浮层 ✓；历史行 Enter 载入 `h-2` 并关浮层 ✓。
- 全站 `errors=[]`、`brokenImgs=0`、`smallCount=0`、页脚无溢出。截图：`polish/shot-cmd-1` 至 `shot-cmd-6`。

## 正式版原型 · 三项打磨（快捷键统一 Ctrl+P + 翻译角色入口 + 改词→重译）

> 日期：2026-12-05 · 背景：用户验收命令面板后提出三项打磨：① 打开浮层的快捷键统一为 `Ctrl+P`；② 主窗口补「翻译角色」快捷入口；③ 卡片角色入口从 header 移入「改词」气泡，且「改词」更名「重译」。经 grilling 对齐：`Ctrl+Shift+P` 保留可用但状态栏不打广告；角色 chip 仅对下一次翻译生效；卡片 header 换只读角色徽标；命令面板新增「翻译角色」分组；「重译」词条已入 GLOSSARY.md（Avoid 改词），产品侧改名留作后续工程任务。

### 变更要点

- 快捷键：`Ctrl+K` / `Ctrl+H` 彻底移除；`Ctrl+P` 打开浮层默认「翻译历史」作用域；`Ctrl+Shift+P` 保留为隐藏别名（状态栏只展示 `Ctrl+P`）；Header 搜索条 / 侧栏展开钮 / 图标轨 tooltip / 演示条全部改标 `Ctrl+P`。
- 工作台角色 chip：输入卡顶栏右侧（字符计数左边），初值 = 全局默认角色，下拉含「默认」标记；切换仅对下一次翻译生效（不自动重译、不改全局默认），Toast「已切换工作台角色为「X」，下次翻译生效」。
- 结果区：句子结果 pill 行与单词卡「当前语境释义」徽标显示本次产出角色；历史条目携带 `role` 字段，载入工作台时同步浮卡徽标与原文。
- 卡片：header `fcRoleBar` 三按钮 → 只读徽标 `fcRoleBadge`（title 提示切换走底部「重译」）；底部按钮「改词」→「重译」；重译气泡标题「编辑原文并重译」，内含原文输入 + 角色 chips（打开时按 `state.personas` 动态重建，默认选中当前产出角色）+「重译」按钮，应用后 Toast「已按「X」重译「Y」」。
- 命令面板：新增「翻译角色」分组（介于实时开关与设置分组），每角色一行「切换默认翻译角色 / X」，切换默认 + Toast，不触发重译；新增 `persona` 行图标；演示数据两处「原地改词」文案同步替换。

### Round 1 看图与修复

1. **重译气泡角色 chips 与 personas 不一致**（初版硬编码「系统架构」，demo personas 实为 通用技术/前端工程师/分布式系统）→ 打开气泡时按 `state.personas` 动态渲染。
2. **composer-top 三子元素被 space-between 挤散** → 角色 chip 与字符计数包成右侧一组。
3. **executeTranslation 单词路径未同步 `fcWord`/`fcRole`** → 翻译完成后浮卡徽标随产出角色更新。
4. 命令面板行右侧组名 badge 与组标题重复——与全面板既有设计语言一致（主页面/快捷动作组同样如此），「当前默认」行有信息增量，保留不动。

### 自动化验证（Node Playwright 1440×900，脚本 `scripts/verify-polish3.mjs`）

- 角色 chip 存在且初值=默认角色 ✓；下拉 3 项含「默认」标记 ✓；选择后 chip 更新 + Toast ✓。
- `Ctrl+P` 开浮层停历史作用域 ✓；`Ctrl+K` / `Ctrl+H` 无任何反应 ✓；`Ctrl+Shift+P` 直达命令作用域 ✓。
- 命令面板「翻译角色」组 3 行 + 设置入口 ✓；面板切换默认角色 Toast「已将默认翻译角色切换为「分布式系统」，下次翻译生效」且不动工作台 chip ✓。
- 浮卡只读徽标 ✓；重译气泡动态 chips（3 项、当前角色选中）✓；按「分布式系统」重译后徽标更新 + Toast ✓。
- 状态栏（`.app-footer-strip`）无 `Ctrl+Shift+P` / `Ctrl+K` / `Ctrl+H`，仅 `Ctrl+P` 等五项 ✓。
- 全站 `console errors=0`、`brokenImgs=0`、`smallCount=0`。截图：`polish/polish3-composer-role-chip` `polish3-role-dropdown` `polish3-ctrlp-history` `polish3-cmd-roles` `polish3-retranslate-popover`。

## Polish Round 4 — 重译气泡布局 + 浮卡入口去重（方案 B 定稿）

用户反馈：重译气泡竖排布局不好；footer「在主窗口展开」与 header 重复；header「在主窗口打开」icon 用了分享样式（external-link）。

探索：retranslate-explore/ 下做 A（紧凑两行，chips 平铺）与 B（单行+角色链接）两版对比。用户指出角色是开放集合不止 3 个 → A 的平铺会撑爆气泡；纯 B 的循环点击在角色多时退化 → 升级为下拉菜单（向上弹、当前角色 ✓ 高亮、max-height 168px 内滚动、气泡本体恒 85px）。用户确认方案 B。

合入正式原型（Snapword-Prototype.html）：

- 重译气泡：单行（输入框+重译按钮同行）+「角色：X ▾」下拉菜单，砍标题行（placeholder 已表达）
- footer「在主窗口展开」按钮及其 JS 绑定移除（header 已有）
- header「在主窗口打开」icon：external-link → maximize-2（双对角箭头展开）
- GLOSSARY.md「重译」词条维持（Round 3 已定调）

验证（1440×900）：0 console 错误、0 裂图、0 处 <12px；Ctrl+P 开浮层 ✓、Ctrl+K/H 无响应 ✓；气泡下拉选「分布式系统」→ 重译 → 卡片徽标更新 ✓。备份：Snapword-Prototype.bak.html。

## Polish Round 5 — 配色定版「燕子编辑部 · 纸感版 v3」

用户反馈链：暖棕三版被否（「颜色比较脏，没有一开始薄荷绿的清新」）→ 用户拍板不要绿色、参考最初墨绿版结构换暖色系 → 逐步收敛：accent 减量两轮（焦点环/场景条圆点降中性墨；开关/radio/进度/命令面板按用户要求回滚 accent）→ 用户指出 accent **衍生色块**（accent-soft 底）也脏 → 变量级中性化。

### 定稿色板（燕子编辑部 v3）

- 表面：stage `#E7E5DF` / shell `#F7F7F4` / canvas `#FCFCFA` + SVG 噪点纸感
- 墨：primary `#141413` / secondary `#57534E` / muted `#8A857E`
- accent 棕 `#7D553B`（hover `#66432D`）——只用于：翻译主按钮（全界面唯一实心）、语境义 3px 左刻线、划词圆点、开关/radio/进度条、各选中态深棕字
- accent-soft `#F3F2EE` / accent-border `#E6E4DF`（**中性灰**，非棕）；mark 高亮中性化（`#ECEAE4` 底 + 墨字）
- 功能色：星星金 `#C08A1E`、就绪绿 `#3E9B63`、danger `#AB2B3F`
- 焦点环全部中性墨（Q2 定）；撤销横条 rgba(accent,0.16)

### 探索与决策记录（color-explore/）

- gen-opts11/12/13.mjs：纸感版三迭代；A/B 主按钮对比（用户未直接选，v3 变量中性化后按 B 逻辑保留实心）
- 用户关键表态：「不要绿色」「颜色比较脏」「accent 衍生色块也要减量」——已记入品味档案

### 验证（Node Playwright 1440×900）

- 0 console 错误、0 裂图、0 处 <12px 字号 ✓
- nav 选中 = 中性底 rgb(243,242,238) + 深棕字 ✓；语境义刻线 rgb(125,85,59) ✓
- 截图：color-explore/shot-final-main.png 等
