# DESIGN.md — renderer 视觉与交互体验规范

AI 在 renderer 写样式与实现界面的执行层单一事实源。**颜色值不在这里硬编码复制**：唯一来源是 `paseo-antd-themes` 的两套 ThemeConfig（Claude Light / Paseo Dark），经 `src/styles/antd-theme.ts` 的槽位注入后由 cssVar 暴露为 `--ant-*`。

## 0. 基线与品牌基因

- **主题与品牌**：`Claude Light`（暖奶油纸感底 `#F0EDE2` + 纸白卡片 `#FFFFFF` / `#F5F4EC` + 赤陶主色 `#BA5B37`）× `Paseo Dark`（深青绿底 `#181B1A` + 层级面板 `#1E2120` / `#272A29` + 翡翠主色 `#20744A` / 高亮 `#7ccba0`），主按钮文字在双主题下均保持高对比度纯白 `#FFFFFF`。
- **品牌图标资产**：统一采用燕子 Swallow Logo 套件（`src/assets/logo.svg`、`src/assets/logo-compact.svg`、`public/favicon.svg`、`build/resources/icon.ico`）。
- **组件底座**：antd v6 + Tailwind v4 语义类；保留 `paseo` 色彩与表面体系，**主窗口与划词卡片结构不局限于 antd 默认后台卡片堆叠**，按本文件 §4–§7 的桌面级 Bento 与浮层交互形态落地（通过 `extendTheme` 与 `@layer components / utilities` 定制）。
- **对比度约定（2026-10-29 决策）**：不承诺 WCAG 2.2 AA，不为对比度改品牌主色；已知例外见 §9。

## 1. 五条工程纪律

1. **禁硬编码**：tsx 内颜色只用 `var(--color-*)` / Tailwind 语义类；字号不进任意值；间距走 4px 阶。
2. **层级秩序**：`index.css` 首行 `@layer theme, base, antd, components, utilities`，`AppProviders` 用 `<StyleProvider layer>` 收 antd 样式。覆盖只看层：utilities 压 antd；自有组件类进 `components`；**不写层外裸样式**。唯一豁免：`tokens.css` 的 `:root` 平台原语令牌（color-scheme / 滚动条 / 语法高亮——无 antd 对应物）。
3. **改品牌 = 改主题槽位**：paseo 的 ThemeConfig（或包的 `extendTheme`）→ `PaseoThemeProvider` + `cssVar: { key: 'css-var-app' }` → antd 注入 `--ant-*`；`index.css` 的 `:root` 再映射成项目语义 `--color-*`。
4. **antd 组件样式只经 `antd-theme.ts` / `ConfigProvider`**：不在业务组件里写 `:global` 或零散覆写 `.ant-*` 内部类；需要固定形态时封装组件（见 §7 recipes）。
5. **深浅色**：`applyColorScheme()` 统一切换 `data-theme` 与 `css-var-app` 作用域类；`PaseoThemeProvider` 按 `resolvedTheme` 选槽位。组件内不读 `prefers-color-scheme`。

## 2. 十二个系统（含 16 / 10 / 6 强卡片圆角体系）

| 系统             | 取值                                                                                                                                                       | 规则                                                       |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| font-size        | 12 / 14 / 16 / 24 / 36（`text-xs/sm/base/2xl/4xl`）                                                                                                        | 禁止 `text-[Npx]`；UI 最小 12px                            |
| font-weight      | 400 / 500 / 600                                                                                                                                            | 700 只出现在词头或 antd 组件内部；正文不加粗               |
| line-height      | 默认；标题 `leading-tight`；长文/代码 `leading-relaxed`                                                                                                    | 不逐处手调                                                 |
| color            | 文字三档 + 语义四色（§3）                                                                                                                                  | 语义色不做正文前景                                         |
| margin / padding | Tailwind 4px 阶（主 Bento 区块间距 `14–16px`）                                                                                                             | 组间距 > 组内距                                            |
| width            | 主窗口自适应容器；卡片固定 `400×280` DIPs                                                                                                                  | 同页不混用两种内容列宽                                     |
| height           | 控件 32（SM）/ 40；主窗口顶栏 `48px` · 底栏 `28px`；卡片顶栏 `32px` · 底栏 `36px`                                                                          | 行内等高由 flex / Bento 栅格承担；同排控件统一 `size` 档位 |
| box-shadow       | 浅色使用 `--shadow-raised` / `--shadow-overlay` 轻漫射纸卡投影；深色零投影，靠表面亮度阶差分层                                                             | 禁止 `color-mix(text-primary)` 造白光晕；hover 不削弱描边  |
| border-radius    | `16`（主 Bento / 命令面板）/ `12`（弹出气泡）/ `10`（内嵌控件、语境高亮）/ `6`（小徽标、键帽、代码胶囊）/ `8`（Win11 原生 `400×280` 外框）/ `full`（圆点） | 内层半径 ≤ 外层 − padding；遵循 `16 / 10 / 6` 温润卡片阶梯 |
| border-width     | 统一 1px                                                                                                                                                   | 更弱的分隔用透明度（`/40`、`/60`）或 `--color-split`       |
| opacity          | 表面/描边只用 10/20/30/40/60/80                                                                                                                            | 文字不用 alpha 造灰，取三档文字色                          |
| z-index          | 30（sticky header）/ 50（overlay / 弹出气泡 / 命令面板）                                                                                                   | 新增层级先登记，禁止 9999                                  |

### 文案与膨胀

界面文案按 [国际化规范](../AGENTS.md)（§6）的四条原则与长度预算写；布局侧守四条：

1. 不给文本容器写死宽度（`w-[...]`、`w-16` 只用于图标/圆点/Logo），按钮靠 `px` 与内容撑开。
2. 截断必须有兜底：文本一律单行 `truncate`（或 `line-clamp-*`），**仅在实际被截断时**用 `Tooltip` / 原生 `title` 显示全文；不靠放开换行把内容顶成两行（会破坏卡片头高度节奏）。
3. `justify-between` 行允许换行（`flex-wrap` + `gap-y`），不靠挤压文本维持单行。
4. 长 token（路径、型号、URL）必须有 `break-words` 或 `break-all`；诊断输出优先 `statusBoxClass({ breakAll: true })`。

## 3. 颜色与文字

- 三档文字：`text-foreground`（主）/ `text-foreground-secondary`（辅助）/ `text-foreground-muted`（仅 placeholder、disabled；**非文本次要图标**属 §9 已知例外，如头部工具条的静音图标按钮）。
- 主色实心块上的文字用 `text-on-primary`（antd `colorTextLightSolid`，双主题均保证白字清晰可读），不写 `text-white`。
- 颜色链路：`--ant-*`（antd cssVar，作用域 `.css-var-app` 必须挂在 `<html>`）→ `--color-*`（项目语义，`index.css` 的 `:root`）→ Tailwind 类。组件只消费最后一层。
- React 渲染前的窗口画布由原生 `BrowserWindow.backgroundColor` 独家承担（窗口创建链 `resolveNativeTheme` 解析，与 WCO overlay 同源同时点）；renderer 的 `html, body` 恒透明叠于其上，首帧 `data-theme` 由主进程经 URL query 显式传入。React 根必须不透明满幅，否则切换主题后原生底色会从缝隙透出。
- 语义色（success / warning / danger / primary）**只做图标、圆点、描边、表面**；承载信息的彩色文字必须用 `text-primary-text`（`--ant-color-primary-text`，禁止用 `text-primary` 写小号正文，否则深色仅 2.4–2.8:1）；其余文字用中性色。
- 语义状态用 `StatusTag`（§7）。antd 的 `Tag color="warning|success|error"` 文字色是基色，浅色下 1.83–3.68:1，禁止承载信息。
- 代码文字、音标、键帽与数字统计用 `font-mono` + `tabular-nums`。

## 4. 三窗口定稿形态与布局架构

### 4.1 主窗口（方案 C · Raycast / Spotlight 命令驱动 Bento 壳）

- **去侧栏化**：不设左侧常驻侧边栏；顶部为 `46–48px` 一体化标题栏（燕子 Logo + 分段导航 `翻译 | 历史 | 生词本 | 设置` + 居中可点击 `Ctrl+K` 命令面板触发条 + Windows 11 原生 WCO 控制区），彻底移除模板副标题。
- **底部快捷键状态栏**：固定 `28px` 极简提示条，标示 `Ctrl+K 命令面板` · `Ctrl+↵ 立即翻译` · `Alt+W 全局划词`。
- **强卡片 Bento 布局（`16px` 圆角 + `14px` 呼吸缝）**：
  - **翻译页**：非对称 **`40% / 60%` Bento 分栏**。左栏上置源文本输入卡（模式分段、`+ 上下文语境` 折叠、主按钮 `翻译 Ctrl+↵`）+ 下置「最近 5 条会话」速览卡；右栏全高结果舞台（单词展示词头/音标/语境高亮块/义项，句子展示流式译文与代码保护胶囊，底栏提供 `↗ 悬浮卡片预览`）。
  - **历史页**：左列表 + 右详情（Master-Detail）双 Bento 卡；顶部用安静的单行内联提示替代重型大 `Alert` 横幅。
  - **生词本页**：标签筛选 + 左列表 + 右详情 Master-Detail；保留 5 秒软删除撤销条。
  - **设置页**：按功能分组的 `16px` Bento 卡片；在「取词与圆点外观」组内提供 **`圆点内显示 Logo 微标`** 与 **`圆点反色模式`** 开关及实时迷你圆点预览。
- **`Ctrl+K` 命令面板**：`16px` 圆角浮层，支持快速跳页、切换主题与直达生词词条。

### 4.2 划词翻译卡片（`400×280` 固定视口 · 方案 3 改进版）

- **物理边界**：严格保持 `400 × 280` DIPs 单一固定视口、Win11 原生无边框 DWM 8px 外圆角与系统投影；流式期间零 `card:resize` 重排，自由拖拽无松手回弹。
- **顶栏与底栏减负**：顶栏压至 **`32px`**（拖拽握把 + 模式胶囊 + Pin / 在主窗口展开 / 关闭 3 个静默图标）；底栏 **`36px`**（对齐 4px 栅格），常驻动作严格收敛至 ≤ 4 个（`✎ 改词`、`复制`、单词模式 `收藏`、`↗ 展开`）。
- **取消常驻顶部输入框，改为底部按需改词气泡**：卡片默认不占用顶部空间放编辑框；单词模式直接去掉冗余原文框（原句融进「本句含义」高亮块），句子模式保留单行可折叠原文条。当用户点击底栏 **`✎ 改词`** 时，在卡片靠下位置（底栏上方）向上气泡弹出 `12px` 圆角编辑框（含单行输入与 `↵ 重译` 主按钮，`Enter` 原地重译并收起，`Esc` 或点击气泡外部关闭）。
- **Detach-to-Pin（拖拽即防误关）**：用户抓着顶栏将卡片拖离原位超过 `6px` 时，自动开启防误关状态并点亮图钉，卡内顶部弹出轻提示「已拖离原位 · 自动 Pin 防误关」；点击外部不再误关（切换应用仍关闭）。
- **长文溢出与边界态**：正文视口超出 `208px` 时内部平滑滚动，底部自动出现 `24px` 渐变淡出遮罩并把底栏 `↗ 展开` 提升为主色按钮；长文分段保留卡内 30% 确认遮罩；所有错误态必须提供 `复制原文` 兜底。

### 4.3 划词悬浮圆点（`20px` 纯圆 · `48×48` 物理热区）

- **默认形态**：视觉直径 **`20 × 20 px`** 立体纯圆（`18px` 品牌色填充 + `1px` 亮色细描边 + 轻中性投影），居中绘制在 **`48 × 48 px`** Win32 透明分层热区窗口内（`native/dot-window`）；默认无内置图标、无主题色外圈光晕。
- **用户可配项**：开放 **`显示 Logo`**（居中叠放极简微标）与 **`反色`**（高对比容器底 + 品牌色描边与微标）两个独立开关，与设置页同步。

## 5. 动效规范（4 拍微动效基线）

所有交互动效压在 `50–200ms`，克制跟手，**严禁**：骨架屏 shimmer、超过 `300ms` 的动画、弹跳曲线（bounce）、持续呼吸装饰动画。

| 环节          | 时长        | 曲线 / 缓动                       | 视觉属性变化                                                                                           |
| ------------- | ----------- | --------------------------------- | ------------------------------------------------------------------------------------------------------ |
| **圆点出现**  | `90ms`      | `ease-out`                        | `opacity 0→1`，`translateY(+3px→0) scale(0.72→1)`                                                      |
| **圆点悬停**  | `100ms`     | `ease-out`                        | **干净中性抬升**：`translateY(-0.5px) scale(1.08)` + 中性投影加深 + 轻微提亮；**严禁出现主题色光晕环** |
| **圆点按下**  | `50ms`      | `linear`                          | `scale(0.92)`，即时微动开关反馈                                                                        |
| **圆点消失**  | `70ms`      | `ease-in`                         | `opacity 1→0`，`scale(1→0.78)`                                                                         |
| **卡片出现**  | `150ms`     | `cubic-bezier(0.2, 0.85, 0.2, 1)` | `opacity 0→1`，`translateY(+4px→0) scale(0.95→1)`                                                      |
| **卡片关闭**  | `80ms`      | `ease-in`                         | `opacity 1→0`，`scale(1→0.98)`                                                                         |
| **骨架→内容** | `120ms`     | `ease-out`                        | 仅 `opacity` 交叉淡入，无位移动画                                                                      |
| **改词气泡**  | `120ms`     | `cubic-bezier(0.2, 0.85, 0.2, 1)` | 从底栏上方 `translateY(+6px→0) scale(0.97→1)` 弹出                                                     |
| **常规控件**  | `140–180ms` | `ease`                            | 仅过渡具体属性（`colors` / `box-shadow` / `opacity`），禁止 `transition-all`                           |

豁免项：主窗口启动壳 Swallow Logo 入场（实现位于 `entries/home/index.html` 内联 HTML，品牌启动时刻）。

## 6. 内容列与滚动模型（触发式切换）

基线仍是页面滚动（`entries/home/App.tsx` 的 `<main>` 用 `overflow-hidden` 钳制，内层 `div` 承担唯一的 `overflow-y-auto` + 卡片流）。**当某个 feature 引入长列表 / 表格 / 虚拟化数据区（预期内容高度超过视口）时**，该 feature 切换为数据区滚动模型：

高度链纪律（从 `main` 容器到数据区的每个 flex 祖先）：

1. 每个允许子元素收缩的 flex 祖先必须 `min-h-0`。**`flex-1` 不带 `min-h-0` 是不够的**——默认的 intrinsic 最小高度会让内容把页面撑开，这是此模型最常见的失效方式。
2. 链上**恰好一个** `overflow-auto`：最内层数据区。需要钳制的祖先用 `overflow-hidden`；禁止出现两个竞争滚动区。
3. 非滚动区（表头、过滤器、摘要、footer）一律 `shrink-0`。
4. sticky 表头是滚动区的**第一个子元素**（`sticky top-0` 才能解析到正确的滚动容器），且必须有不透明背景 + `border-b` + 已登记的 z-index（沿用 §2 的 30/50 登记制，禁止新造层级）。

人工验证清单（改完面板必查）：

- 页面无文档级滚动条，只有数据区滚动；
- 短视口（约 600px 高）下表头与 footer 仍可见可用；
- sticky 表头滚动时内容不从其下方透出。

结构示意（类名为本文已登记的 Tailwind 语义类与 4px 阶间距）：

```tsx
function DeviceList({ items }: { items: Item[] }) {
  // 链上唯一的滚动者：数据区
  return (
    <div className="max-h-80 overflow-y-auto flex flex-col gap-2.5">
      {items.map((item) => (
        <div key={item.id} className="flex items-center justify-between gap-3">
          {/* 可收缩文本列：必须 min-w-0，否则 truncate 失效 */}
          <div className="min-w-0">
            <div className="truncate">{item.name}</div>
          </div>
          {/* 非滚动侧内容：不参与收缩 */}
          <div className="shrink-0">{item.meta}</div>
        </div>
      ))}
    </div>
  );
}
```

## 7. 组件 recipes

### 卡片：`AppCard` / Bento 容器

- 主窗口业务区块优先采用 `16px` 圆角强纸感 Bento 容器（`bg-background-container` / `bg-background-elevated` + `border-border`），浅色下配合 `--shadow-raised` / `--shadow-overlay` 轻漫射投影，深色下零投影、hover 仅通过高亮描边/表面亮度阶差分层；不再嵌套多层大卡片。
- 卡片只有一个内容块时，给它 `flex-1`（body 已是 flex column），避免行内等高留下空白。
- 卡内凹槽用 `bg-background-sunken`；浮起气泡与命令面板用 `bg-background-elevated`。

### 状态标签：`StatusTag`

```tsx
<StatusTag tone="warning">延迟稍高</StatusTag>;
```

中性文字 + 6px 语义色圆点；颜色只是辅助，文字本身能读。

### 截断文本：`EllipsisText`

- 单行省略一律用它，不手写原生 `title`：只有真正溢出时才弹 antd Tooltip。
- 作为 flex 子项时组件自带 `min-w-0`（否则省略由外层容器裁出，自身检测不到溢出）。
- 多行截断仍用 `line-clamp-*`，不在本组件职责内。

### 表单行

- 标签 12px `text-foreground-secondary`；主窗口控件高度 32（small）或 40（middle），划词卡片紧凑动作按钮 28（`h-7`）；行内 `gap-1.5`。
- 开关/下拉与说明同排时，说明用 12px secondary，不抢标签权重。

### 诊断输出

- 统一 `statusBoxClass()`（`lib/classNames.ts`）：凹槽底 + 1px 描边 + 等宽字 + `select-text`。
- 系统信息、VID/PID、日志路径、错误原文必须可选中复制。

### 只读数值读数

百分比、字节数、速率这类**状态数据**不得借用按钮承载（尤其不得用 `disabled` 按钮：antd 会把文字压到 25% 黑，实测 1.81:1，读数看不清）：

```tsx
<span className="inline-flex h-7 items-center gap-1.5 rounded-md bg-background-sunken px-2 font-mono text-xs tabular-nums text-foreground">
  42%
</span>;
```

占位与动作按钮同高同位置（版式不跳），但不可点击、不参与按钮色板。只有**可点的东西**才长成按钮。

### 分区手段：色带 / 卡片 / 间距

三种分区手段各司其职，同一屏不混用强度：

| 场景                     | 手段 | 实现                                               |
| ------------------------ | ---- | -------------------------------------------------- |
| 窗口固定头尾（不随滚动） | 色带 | `bg-background-sunken` + `border-border/60` 发丝线 |
| 滚动区里的内容块         | 卡片 | `AppCard`：白底 + 弱描边 + 投影                    |
| 同组元素之间             | 间距 | 遵循 §2「组间距 > 组内距」                         |

禁止用默认 `border-border`（1px 实心灰）切分区：它比卡片描边重一档，会把标题栏之类的固定区永久顶到最前面。

### 窗口头部工具条 / 溢出菜单

无边框窗口右上角的悬浮工具条（如更新窗口的「更多 + 关闭」）：

- 图标按钮用 antd `Button type="text" size="small" icon={<X/>}`，尺寸 `h-8 w-8`，
  默认色 `text-foreground-muted`、hover 升到 `text-foreground`（§9 例外允许 muted 用于非文本图标）。
- 容器加 `.no-drag`，否则按钮落在窗口拖拽区内点不动。
- 溢层菜单（`Dropdown` / `Popover` / `Tooltip`）把 `no-drag` 挂 **popup 根节点**
  （`rootClassName="no-drag"`），规则与踩坑记录见 `AGENTS.md` §5.3。
- 布尔型偏好放进菜单时：**勾选态自己表达**。antd v6（`@rc-component/menu`）的 `selectedKeys`
  只给 `<li>` 加类名，既不画勾也不产出 `aria-checked`，所以视觉用勾号图标（`aria-hidden`）、
  状态用 `sr-only` 文本（`已开启` / `已关闭`）——只靠图标或颜色则读屏与色觉障碍用户都无法感知。
- 危险/有副作用的关闭动作要二次确认时用 `App.useApp().modal.confirm`，文案只承诺确定会发生的后果
  （如「下载不会被取消」），不承诺取决于用户配置的行为（如「一定在后台继续」）。

### 空态 / 加载 / 错误

- 内容依赖视图必须有空态；不能用禁用控件假装空态。
- **状态块空态去卡化**：窗口里既没有进度卡也没有日志卡时（更新窗口的「检查中 / 已是最新」），状态块是**整窗内容**，用居中的无框 hero：容器 `section` 用 `my-auto flex flex-col items-center`（`my-auto` 吸收剩余高度，内容超高时归零不裁顶），内部竖排「标签（`text-xs` 次要色）→ 结论（`text-2xl`）→ 说明（`text-sm` 次要色，`max-w-sm`）→ 动作按钮独立成行居中」；一旦有卡片就回到左对齐行式排布。判据是 `updater/status-mapping.ts` 的 `showsCompactStatus`。
- **滚动只能有一层**：卡片跟着内容长，不要给日志卡之类的内容卡加 `flex-1` + 卡内 `overflow-y-auto` —— 那会与内容区的滚动竞争（§4「链上恰好一个 `overflow-auto`」），而且内容会在卡的下沿被横切成半个字。
- **日志卡只出现在放得下的状态**：`showsChangelog` 只在 `available / downloaded / cancelled` 为真。`downloading` 有进度卡、`error` 有警示卡，剩余高度不足；此时宁可整卡不渲染，剩余空白交给间距吸收。
- 空态里进行中只留 spinner，不摆 disabled 的 loading 按钮；无字 spinner 下方补一行 `text-xs` 预期时长（「通常几秒内完成」）。
- 首次加载用静态 `Skeleton`（禁止 shimmer）；异步动作的进行中用按钮 `loading`，不整卡 Spin。
- 错误用语义结论 + 可恢复主动作，卡片内任何错误态保留「复制原文」兜底。

## 8. 动作层级

- 每屏/每张卡最多一个 `type="primary"`（浅色 `#BA5B37` 配白字、深色 `#20744A` 配白字）；刷新、导出、打开目录类工具动作一律 default。
- 破坏性动作不因“危险”就变主色；危险靠描边 danger + 文案与二次确认（或 5 秒撤销条）表达。
- 一屏 primary 目标 ≤3；新增 primary 前先问“它是不是这张卡唯一该做的事”。

## 9. 可访问性基线（不承诺 AA）

- UI 文字 ≥12px；项目自有正文/数据文字 ≥4.5:1（当前均满足）。
- 已知例外（记录在案，不作为缺陷上报）：
  - 主按钮白字 / 浅色主色链接 4.10:1；
  - 暗色主色链接 3.55:1；
  - `colorTextTertiary` 3.36:1（仅限 placeholder / disabled / 非文本次要图标）；
- 自定义可点元素必须有 `focus-visible` 焦点环（2px + offset）；禁止 `focus:outline-none` 无替代。
- 纯图标按钮必须有 `aria-label`，文案走 `t` 宏，不硬编码英文。

## 10. 提交前清单

1. `pnpm typecheck`、`pnpm lint`、`pnpm test`、`pnpm verify:prebuild` 全绿。
2. 无 `text-[Npx]`、无 tsx 内 hex 颜色、无未定义语义类（`verify:prebuild` 会拦前两项）。
3. 浅/深各看一眼：文字可读、主按钮白字清晰、卡片无空洞、hover 不削弱描边。
4. 新组件先查 `components/ui`（`AppCard` / `StatusTag` / `CardTitle` / `CodeHighlight` / `EllipsisText`）再动手。
5. 颜色链路改动后确认 `<html>` 有 `css-var-app` 类且 `--color-primary` 非空（e2e `titlebar.spec` 的主题切换用例已断言）。
6. 改文案后跑 `pnpm i18n:extract` + `pnpm i18n:check`；英文按长度预算自查，并在中英两种语言下各看一眼标题是否被截断。

## 指针

- 品牌色唯一真源：`paseo-antd-themes` 的 ThemeConfig（槽位见 `src/styles/antd-theme.ts`）。
- cssVar 作用域类：同文件的 `CSS_VAR_KEY`；`applyColorScheme()` 负责挂到 `<html>`。
- 设计令牌与主题实现：见本文件与 `src/styles/antd-theme.ts`。
- 品牌定制（换 logo / 主色 / 应用名）：见 [配置项归属](../../../CONTRIBUTING.md) §三「配置与依赖归属」。
