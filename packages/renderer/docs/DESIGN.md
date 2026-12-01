# DESIGN.md — renderer 视觉规范

AI 在 renderer 写样式的执行层规范。**颜色值不在这里复制**：唯一来源是 `paseo-antd-themes` 的两套 ThemeConfig（Claude Light / Paseo Dark），经 `src/styles/antd-theme.ts` 的槽位注入后由 cssVar 暴露为 `--ant-*`。

## 0. 基线

- 组件库：antd v6 官方默认算法；布局壳：Tailwind v4 语义类。
- 视觉基线 = antd 默认。偏离 antd 的地方必须在本文件登记，不允许“顺手改一下”。
- 2026-10-29 决策：**不承诺 WCAG 2.2 AA**，不为对比度改品牌主色；已知例外见 §7。

## 1. 五条纪律

1. **禁硬编码**：颜色只用 `var(--color-*)` / Tailwind 语义类；字号不进任意值；间距走 4px 阶。
2. **层级秩序**：`index.css` 首行 `@layer theme, base, antd, components, utilities`，`AppProviders` 用 `<StyleProvider layer>` 收 antd 样式。覆盖只看层：utilities 压 antd；自有组件类进 `components`；**不写层外裸样式**。唯一豁免：`tokens.css` 的 `:root` 平台原语令牌（color-scheme / 滚动条 / 语法高亮——无 antd 对应物）。
3. **改品牌 = 改主题槽位**：paseo 的 ThemeConfig（或包的 `extendTheme`）→ `PaseoThemeProvider` + `cssVar: { key: 'css-var-app' }` → antd 注入 `--ant-*`；`index.css` 的 `:root` 再映射成项目语义 `--color-*`。
4. **antd 组件样式只经 `antd-theme.ts` / `ConfigProvider`**：不在组件里写 `:global`、不覆盖 `.ant-*` 内部类；需要固定形态时封装组件（见 §5 recipes）。
5. **深浅色**：`applyColorScheme()` 统一切换 `data-theme` 与 `css-var-app` 作用域类；`PaseoThemeProvider` 按 `resolvedTheme` 选槽位。组件内不读 `prefers-color-scheme`。

## 2. 十二个系统

| 系统             | 取值                                                    | 规则                                              |
| ---------------- | ------------------------------------------------------- | ------------------------------------------------- |
| font-size        | 12 / 14 / 16 / 24 / 36（`text-xs/sm/base/2xl/4xl`）     | 禁止 `text-[Npx]`；UI 最小 12px                   |
| font-weight      | 400 / 500 / 600                                         | 700 只出现在 antd 组件内部；正文不加粗            |
| line-height      | 默认；标题 `leading-tight`；长文/代码 `leading-relaxed` | 不逐处手调                                        |
| color            | 文字三档 + 语义四色（§3）                               | 语义色不做正文前景                                |
| margin / padding | Tailwind 4px 阶（Tabs 底边对缝允许 `-mb-px`）           | 组间距 > 组内距                                   |
| width            | 看板 `max-w-7xl`；架构 `max-w-5xl`                      | 同页不混用两种内容列宽                            |
| height           | 控件 28（SM）/ 32；卡片随内容                           | 行内等高由 `AppCard` body flex 承担               |
| box-shadow       | `.app-card` 一组三级投影，hover 时加深                  | 不另写自定义阴影                                  |
| border-radius    | 4（logo）/ 6（图标块）/ 8（卡片、面板）/ full（圆点）   | 内层半径 = 外层 − padding                         |
| border-width     | 统一 1px                                                | 更弱的分隔用透明度（`/40`、`/60`），不用更细的 px |
| opacity          | 表面/描边只用 10/20/30/40/60/80                         | 文字不用 alpha 造灰，取三档文字色                 |
| z-index          | 30（sticky header）/ 50（overlay）                      | 新增层级先登记，禁止 9999                         |

### 文案与膨胀

界面文案按 [国际化规范](../AGENTS.md)（§6）的四条原则与长度预算写；布局侧守四条：

1. 不给文本容器写死宽度（`w-[...]`、`w-16` 只用于图标/圆点/Logo），按钮靠 `px` 与内容撑开。
2. 截断必须有兜底：文本一律单行 `truncate`（或 `line-clamp-*`），**仅在实际被截断时**用 `Tooltip` / 原生 `title` 显示全文；不靠放开换行把内容顶成两行（会破坏卡片头高度节奏）。
3. `justify-between` 行允许换行（`flex-wrap` + `gap-y`），不靠挤压文本维持单行。
4. 长 token（路径、型号、URL）必须有 `break-words` 或 `break-all`；诊断输出优先 `statusBoxClass({ breakAll: true })`。

## 3. 颜色与文字

- 三档文字：`text-foreground`（主）/ `text-foreground-secondary`（辅助）/ `text-foreground-muted`（仅 placeholder、disabled；**非文本次要图标**属 §7 已知例外，如头部工具条的静音图标按钮）。
- 主色实心块上的文字用 `text-on-primary`（antd `colorTextLightSolid`），不写 `text-white`。
- 颜色链路：`--ant-*`（antd cssVar，作用域 `.css-var-app` 必须挂在 `<html>`）→ `--color-*`（项目语义，`index.css` 的 `:root`）→ Tailwind 类。组件只消费最后一层。
- React 渲染前的窗口画布由原生 `BrowserWindow.backgroundColor` 独家承担（窗口创建链 `resolveNativeTheme` 解析，与 WCO overlay 同源同时点）；renderer 的 `html, body` 恒透明叠于其上，首帧 `data-theme` 由主进程经 URL query 显式传入。React 根必须不透明满幅，否则切换主题后原生底色会从缝隙透出。
- 语义色（success / warning / danger / primary）**只做图标、圆点、描边、表面**；承载信息的文字用中性色。
- 语义状态用 `StatusTag`（§5）。antd 的 `Tag color="warning|success|error"` 文字色是基色，浅色下 1.83–3.68:1，禁止承载信息。
- 代码文字用 `font-mono`；数字与版本号同理。

## 4. 内容列与滚动模型（触发式切换）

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

## 5. 组件 recipes

### 卡片：`AppCard`

- 一律 `AppCard`，不直接用 antd `Card`，不再引入 `glass-card`。
- 卡片只有一个内容块时，给它 `flex-1`（body 已是 flex column），避免行内等高留下空白。
- 卡片头右侧动作（`extra`）与标题之间由 `AppCard` 统一留 12px，不在各卡片里手写 `ml-*`。
- hover 由 `AppCard` 提供（保持描边颜色、加深投影），组件内不再写 `hover:border-*`。
- 卡内凹槽用 `bg-background-sunken`；页面上的浮起卡片用 `bg-background-elevated`。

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

- 标签 12px `text-foreground-secondary`；控件高度 28（small）；行内 `gap-1.5`。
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
  默认色 `text-foreground-muted`、hover 升到 `text-foreground`（§7 例外允许 muted 用于非文本图标）。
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
- 首次加载用 `Skeleton`；异步动作的进行中用按钮 `loading`，不整卡 Spin。
- 错误用 `Alert` 给语义结论，原始报文降级为 secondary 文案。

## 6. 动作层级

- 每张卡最多一个 `type="primary"`；刷新、导出、打开目录类工具动作一律 default。
- 破坏性动作不因“危险”就变主色；危险靠文案与二次确认表达。
- 一屏 primary 目标 ≤3；新增 primary 前先问“它是不是这张卡唯一该做的事”。

## 7. 可访问性基线（不承诺 AA）

- UI 文字 ≥12px；项目自有正文/数据文字 ≥4.5:1（当前均满足）。
- 已知例外（记录在案，不作为缺陷上报）：
  - 主按钮白字 / 浅色主色链接 4.10:1；
  - 暗色主色链接 3.55:1；
  - `colorTextTertiary` 3.36:1（仅限 placeholder / disabled / 非文本次要图标）；
- 自定义可点元素必须有 `focus-visible` 焦点环（2px + offset）；禁止 `focus:outline-none` 无替代。
- 纯图标按钮必须有 `aria-label`，文案走 `t` 宏，不硬编码英文。

## 8. 动效

- 交互过渡 150–200ms；只过渡具体属性（`transition-colors` / `box-shadow`），禁止 `transition-all`。
- 动效只确认状态变化，不做入场表演。豁免：启动壳 logo 入场（实现位于入口内联 HTML，品牌时刻）。

## 9. 提交前清单

1. `pnpm typecheck`、`pnpm lint`、`pnpm test` 全绿。
2. 无 `text-[Npx]`、无 tsx 内 hex 颜色、无未定义语义类（`verify:prebuild` 会拦前两项）。
3. 浅/深各看一眼：文字可读、卡片无空洞、hover 不削弱描边。
4. 新组件先查 `components/ui`（`AppCard` / `StatusTag` / `CardTitle` / `CodeHighlight` / `EllipsisText`）再动手。
5. 颜色链路改动后确认 `<html>` 有 `css-var-app` 类且 `--color-primary` 非空（e2e `titlebar.spec` 的主题切换用例已断言）。
6. 改文案后跑 `pnpm i18n:extract` + `pnpm i18n:check`；英文按长度预算自查，并在中英两种语言下各看一眼标题是否被截断。

## 指针

- 品牌色唯一真源：`paseo-antd-themes` 的 ThemeConfig（槽位见 `src/styles/antd-theme.ts`）。
- cssVar 作用域类：同文件的 `CSS_VAR_KEY`；`applyColorScheme()` 负责挂到 `<html>`。
- 设计令牌与主题实现：见本文件与 `src/styles/antd-theme.ts`。
- 品牌定制（换 logo / 主色 / 应用名）：见 [配置项归属](../../../CONTRIBUTING.md) §三「配置与依赖归属」。
