# 有道灵动翻译（本地安装版）划词圆点与网页翻译调研

> 调研日期：2026-12-12
> 调研对象：本机已安装的「有道灵动翻译」Chrome 扩展（`manifest_version: 3`，`version: 1.1.20`）
> 路径：`C:\Users\Administrator\AppData\Local\Google\Chrome\User Data\Default\Extensions\jlpcnoohcpfgpbalhlggdhjocgnlgafn\1.1.20_0`
> 方法：只读该目录内产物文件——`manifest.json`、`assets/index.ts-5453c9c6.js`（content script 主逻辑，25,191 行、约 1.1MB）、`assets/userConfig-9311474b.js`（默认配置与样式生成器）、`assets/account-16a22510.js`（站点规则表与队列参数）、`assets/huaciDisabledSites-03baf232.js`、`assets/huaciSiteExclusions-9c40509b.js`、`assets/str.ts-8a16bad1.js`、`src/popup/index.html`、`src/options/index.html`。定位方式：在 `assets/` 内按关键词与类名逐段偏移读取（`hc-` / `yd-` 类名、`getBoundingClientRect`、`selectionchange`、`MutationObserver`、`IntersectionObserver`、`runtime.onMessage` 等）。
> 声明：未登录账号、未发起真实翻译请求、未修改该目录任何文件。本文**只记录从产物中读到的事实与可直接推出的行为**，不评估其实现优劣；凡属推断均显式标注「推断」，凡读到但不确定语义的标注「未确认」。

---

## 1. 结论先行

1. **划词侧是一个 28px 圆形图标 + 420px 卡片的双层结构**，两者都用 `position: fixed`、`z-index: 2147483647`，挂在宿主页 `body` 里的自定义元素 `<yd-mg-huaci id="yd-mg-huaci-host">` 内，组件通过 `defineCustomElement` 编译 → 自带 open shadow root，样式天然隔离。（证据：`assets/index.ts-5453c9c6.js`，常量 `HOST_TAG = "YD-MG-HUACI"` / `HOST_ID$1 = "yd-mg-huaci-host"` / `ICON_SIZE = 28` / `CARD_W = 420` / `CARD_MAX_H = 620` / `GAP = 8`，以及 `HuaciCreator()` 内 `el.style.position = "fixed"`、`zIndex = 2147483647`、`classList.add("notranslate")`）
2. **图标定位只用一个矩形**：`Range.getBoundingClientRect()` 为主，宽高为 0 时退化为 `Range.getClientRects()` 里**最后一个可见矩形**；图标落在「选区左下角再往下 8px」，并 clamp 到视口内 8px 边距。滚动/缩放时**跟随重算**而不是隐藏。（证据：同上，`getSelectionRect()` / `getAnchorFromRect()` / `positionIconByAnchor()`）
3. **触发是「悬停即翻译」**：`onMouseenter` 与 `onClick` 绑同一个 `openIconCard()`，鼠标划过图标就会发请求；没有延迟计时器，也没有二次确认。（证据：模板中 `onMouseenter: withModifiers(onIconHover, ["stop"])`、`onClick: withModifiers(onIconClick, ["stop"])`，两者均调用 `openIconCard()` → `translate()`）
4. **网页翻译是「规则驱动 + 视口懒加载 + 队列限流」的整页方案**：DOM 走 DFS 按 computed `display` 切块，行内元素用 `<b0></b0>` 占位符保护并回填原文标签；译文插入为 `<font class="yd-translate-container">` 兄弟节点，用 `dy-tran-visited` 属性标记已处理；动态内容用 `MutationObserver` + `IntersectionObserver` + 1400ms 兜底重扫。（证据：`handleContainer()` 的 `dfs`、`transformToPrargraph()`、`hanldeInsert()`、`isVisited()/setVisited()`、`createLazyTranslateObserver()`、`scheduleMissedVisibleTextRescan()`）
5. **限流参数是硬编码常量**：`youdao` 通道 `concurrency: 10`、`intervalCap: 10 / 1000ms`、`initTranslationCount: 3000`；`youdaollm` 通道 `concurrency: 7`、`intervalCap: 7 / 1000ms`、`initTranslationCount: 200`；单请求 30s 超时，失败重试次数取 `config.retries`（默认 `2`），退避为 `min(random × 1000 × 2^n, 60000)`。（证据：`assets/account-16a22510.js` 的 `OldQueueSetting`；`assets/index.ts-5453c9c6.js` 的 `queueTranslateJob` / `tanslateSentence` 中 `pTimeout(..., { milliseconds: 1e3 * 30 })`；`assets/userConfig-9311474b.js` 的 `defaultConfig.retries: 2`）
6. **对 Snapword 的直接意义**：这套「圆点 → 卡片」的几何与层级做法可以照搬（数值可改），但**悬停即请求**必须改成点击触发；整页翻译的「规则表 + 占位符 + 视口懒加载 + 队列」是可以独立实现的成熟骨架，而它的多引擎/会员/字幕等分支对 Snapword 是纯负担。

---

## 2. 划词翻译的小圆点

### 2.1 触发条件

| 问题                                        | 产物中的事实                                                                                                                                                                                                                                                                                                                                                                  | 证据                                                                                                                                                                                     |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 监听什么事件                                | `document` 上以捕获阶段注册 `mouseup`、`selectionchange`；另有 `mousedown`（仅用于关闭卡片内的浮层菜单）、`window` 的 `resize` / `scroll`                                                                                                                                                                                                                                     | `assets/index.ts-5453c9c6.js`，`onMounted()` 中 `document.addEventListener("mouseup", handleMouseUp, true)`、`document.addEventListener("selectionchange", handleSelectionChange, true)` |
| 延迟多少                                    | `mouseup` → `requestAnimationFrame` → `scheduleSelectionReady()`（延迟 0）；`selectionchange` → `scheduleSelectionReady(120)`，即 **120ms 去抖**，重复触发会 `clearTimeout`                                                                                                                                                                                                   | 同上，`handleMouseUp()` / `handleSelectionChange()` / `scheduleSelectionReady(delay = 0)`                                                                                                |
| 有无线长度门槛                              | **没有最小/最大字符数判断**；`getSelectionInfo()` 只要求 `sel.toString()` 去零宽字符后 `trim()` 非空                                                                                                                                                                                                                                                                          | 同上，`getSelectionInfo()`：`const text = decodeHtmlEntities(formatSelectedReferences(range, sel.toString()), true).replace(/\u200b/g, "").trim(); if (!text) return null;`              |
| 选区类型                                    | 只取 `getSelection().getRangeAt(0)`，不区分双击词、拖选句、Shift+方向键选区（键盘选区同样会走 `selectionchange` 路径）                                                                                                                                                                                                                                                        | 同上                                                                                                                                                                                     |
| 是否排除 input / textarea / contenteditable | **划词组件内未见任何可编辑元素判断**。同一文件中的「输入框翻译」组件有完整的 `isEditable()`（`INPUT` 的 `text/search/''`、`TEXTAREA`、`role=textbox`、`isContentEditable`），但划词组件的 `handleMouseUp` 没有调用它。（推断：`input`/`textarea` 原生选区不进 `window.getSelection()`，实际不会触发；`contenteditable` 内的选区会触发图标——此为推断，产物中未见显式排除代码） | 同上，`inputTranslatorIcon.ce` 的 `isEditable()` vs `huaciTranslatorIcon.ce` 的 `handleMouseUp()`                                                                                        |
| iframe 内是否生效                           | **生效**，且是每个 frame 各自一份：content script 三段注入中前两段均 `all_frames: true`                                                                                                                                                                                                                                                                                       | `manifest.json` 的 `content_scripts[0]`（`index.ts-loader`，`document_idle`，`all_frames: true`）、`content_scripts[1]`（`str.ts-loader`，`document_start`，`all_frames: true`）         |
| 语言门槛                                    | 有，但只作用于**请求方向**，不阻止图标出现：中文选区走 `reverseFrom/reverseTo` 反向语言对；其它语种用 `franc(text, { minLength: 10 })` 检测，检测结果必须在 `SUPPORTED_HUACI_SOURCE_LANGS = {en, ja, ko, fr, de, ru, pt, es}` 内，否则请求直接返回 `{ type: "unsupported", reason: "该语种不支持翻译" }`                                                                      | 同上，`resolveLanguagePair()` / `SUPPORTED_HUACI_SOURCE_LANGS` / `translate()` 中 `if (!pair) { lookupResult.value = { type: "unsupported", ... } }`                                     |
| 总开关                                      | 需要 `config.huaciTranslate === true` **且**站点未被排除；默认值是 `huaciTranslate: false`（即默认关闭）                                                                                                                                                                                                                                                                      | `assets/userConfig-9311474b.js` `defaultConfig.huaciTranslate: false`；`applyHuaciAvailability()`                                                                                        |
| 交互模式                                    | `config.huaciMode`，默认 `"icon"`；另一值为 `"direct"`（选中即开卡片并直接翻译，不显示图标）                                                                                                                                                                                                                                                                                  | `defaultConfig.huaciMode: "icon"`；`handleSelectionReady()` 中 `if (mode.value === "direct") { openCard(...); translate(); } else { showIcon(info.rect); }`                              |

### 2.2 出现位置与跟随

- **取哪个矩形**：先 `range.getBoundingClientRect()`；若宽高都为 0，则遍历 `range.getClientRects()` 过滤出 `width > 0 || height > 0` 的项，取**最后一个**。（证据：`getSelectionRect()`）
- **锚点换算**：先转成文档坐标 `{ left: rect.left + window.scrollX, bottom: rect.bottom + window.scrollY }`，再在每次定位时减回滚动量——所以滚动时会重算而不是漂移。（证据：`getAnchorFromRect()`、`positionIconByAnchor()`）
- **图标落点**：`left = clamp(anchor.left - scrollX, 8, innerWidth - 28 - 8)`，`top = clamp(anchor.bottom - scrollY + 8, 8, innerHeight - 28 - 8)`。也就是「**选区左下角、下移 8px**」，并且四周至少留 8px 视口边距。（证据：`positionIconByAnchor()`；常量 `GAP = 8`、`ICON_SIZE = 28`）
- **卡片落点**：同样以锚点 `left`、`bottom + 8` 起算，宽度取 `min(420, innerWidth - 16)`，高度取 `min(卡片实际高, getCardMaxHeight())`，再 clamp 到视口 8px 内。（证据：`positionCardByAnchor()`、`syncCardViewportSize()`、`keepCardInViewport()`）
- **跟随策略**：`iconVisible` 时滚动/缩放都重算图标；`cardVisible && cardFollowAnchor` 时同时重算卡片；一旦用户拖动卡片，`cardFollowAnchor = false`，卡片不再跟选区。（证据：`refreshFloatingPosition()`、`handleWindowScroll()`、`handleWindowResize()`、`onDragStart()` 中 `cardFollowAnchor = false`）
- **多行选区**：`getBoundingClientRect()` 返回的是整个 Range 的外接矩形，因此多行选区图标落在**整个选区最底部一行的左端**（推断，来自 Range API 语义 + 上述代码未做 rect 归并）。

### 2.3 视觉

| 项            | 值                                                                                                                                                                                                                                                                                               | 证据                                                                                                                |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| 宿主元素      | `<yd-mg-huaci id="yd-mg-huaci-host" class="notranslate" translate="no">`，`position: fixed`，`z-index: 2147483647`                                                                                                                                                                               | `HuaciCreator()`                                                                                                    |
| Shadow DOM    | 是。`defineCustomElement(Icon)` + 组件 `styles` 数组；Firefox 走 `mountFirefoxContentUi()` 里手工 `host.attachShadow({ mode: "open" })` 并注入 `<style>`                                                                                                                                         | `_export_sfc(_sfc_main$2, [["styles", [_style_0$2]]])`、`mountFirefoxContentUi()`                                   |
| 根容器        | `.hc-root`，`direction: ltr`，字体 `-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif`                                                                                                                                                                 | `_style_0$2`                                                                                                        |
| 图标按钮      | `.hc-icon-btn`：`28 × 28`、`background: #fff`、`border-radius: 50%`、`box-shadow: 0 2px 10px rgba(0,0,0,.18)`、`cursor: pointer`、`user-select: none`、`transition: transform .12s ease`                                                                                                         | `_style_0$2`                                                                                                        |
| 图标图片      | `.hc-icon-img`：`20 × 20`、`border-radius: 50%`、`pointer-events: none`；来源 `browser.runtime.getURL("icon.png")`                                                                                                                                                                               | `_style_0$2` 与模板 `<img class="hc-icon-img" src=".../icon.png">`                                                  |
| hover         | `.hc-icon-btn:hover { transform: scale(1.1) }`（仅此一条，无外圈/变色）                                                                                                                                                                                                                          | `_style_0$2`                                                                                                        |
| 出现/消失动画 | **没有**。图标与卡片都由 `v-if` 直接挂载/卸载，`_style_0$2` 内无入场 keyframes（对比：输入框图标组件有 `@keyframes popup { 0% {opacity:0; transform:scale(0)} 100% {opacity:1; transform:scale(1)} }`，划词卡片**没有**这条）                                                                    | `_style_0$2` 全文无 `@keyframes` 除 `hc-spin`、`yd-voice-wave-*`                                                    |
| 卡片          | `.hc-card`：宽 `420px`（`max-width: calc(100vw - 16px)`）、`max-height: min(620px, calc(100vh - 16px))`、`border-radius: 20px`、`box-shadow: 0 8px 28px rgba(0,0,0,.18)`、`background: #fff`、`font-size: 14px`、`line-height: 1.6`、`color: #1f2329`、`overflow: visible`、`resize: none`       | `_style_0$2`                                                                                                        |
| 卡片头部      | `.hc-card-header`：高 `48px`、`padding: 0 20px`、`cursor: move`、`border-radius: 20px 20px 0 0`；标题 `.hc-card-title` 字号 `16px/600`、`gap: 10px`、logo `24 × 24` 圆形；标题文字为「划词翻译」                                                                                                 | `_style_0$2` 与 `_hoisted_8$2`                                                                                      |
| 卡片主体      | `.hc-card-body`：`padding: 8px 20px 20px`、`flex: 1`、`min-height: 0`                                                                                                                                                                                                                            | `_style_0$2`                                                                                                        |
| 结果区        | `.hc-result`：`overflow-y: auto`、滚动条宽 `6px`、thumb `rgba(42,43,46,.21)`、圆角 `999px`                                                                                                                                                                                                       | `_style_0$2`                                                                                                        |
| 词典排版      | 词头 `.hc-word`：`24px/36px`、`font-weight: 600`、`font-family: Gilroy, ...`；音标行 `.hc-phone-row`：`16px/24px`、`color: #8a9099`、`gap: 2.29px 22px`；释义行 `.hc-tr`：`16px/24px`、`color: #343941`；词性 `.hc-pos`：`min-width: 38px`、`color: #8a9099`                                     | `_style_0$2`                                                                                                        |
| 句子译文      | `.hc-result-text`：`16px`、`line-height: 1.7`、`white-space: pre-wrap`、`word-break: break-word`                                                                                                                                                                                                 | `_style_0$2`                                                                                                        |
| 语言对选择    | `.hc-lang-select`：高 `32px`、`background: #f2f4f7`、`border-radius: 8px`、字号 `12px`、`color: #6d737c`；展开面板 `.hc-language-menu`：宽 `360px`、`max-height: 140px`、4 列网格、`gap: 4px 6px`、`top: 36px; left: -56px`                                                                      | `_style_0$2`                                                                                                        |
| 基础/高级切换 | `.hc-toolbar`：`padding: 3px`、`background: #f5f6f8`、`border-radius: 8px`；`.hc-tab`：高 `28px`、`min-width: 44px`、`color: #3480ff`；`.hc-tab.active`：白底 + `box-shadow: 0 1px 8px rgba(34,45,66,.12)`、`color: #2a2b2e`；非会员时右上角挂 `.hc-lock`（`14 × 14`，`right: -5px; top: -8px`） | `_style_0$2` 与模板 `.hc-lock`                                                                                      |
| 加载态        | `.hc-loading-row`（`13px`、`color: #8a9099`）+ `.hc-loader`（`18 × 18`、`border: 2px solid #f3f3f3`、`border-top-color: #d81e06`、`animation: hc-spin .6s linear infinite`）；文案为「正在快速查词」或「正在使用高级模型翻译」                                                                   | `_style_0$2` 与模板                                                                                                 |
| 失败态        | `.hc-error`（`13px/22px`、`color: #d81e06`）+ `.hc-retry`（下划线、`cursor: pointer`）；模板拼接为「<错误信息>，重试」                                                                                                                                                                           | `_style_0$2` 与模板                                                                                                 |
| 复制提示      | `.hc-toast`：`position: absolute; left: 50%; bottom: 18px`、高 `48px`、`border-radius: 12px`、`background: rgba(42,43,46,.92)`、白字、`pointer-events: none`，显示 1.5s（`setTimeout(() => copied.value = false, 1500)`）                                                                        | `_style_0$2` 与 `onCopy()`                                                                                          |
| z-index 量级  | 图标、卡片、语言面板、设置面板、模型提示统一 `2147483647`                                                                                                                                                                                                                                        | `_style_0$2` 各处                                                                                                   |
| CSS 变量      | 划词组件用 `useCssVars` 生成哈希变量（`--1b0fa05f`、`--53a4b41a` 等）的只有**输入框图标**组件；划词卡片改用内联 `style` 绑 `top/left/width/maxHeight`，未使用 CSS 变量                                                                                                                           | `inputTranslatorIcon.ce` 的 `useCssVars` vs `huaciTranslatorIcon.ce` 的 `normalizeStyle({ top: cardPos.top, ... })` |
| 深色模式      | **未见适配**：`_style_0$2` 全文没有 `prefers-color-scheme` 媒体查询，卡片恒为白底                                                                                                                                                                                                                | `_style_0$2`                                                                                                        |

### 2.4 触发行为

- **hover 与 click 等价**：两者都调用 `openIconCard()`，其中 `translate()` 立即发起 `huaciLookup()`。因此「鼠标划过」等于「发一次请求」。

  （证据：模板 `onMouseenter: withModifiers(onIconHover, ["stop"])`、`onClick: withModifiers(onIconClick, ["stop"])`；`onIconHover = () => { openIconCard(); }`）

- **防误触**：`mousedown` 上 `withModifiers(..., ["stop", "prevent"])`，避免点图标时清掉选区；卡片/菜单上的 `mousedown/click` 也都 `stop`。未见「移动阈值 / 延迟 N 毫秒」类防误触逻辑（对比：输入框图标的拖动有 3px 阈值 `if (Math.abs(deltaX) > 3) iconDidDrag = true;`）。
- **点击后走向**：**就地弹卡片**（不是 popup、不是侧栏）。卡片内含：语言对下拉、基础/高级 tab、结果区、复制/朗读、固定 Pin、关闭。
- **重复触发保护**：`translateSeq` 递增做「过期结果丢弃」（`if (seq !== translateSeq || text !== sourceText.value.trim()) return;`），`loading.value` 兼作禁用位。
- **选区去重**：`getSelectionKey()` 由文本 + 取整后的 rect（left/top/width/height）拼成；相同 key 且图标/卡片已在显示时直接 `return`，避免 `selectionchange` 抖动导致重复请求。

### 2.5 生命周期与清理

| 场景                | 行为                                                                                                                                                                                                                                          | 证据                                                                                                                                                 |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 选区变化            | 旧卡片若未固定先 `closeCard()`，再按新选区显示图标                                                                                                                                                                                            | `handleSelectionReady()` 中 `if (cardVisible.value && !pinned.value) closeCard();`                                                                   |
| 选区折叠 / 点击空白 | `getSelectionInfo()` 返回 `null` → 隐藏图标；未固定时关闭卡片                                                                                                                                                                                 | `handleSelectionReady()` 首个 `if (!info)` 分支                                                                                                      |
| Esc                 | **未见处理**：划词组件未注册 `keydown`。Esc 只出现在「输入框翻译」的语言提示上（`handlePromptEscape`）                                                                                                                                        | `huaciTranslatorIcon.ce` 的 `onMounted()` 无 `keydown`；`inputTranslatorIcon.ce` 有 `document.addEventListener("keydown", handlePromptEscape, true)` |
| 固定（Pin）         | 固定后新选区只换图标不换卡片；再点图标会把卡片移到新选区但**不重置 Pin**、且不跟随滚动                                                                                                                                                        | `openIconCard()` 中 `keepPinnedCard` 分支（`resetPinned: false, followAnchor: false, reposition: false`）                                            |
| 点击卡片外部        | 只关闭卡片内的浮层菜单（`.hc-language-menu`、设置菜单），不关卡片                                                                                                                                                                             | `handleFloatingMenuOutside()` / `isEventInsideCard()`                                                                                                |
| SPA 路由变化        | **未见 popstate / history 钩子**；靠 `selectionchange` 与 scroll 自然失效（推断：路由切换后若选区被清空即关闭）                                                                                                                               | 组件 `onMounted()` 注册的事件列表                                                                                                                    |
| 全屏                | 未见 `fullscreenchange` 处理（推断：`position: fixed` 元素在全屏元素之外会被隐藏）                                                                                                                                                            | 同上                                                                                                                                                 |
| 站点开关变化        | 监听 `storage.onChanged`：`huaciTranslate` 关闭、`huaciDisabledSites` 变化、`huaciSiteExclusions` 变化 → `enabled = false` 并 `closeCard()`                                                                                                   | `onMounted()` 中三个分支 + `onSiteExclusionsChanged()`                                                                                               |
| 组件卸载            | 逐项 `removeEventListener`、清 `selectionChangeTimer`、`voicePlayback.stop()`                                                                                                                                                                 | `onBeforeUnmount()`                                                                                                                                  |
| 宿主页污染          | Shadow DOM 隔离 + 宿主 `class="notranslate"`、`translate="no"`；卡片内还有一条 `!important` 规则把宿主页译文块隐掉：`.hc-root .yd-translate-container, .hc-root .yd-wrapper-inline, .hc-root .yd-wrapper-block { display: none !important; }` | `_style_0$2` 开头                                                                                                                                    |

### 2.6 站点排除

两条独立机制同时存在：

1. **站点排除名单（用户手动维护）**：`storage.local` 键 `huaciSiteExclusions`，结构 `{ version: 1, sites: [{ hostname, includeSubdomains }] }`；`hostname` 经过 URL 规范化（禁止 `*`、空格、反斜杠、带账号密码的 URL；IP 与 `localhost` 只允许精确匹配）；匹配逻辑为「完全相同」或「`includeSubdomains` 且以 `.hostname` 结尾」。（证据：`assets/huaciSiteExclusions-9c40509b.js` 的 `HUACI_SITE_EXCLUSIONS_KEY`、`parseHuaciSiteExclusions`、`isHuaciSiteExcluded`、`mutateHuaciSiteExclusions`）
2. **站点级临时/永久关闭规则**：`config.huaciDisabledSites` 以根域名为 key，规则含 `mode: "site" | "forever"` 或 `expiresAt` 时间戳；`isHuaciSiteRuleActive()` 判定是否生效，`clearHuaciSiteRule()` 可在过期后自动清理。（证据：`assets/huaciDisabledSites-03baf232.js` 的 `isHuaciSiteDisabled` / `getHuaciSiteKey` / `clearHuaciSiteRule`；`getHuaciSiteKey()` 用 `getRootDomain(url)`）

另有一条业务侧黑名单：`FORBIDDEN_URL_PREFIXES = ["chrome://", "edge://", "about:", "chrome-extension://", "safari-extension://", "https://chromewebstore.google.com/"]`，以及图片/PDF/纯文本等「不支持内容页」判定。（证据：`assets/userConfig-9311474b.js` 的 `isForbiddenPageUrl` / `isSupportedContentPageUrl`）

### 2.7 本节未确认项

- 划词组件对 `contenteditable` 内的选区是否真的会弹图标：未见显式排除代码，属推断行为，未做实测。
- 多行选区时 `getBoundingClientRect()` 返回外接矩形（图标落在最底行左端）属 API 语义推断，未见代码对多 rect 做归并。
- ~~卡片是否有暗色主题：`index-316ec26a.css` 未能解析~~ → **已补验**：该 CSS 全文件 0 处命中 `hc-card`，与页面内组件无关，划词卡片确无暗色适配（详见 3.7「补充」）。
- 图标 `icon.png` 的实际图形（是否带品牌底色）未做像素级确认。

---

## 3. 网页翻译

### 3.1 功能开关与入口

| 入口                          | 行为                                                                                                                                                                                                                                                                                                                                                    | 证据                                                                   |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 扩展图标 Popup                | `action.default_popup = "src/popup/index.html"`（标题「弹出框」）                                                                                                                                                                                                                                                                                       | `manifest.json`；`src/popup/index.html`                                |
| 设置页 Options                | `options_page = "src/options/index.html"`（标题「设置」），并加载 `OfficialTopNav`、`huaciSiteExclusions*` 模块                                                                                                                                                                                                                                         | `manifest.json`；`src/options/index.html`                              |
| 快捷键 `translate`            | 「译文/原文翻译」，默认 `Alt+S`，Windows 为 `Alt+Shift+W`                                                                                                                                                                                                                                                                                               | `manifest.json` `commands.translate`                                   |
| 快捷键 `inputTrans`           | 「输入框翻译」，默认 `Alt+F`，Windows 为 `Alt+Shift+Q`                                                                                                                                                                                                                                                                                                  | `commands.inputTrans`                                                  |
| 快捷键 `informationHighlight` | 「当前页信息高亮」，默认 `Alt+H`                                                                                                                                                                                                                                                                                                                        | `commands.informationHighlight`                                        |
| 快捷键 `_execute_action`      | 打开 popup，`Alt+Shift+E`                                                                                                                                                                                                                                                                                                                               | `commands._execute_action`                                             |
| 右键菜单                      | 声明了 `contextMenus` 权限；content 端收到的 `toggleMenu` 分支会记 `track(..., "toggleMenu")` 并以 `contextMenuTranslate` 上报访问                                                                                                                                                                                                                      | `permissions`；`runtimeMessageListener` 中 `isToggleMenu` 分支         |
| 页面悬浮球                    | `floatingBall` 配置存在但**默认关闭**：`DEFAULT_FLOATING_BALL_CONFIG = { enabled: false, position: 0.56, side: "right", locked: false, disabledSites: [] }`，且有一次强制迁移（`floatingBallDefaultOffMigrated` 把 `enabled` 置为 `false`）；展开后占位宽 `FLOATING_BALL_EXPANDED_FOOTPRINT_PX = 113`，停靠上边距 clamp 到 `[24, viewportHeight - 113]` | `assets/userConfig-9311474b.js`                                        |
| 块级「追加 AI 翻译」按钮      | 每个译文块可挂一个 `24 × 24` 方块图标（`block.svg` / hover `block-h.svg` / loading `block-l.gif` / LLM 态 `block-h-llm.svg`），tooltip 文案「追加AI大模型翻译」/「关闭追加AI大模型翻译」；元素为 `<yd-mg-block-icon id="yd-mg-block-icon-host">`，`position: absolute`，`z-index: 2147483647`                                                           | `blockTranslatorIcon.ce`、`IconBlockCreator()`、`BLOCK_ICON_SIZE = 24` |
| 页面级开关控件                | `web_accessible_resources` 中有 `toolbar-page-on-32.png` / `toolbar-page-off-32.png` / `subtitle-off-32.png` 等图标资源，**未见读取到其使用代码**                                                                                                                                                                                                       | `manifest.json`                                                        |

补充：`informationHighlight` 是一个独立能力（非翻译），用 **CSS Custom Highlight API** 实现（`supportsInformationHighlight()` 检查 `CSS.highlights` 与 `Highlight` 构造函数），有 6 种颜色（琥珀/蔷薇/薄荷/晴蓝/藤紫/青灰）与 3 档浓度（`light 0.14` / `medium 0.26` / `deep 0.4` 透明度）、3 档密度（low 12 / medium 24 / high 36 个词上限）、默认 `analysisMode: "keywords-lite"`。（证据：`assets/userConfig-9311474b.js` 的 `INFORMATION_COLORS`、`informationHighlightBackground`、`selectInformationSpans`、`DEFAULT_INFORMATION_HIGHLIGHT`）

### 3.2 翻译模式

从默认配置与状态机可确认的模式维度有三个：

| 维度                                           | 取值                                                                                                                                                                                                                           | 默认                  | 证据                                                                                                                                                                              |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mode`（译文/原文）                            | `"dual"`（双语对照） / `"orignal"`（原文用词拼写如此，语义为「仅译文」）                                                                                                                                                       | `"dual"`              | `assets/userConfig-9311474b.js` `defaultConfig.mode: "dual"`；`Translator.applyMode(nextMode)` / `toggleMode()`                                                                   |
| `bilingualLayout`（对照粒度）                  | `"paragraph"`（段落级追加） / `"sentence"`（句级对照）                                                                                                                                                                         | `"paragraph"`         | `defaultConfig.bilingualLayout: "paragraph"`；`handleNoCheck()` 中 `if (this.bilingualLayout === "sentence" && this.mode === "dual") item.pageSentences = planPageSentences(...)` |
| `highLightStyle`（译文样式，18 个预设值 0–17） | 跟随网页(0)、加粗(4)、斜体(5)、衬线阅读(6)、下划线(1)、点状(7)、虚线(8)、双下划线(9)、黄色高亮(2)、温暖黄底(10)、清新蓝底(11)、素雅灰底(12)、细框卡片(13)、圆角卡片(14)、侧线卡片(15)、模糊模式(3)、活泼波浪(16)、悬停聚焦(17) | `0`                   | `assets/userConfig-9311474b.js` `TRANSLATION_STYLE_PRESETS`、`TRANSLATION_STYLE_CATEGORIES`（文字/线条/标记/卡片/趣味）                                                           |
| `translationAppearance`                        | `textColor`、`backgroundColor`、`lineColor`（均须 `#RRGGBB`）、`fontScale` 0.8–1.5（步长 0.05）、`lineHeight` 1.2–2.2（步长 0.1）、`fontWeight ∈ {400,500,600,700}`、`fontFamily ∈ {inherit, system, serif, sans, mono}`       | 全 `null` + `inherit` | 同上 `normalizeTranslationAppearance`、`bounded(...)`                                                                                                                             |

「仅悬停显示」模式：**未见**。产物中未读到 hover-only 的显示模式（`.hc-*` 与 `yd-*` 中只有 `悬停聚焦` 这个高亮预设与 `.hc-icon-btn:hover` 之类的交互样式）。

### 3.3 DOM 处理策略（最关键）

**(a) 规则表结构。** 规则对象字段（`Rule.getRule()` 返回）：

```
blackList, injectStyles, containerSelector, inlineSelectors, blockSelectors,
noIncludeSelectors, translateNotranslateSelectors, noTranslateSelectors,
forceBlockSelectors, forceInlineSelectors, ignoreImageSize,
removeInnerNewlinesAndMultipleSpaces, justContainer, disableDynamicContainerFallback,
shouldTranslateBlock, shouldTranslateInline, preserveLayoutSelectors,
siblingInsertionSelectors, splitTextNodeSelectors,
separatedTextContainerSelectors, separatedTextBoundarySelectors
```

（证据：`assets/huaciDisabledSites-03baf232.js` `Rule.getRule()`）规则来源是「全局规则 `globalRules` + 命中 `pattern`（正则数组）的站点规则 `specificRules`」合并，命中的站点规则优先；`config.rules` 可由远端下发覆盖。（证据：同上 `checkRules()`、`getRule()`；`assets/account-16a22510.js` 的 `rules.globalRules` / `rules.specificRules`）

**(b) 全局默认跳过清单**（`rules.globalRules`）：

- `noIncludeSelectors`（整枝不进入 DFS）：
  `pre`、`[role="code"]`、`.code-block`、`.codeBlock`、`.codeblock`、`[data-testid="code-block"]`、`.codehilite`、`.hljs`、`.prism-code`、`.CodeMirror`、`.monaco-editor`、`.cm-editor`、`.ace_editor`、`.jp-CodeCell`、`.code_cell`、`table.highlight`、`.blob-wrapper`、`.sr-only`、`style`、`noscript`、`script`、`svg`、`desc`、`i`、`[aria-hidden="true"]`、`input`、`textarea`、`select`、`option`、`button`、`[role="button"]`、`[role="menu"]`、`[role="menuitem"]`、`[contenteditable="true"]`
- `noTranslateSelectors`（保留原文，作为行内占位元素回填）：`code`、`tt`、`sup`、`sub`、`g-emoji`
- `inlineSelectors`（强制视为行内，共 30+ 个标签）：`a`、`abbr`、`acronym`、`b`、`bdo`、`big`、`cite`、`code`、`del`、`dfn`、`em`、`font`、`i`、`img`、`ins`、`kbd`、`label`、`link`、`mark`、`meta`、`nobr`、`q`、`script`、`small`、`span`、`strong`、`style`、`sub`、`sup`、`time`、`tt`、`u`
- 源码里对 `.notranslate` 有一条明确注释：**「不翻译控件、代码和隐藏内容。`.notranslate` 常被站点套在整页外壳上，不能作为硬排除。」**——即它没有把 `.notranslate` 放进硬排除清单，而是靠 `translateNotranslateSelectors` 做站点级白名单例外。

（证据：`assets/account-16a22510.js` `rules.globalRules`，含原文注释）

**(c) 节点遍历与切块（`handleContainer` → `dfs`）。**

1. 跳过 `noIncludeSelectors` / `translateNotranslateSelectors` / 自身产物选择器命中的元素；
2. 数学公式：`preservePageFormulas` 为真时用 `getPageFormulaKind()` 区分 block/inline，block 直接剪枝、inline 当占位元素；
3. 遇 `node.shadowRoot` 递归 `translatePage({ document: shadowRoot, styleRoot: shadowRoot })`；遇 `FRAME`/`IFRAME` 调 `contentWindow.document.body` 递归，并 `addEventListener("load", translate)`（跨域抛错则放弃）；
4. 遇 `BR`：把当前累积块收尾，并在 `br.nextSibling` 前插入一个「伪根」`div` 承接后续文本；
5. 判定块级：`isBlock(el)` = `getComputedStyle(el).display ∈ {table-cell, block, box, flex, table, list-item, grid, -webkit-box, contents, table-row}`，或命中 `forceBlockSelectors`；`display: none` 的元素若命中 `inlineSelectors` 视为行内，否则视为块（即仍会被收集）；
6. 反向补偿：`shouldBeForceInline(el)` = `display ∈ {inline-block, inline-table, inline-flex, inline-grid}` **且** `el.getBoundingClientRect().height < 2.5 × fontSize` → 当行内处理，避免把按钮/标签切碎；
7. 文本收集：`currentNode.texts` 累积文本节点与「占位元素」（公式 inline、`code/kbd/samp/tt` 实体示例、命中 `noTranslateSelectors` 的行内元素）；
8. `handleTakeAsErrorBlock()`：当多个候选元素 tagName 相同且共享 class、`getBoundingClientRect().top` 相同、水平间距 > 10px 时，把这些「本应同段但被切碎」的片段拆成多个独立 item；
9. `transformToPrargraph()`：把文本节点拼成字符串，非文本节点按序编号并替换成 `<b0></b0>`、`<b1></b1>`… 占位符；同时产出 `item.elements`、`item.text`、`item.trimedText(s)`。

（证据：`assets/index.ts-5453c9c6.js` `handleContainer` 内 `dfs`、`isBlock`、`shouldBeForceInline`、`handleTakeAsErrorBlock`、`transformToPrargraph`）

**(d) 占位符与行内标签还原。** 翻译结果回来后 `getHtml(text, item)` 用正则 `/< *b(\d+) *> *< *\/ *b\1 *>/g` 匹配 `<b0></b0>` 这类标记，把 `item.elements[num].outerHTML` 原样塞回；若占位元素前后是文本节点，会补 `<span style="display:inline">&nbsp;</span>` 防止中英文粘连。中国标点还会做一次 `normalizeReferencePunctuation()` 修正（如 `；` 在中文语境换成 `，`/`。`）。（证据：`getHtml()`、`normalizeReferencePunctuation()`；占位符常量见 `assets/inlinePlaceholders-b2b2d44a.js` 的 `normalizeInternalPlaceholders` / `stripInternalPlaceholders`）

**(e) `<br>` 与长文本。** `<br>` 走上面的「伪根」拆分；另一条是针对 `splitTextNodeSelectors` 命中的容器做**长文本切分**：`splitLongPlainText(text, maxLength = 900)`，先按 `\n{2,}` 分段，再按 `(?<=[.!?])\s+` 切句，每块 ≤ 900 字符，然后用 `span.yd-split-text-node`（`display: block; margin-bottom: .75em; white-space: pre-wrap`）重写容器内容。（证据：`prepareSplitTextNodeContainers()`）

**(f) 译文插入方式。** 统一插兄弟节点，不改原文：

- 容器：`document.createElement("font")` + `class="yd-translate-container"`，并打 `dy-tran-visited="<engine>"`；
- 块级：再插 `font.yd-wrapper-block.yd-highlight`；行内：插一个空的 `font` + `font.yd-wrapper-inline.yd-highlight`（内容前置两个空格）；
- 句级布局：`font.yd-sentence-layout` 内逐句生成 `span.yd-sentence-source`（原文）+ `font.yd-wrapper-block.yd-highlight`（译文）；
- 关联标记：源元素 `yd-root-id="<uuid>"`，译文容器 `yd-parent-id="<uuid>"`；动态替换时源元素再打 `DYNAMIC_REPLACEMENT_ROOT_ID_ATTR`（用于后续清理旧译文）；
- 去重：同一父节点下按 `data-yd-source-text` + 译文文本比对，删掉重复容器。

（证据：`createAndInsertWrapper()`、`hanldeInsert()`、`dedupeTranslationWrappers()`、`cleanupStaleTranslations()`）

**(g) 跳过不该翻的内容（运行期二次过滤）。**

- `noTranslate(text)`：纯数字 `^\d+$`、单字符且非 `[a-zA-Z0-9\u4e00-\u9fa5]`、纯 emoji/符号（`isEmojiOrSymbolOnlyText`）、疑似源码（`isLikelySourceCodeText`：≥ 20 字符且命中 ≥ 2 条代码特征正则）；
- `isNonTranslatableToken(text, item)`：邮箱、URL/域名、路径、`[A-Za-z][A-Za-z0-9._:-]{1,79}` 且含 `.`/`_`/`:`/`-` 的标识符、cookie 名、表格内标识符；另有 Apple/FedRAMP 站点特例；
- `isAlreadyTargetLanguageText()`：已是目标语言则保留原文；
- 不可见内容：`IntersectionObserver` 未进入视口时不发请求（见 3.4）。

（证据：`noTranslate()`、`isNonTranslatableToken()`、`addTranslateJob()`）

**(h) 分批与并发。**

- 队列参数（`OldQueueSetting`）：

  | 引擎        | `concurrency` | `intervalCap` / `interval` | `initTranslationCount` |
  | ----------- | ------------- | -------------------------- | ---------------------- |
  | `youdao`    | 10            | 10 / 1000ms                | 3000                   |
  | `youdaollm` | 7             | 7 / 1000ms                 | 200                    |

- 每条 item 一个任务进队（`translationQueue.add(retryTask, { priority })`），优先级 `getCurrentPriorty()`：主内容区（`getMainframe()` 识别出的 main）`100`、普通 `50`、未渲染元素 `0`；
- 句级模式额外有一条「批量」通道：`buildSentenceBatch(sentences)` 把整块的多句一次请求，再用 `readSentenceBatch(batch, sentences)` 拆回，失败才退化为单句翻译（`item.pageSentences`）；
- 字幕（另一条链路）另有独立并发上限 `maxConcurrent = 6`。

（证据：`assets/account-16a22510.js` `OldQueueSetting`；`queueTranslateJob()`、`buildSentenceBatch`/`readSentenceBatch` 调用点；`SubtitleTranslator` 的 `maxConcurrent = 6`）

### 3.4 动态内容

- **主通道是 `MutationObserver`**，不在 `document` 上瞎扫，而是按根节点注册（`updateTranslationObservers` 用 `Map` 去重），配置为：

  ```js
  { childList: true, subtree: true, characterData: true, attributes: true,
    attributeFilter: ["class", "style", "hidden", "aria-expanded", "aria-hidden", "open"] }
  ```

  （证据：`updateTranslation()` 内 `new MutationObserver(...)` 与 `.observe(e, ...)`）

- **自触发死循环如何避免**：三条同时生效——
  1. 自身产物由 `getTranslationArtifactSelectors()` 统一识别，`isExtensionNode()` / `hasTranslationArtifact()` 直接掐断；
  2. 处理过的元素带 `dy-tran-visited="<engine>"`，`isVisited()` 命中则跳过（`result = false` 只在「新增节点不是已访问节点」时才置位）；
  3. 增量重扫是**延迟合并**的：`scheduleDynamicRescan()` 160ms 去抖、`flushDynamicRescanTargets()` 每次只取 **80** 个目标、`setTimeout(..., 16)` 续批；属性变化走 `scheduleAttributeRescan()` 120ms 去抖。
- **兜底重扫**：`scheduleMissedVisibleTextRescan(root, attempt)` 在 1400ms 后跑一次 `reconcileMissedVisibleText()`，最多重试 3 次；目标是 `p, li, blockquote, figcaption, dd, dt, h1–h4, [role=heading], [class*=description|summary|content|body|article|news i], div[dir=auto|ltr], span[dir=auto|ltr], .yd-split-text-node`，单次最多处理 **60** 个，文本长度需 20–1600。（证据：`scheduleMissedVisibleTextRescan()`、`getMissedVisibleTextSelectors()`、`collectMissedVisibleTextTargets()`）
- **视口懒加载**：`IntersectionObserver`，`{ root: null, threshold: [0, 0.5, 1] }`，回调内 `debounce(..., 300)`；进入视口才把 item 交给 `handleNoCheck()`；翻译完成后 `lazyTranslateObserver.unobserve(root)`。（证据：`createLazyTranslateObserver()`、`handleTranslated()`）
- **SPA 路由切换**：未见 `popstate`/`history.pushState` 钩子；靠 `record()` 在每次任务时比对 `getUrlWithoutQuery()` 变化并上报 `urlChanged`（仅埋点）。（证据：`record()`）
- **无限滚动**：由 MutationObserver + IntersectionObserver 组合覆盖（新增节点 → 入视口 → 翻译）。
- **iframe**：见 3.3(c)，同源 iframe 递归翻译，`load` 事件重新触发；跨域 try/catch 放弃（推断：此时依赖 content script 在该 frame 内独立运行，`all_frames: true` 覆盖）。
- **Shadow DOM**：遇到 `node.shadowRoot` 递归翻译并单独注册 observer（`observeNestedShadowRoots()`）。

### 3.5 状态与容错

| 场景         | 行为                                                                                                                                                                                                                  | 证据                                                                         |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 加载占位     | 仅当「非行内」且文本长度 ≥ 80 时才插加载占位（`font.yd-loading` / `font.yd-loading-llm`），短文本不显示骨架                                                                                                           | `shouldShowLoading(item)`、`createLoading()`                                 |
| 失败         | 重试 `config.retries`（默认 2）次，退避 `min(random × 1000 × 2^count, 60000)`；仍失败则插入可点击的失败标记：`title="翻译失败，点击重试"` + 内联 SVG，点击后重新入队（并打点 `retySingle`）                           | `queueTranslateJob()` 的 catch、`handleError()`                              |
| 静默跳过     | 短文本失败（≤ 10 词）、非翻译 token、已过期 root：保留原文、不报错（`preserveOriginalWithoutError()`）                                                                                                                | 同上                                                                         |
| 单请求超时   | 30s（`pTimeout(..., { milliseconds: 1e3 * 30 })`）                                                                                                                                                                    | `tanslateSentence()`                                                         |
| 取消/过期    | `translationGeneration` + `rootRevision` 双版本号，任何异步回来后都先 `isCurrentTask()`；不匹配就丢结果并移除容器                                                                                                     | `queueTranslateJob()`、`retranslateCurrentPage()`                            |
| 还原原文     | `toggle()`：`mode === "dual"` 时 `hideIt()` + `removeTranslate()`；否则 `recoverFromOrignal()`（把 `item.children` 原样搬回 `itemParent`，删除译文 wrapper 与 `yd-root-id`）                                          | `toggle()`、`recoverFromOrignal()`、`showDualItem()`                         |
| 仅译文模式   | `showTranslationOnlyItem()` 隐藏源节点：文本节点外层包 `font.yd-source-hidden[data-yd-source-wrapper="1"]`，元素打 `data-yd-source-element-hidden="1"`；`restoreSourceNodes()` / `restoreAllHiddenSources()` 精确回滚 | `hideSourceNodes()`、`restoreSourceNodes()`                                  |
| 进度提示     | 未见页面内进度条/百分比 UI；只有后台角标 `updateBadge(translated)`（推断：进度感知主要靠逐块出现）                                                                                                                    | `updateBadge()` 调用点；未读到进度条样式                                     |
| 暂停/恢复    | 未见「暂停」语义；只有整页开/关（toggle）与按站自动翻译开关 `config.strategy[rootDomain] ∈ {"0","1"}`                                                                                                                 | `toggle()`、`isAutoTranslateEnabledForCurrentDomain()`                       |
| 译文溢出处理 | 翻译后向上最多 8 层检查 `-webkit-line-clamp`、`max-height`、`overflow: hidden                                                                                                                                         | clip`，命中则加 `yd-more` 类展开（`preserveLayoutSelectors` 命中的元素除外） | `handleTranslated()` 的 `expandClippedAncestors()` |

### 3.6 与后台通信

- 通道形状：content ↔ background 用 `browser.runtime.sendMessage` / `onMessage`，消息体统一 `{ action: "..." , ... }`。读到的 `action` 常量：

  | action                                  | 方向         | 语义                                                                                                   |
  | --------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------ |
  | `toggle` / `toggleMenu` / `toggleShort` | bg → content | 翻译开/关（分别来自 popup / 右键菜单 / 快捷键），返回 `{ translated, isHealth }`                       |
  | `translateSettingChanged`               | bg → content | 设置变更后重译或切模式                                                                                 |
  | `getSetting`                            | bg → content | 返回 `{ synchronizedReading, translated, isHealth, type, mode }`                                       |
  | `retry`                                 | bg → content | 按 `api` 重试整页                                                                                      |
  | `toggleSubtilte`                        | bg → content | 字幕开关（站点头列表硬编码在 content 侧）                                                              |
  | `setSynchronizedReading`                | bg → content | 同步阅读模式                                                                                           |
  | `get` / `set`                           | content → bg | 翻译缓存读写（key = `engine + targetLanguage + sourceLanguage + text + 0`）                            |
  | `track` / `trackSingleLog`              | content → bg | 埋点（`str.ts` 里 `_sendRequest` 走 `runtime.sendMessage({ action: "trackSingleLog", url, params })`） |
  | `getCommands`                           | content → bg | 读快捷键（Steam 客户端降级用）                                                                         |
  | `setHuaci` / `setUnlock` / `inputTrans` | bg → content | 划词开关 / 输入框翻译解锁 / 触发输入框翻译                                                             |
  | `openNewTab`                            | content → bg | 打开链接                                                                                               |
  | `extensionPageTabMessage`               | bg → content | 带 `targetUrl` 过滤的转发消息                                                                          |
  | `ping`                                  | content → bg | 存活探测                                                                                               |

  （证据：`assets/index.ts-5453c9c6.js` `runtimeMessageListener`、`inputTranslatorIcon.ce` 的 `runtimeMessageListener2`、`huaciTranslatorIcon.ce` 的 `onMessage`；`cacheGet`/`cacheSet`；`assets/str.ts-8a16bad1.js` `_sendRequest`）
- 是否流式：**未见流式返回**。`tanslateSentence()` 是 `await` 一次性拿完整字符串，随后整体 `innerHTML` 写入；缓存键含 `text` 全文，写缓存发生在拿到完整译文之后。（证据：`queueTranslateJob()` 中 `await this.tanslateSentence(...)` → `await this.setCache(...)` → `hanldeInsert(...)`）
- `declarativeNetRequest` 权限：**未见直接证据**。在所有读过的 content 侧代码中没有找到 `declarativeNetRequest` 的 API 调用（推断：很可能用于 background 改写请求头/UA 或绕过部分站点防盗链，但未读到代码）。
- `offscreen` 权限：**未见直接证据**。未读到的代码中没有 `chrome.offscreen` 调用；`manifest.sandbox` 另声明了 `src/aiHub/workload/index.html`，说明存在沙箱页承载重活（推断：`offscreen` 可能用于沙箱/音频/剪贴板等后台能力，但未读到）。
- `alarms`、`scripting`、`tabs`、`activeTab`、`contextMenus`、`storage`：`storage`（sync/local 双区）与 `contextMenus`（`toggleMenu`）有直接证据；其余未读到调用点。

### 3.7 隔离与样式注入

- **译文块不走 shadow DOM**，直接插在宿主页 DOM 里（`font` + `yd-*` 类名），因此需要强隔离手段：
  - 类名前缀统一为 `yd-`（`yd-translate-container`、`yd-wrapper-inline`、`yd-wrapper-block`、`yd-highlight`、`yd-loading`、`yd-loading-llm`、`yd-fail`、`yd-sentence-layout`、`yd-sentence-source`、`yd-source-hidden`、`yd-more`、`yd-separated-text-node`、`yd-split-text-node`、`yd-exclamation`）；
  - 属性标记：`dy-tran-visited`、`yd-root-id`、`yd-parent-id`、`data-yd-source-text`、`data-yd-source-wrapper`、`data-yd-source-element-hidden`、`data-yd-split-text-preparsed`；
  - 样式写入走 `styleInjectors` 的 `modifyClass(className, cssText)`，`cssText` 里普遍带 `!important`（例：`makeitVisible()` 注入 `{ display: inline !important; position: relative; }`，`hideIt()` 注入 `{ display: none !important; position: relative; }`）；
  - 站点级 `injectStyles` 字符串也大量使用 `!important`（如 `-webkit-line-clamp: unset !important; max-height: unset !important;`）；
  - 行高/字体：卡片与划词组件自带 `font-family` 与 `line-height`，译文块在部分站点规则里显式声明 `line-height: inherit !important`（如 CNKI、Wiley 规则）。
- 划词/输入框/块级图标**走 shadow DOM**（自定义元素），与译文块策略不同。（证据：`defineCustomElement`、`attachShadow({ mode: "open" })`）

**补充：基础注入样式（父任务二次复核，补掉原限制 2/3）。** 译文块的基础样式表位于 `assets/index.ts-5453c9c6.js` 字节偏移 ~964 750 处的模板字符串，量化如下：

| 选择器                      | 规则                                                                                                                      |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `.yd-translate-container`   | `position: relative; display: inline !important; cursor: pointer`                                                         |
| `.yd-wrapper-block`         | `display: block !important; margin: 6px 0 16px 0 !important; animation: append-animate .3s cubic-bezier(.38,.97,.56,.76)` |
| `.yd-wrapper-inline`        | `display: inline !important;` 同一条 `append-animate .3s` 动画                                                            |
| `.yd-source-hidden`         | `display: none !important`                                                                                                |
| `.yd-translate-loader`      | `12 × 12`、`border: 2px solid #f3f3f3`、`border-top-color: #3498db`、`animation: spin .5s linear infinite`                |
| `.yd-translate-loader-llm`  | `16 × 16`、`border-top-color: green`、同样 `spin .5s`                                                                     |
| `.yd-exclamation`           | `cursor: pointer; position: relative; padding: 6px; vertical-align: middle !important`                                    |
| `@keyframes append-animate` | 仅 `opacity: 0 → 1`（无位移/缩放）                                                                                        |

（证据：`assets/index.ts-5453c9c6.js` 偏移 964 750 起的 CSS 模板字符串）

译文**文字外观**不在这张基础表里，而由 `buildTranslationStyleCss(selection, selector)` 按「预设 + 用户覆盖」运行期生成（`assets/userConfig-9311474b.js` 偏移 7 344 起）：`color` / `background-color` / `font-size`（`fontScale × 100%`）/ `line-height` / `font-weight` / `font-family` / `font-style`，再按 `presetId` 追加 `text-decoration-*`（下划线类）、`outline`（13 细框）、`border-radius: 6px` + `inset box-shadow`（14 圆角卡片）、`inset 3px 0` 左侧线（15）、`filter: blur(6px)`（3 模糊模式）。

**暗色适配的真实分布（修正上文推断）**：全扩展只有 3 处 `prefers-color-scheme` 命中，位于 `assets/index.ts-5453c9c6.js`（偏移 932 562）与 `assets/theme-b1029378.js`。前者属于**另一个 Shadow DOM 面板组件**（类名 ``.panel` / `.list` / `.entry` / `.follow``，含 `:host` 选择器、`color-scheme: dark`、`@media(max-width:640px)` 收窄为 `height: 42vh` 的移动端布局），**不是划词卡片**；划词卡片与译文块均无暗色分支。（证据：同上字节偏移；`assets/theme-b1029378.js` 中的 `THEME_OPTIONS`/`normalizeThemePreference` 是 popup/options 的主题偏好，与页面内 UI 无关）

### 3.8 本节未确认项

- ~~译文块的基础样式未定位~~ → 已补验（见 3.7「补充」）。仍缺的是 18 个样式预设（`presetId` 0–17）的逐预设色值表：只确认了生成逻辑与追加规则，未逐条展开 `TRANSLATION_STYLE_PRESETS` 的颜色常量。
- `declarativeNetRequest`、`offscreen`、`alarms`、`scripting` 的实际调用点未读到，用途未知。
- `toolbar-page-on-32.png` / `toolbar-page-off-32.png` 的挂载位置与触发逻辑未读到。
- 整页翻译的「进度提示」在 UI 上是否存在（除角标外）未确认。
- `planPageSentences()` 的句子切分算法细节未展开读取。

---

## 4. 关键数值对照

| 参数                     | 有道灵动翻译（本地 1.1.20）                                                                                              | 证据                                                                                                                        |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| 划词图标视觉尺寸         | 28 × 28 px（内部图片 20 × 20）                                                                                           | `ICON_SIZE = 28`；`.hc-icon-btn`；`.hc-icon-img`                                                                            |
| 划词图标形状/阴影        | 正圆（`border-radius: 50%`）、`0 2px 10px rgba(0,0,0,.18)`                                                               | `.hc-icon-btn`                                                                                                              |
| 图标 hover               | `scale(1.1)`，`transition: transform .12s ease`                                                                          | `.hc-icon-btn:hover`                                                                                                        |
| 图标偏移                 | 选区 `bottom + 8px`，`left` 对齐选区左缘                                                                                 | `positionIconByAnchor()`；`GAP = 8`                                                                                         |
| 视口夹取                 | 四边 8px 内边距                                                                                                          | `clamp2(..., GAP, innerWidth - ICON_SIZE - GAP)`                                                                            |
| 划词卡片宽度             | `420px`，窄屏 `calc(100vw - 16px)`                                                                                       | `CARD_W = 420`；`.hc-card`                                                                                                  |
| 划词卡片最大高度         | `620px`，且 `max-height: min(620px, calc(100vh - 16px))`；下限 132px                                                     | `CARD_MAX_H = 620`；`getCardMaxHeight() = max(132, min(620, innerHeight - 16))`                                             |
| 划词卡片圆角/阴影        | `20px` / `0 8px 28px rgba(0,0,0,.18)`                                                                                    | `.hc-card`                                                                                                                  |
| 划词卡片头部             | 高 `48px`、左右 `20px` 内边距、`cursor: move`                                                                            | `.hc-card-header`                                                                                                           |
| 卡片主体内边距           | `8px 20px 20px`                                                                                                          | `.hc-card-body`                                                                                                             |
| 词头字号                 | `24px / 36px / 600`                                                                                                      | `.hc-word`                                                                                                                  |
| 句子译文字号             | `16px`，`line-height: 1.7`，`pre-wrap`                                                                                   | `.hc-result-text`                                                                                                           |
| z-index                  | 图标与卡片均 `2147483647`                                                                                                | `.hc-icon-btn`、`.hc-card`、`HuaciCreator()`                                                                                |
| 划词开关默认值           | `huaciTranslate: false`、`huaciMode: "icon"`                                                                             | `defaultConfig`                                                                                                             |
| 划词选区去抖             | `selectionchange` → 120ms；`mouseup` → rAF + 0ms                                                                         | `scheduleSelectionReady(120)` / `handleMouseUp()`                                                                           |
| 基础/高级判定阈值        | ≤ 80 字、≤ 8 词、且不以句末标点结尾 → 基础；否则高级（需 SVIP）                                                          | `shouldDefaultBasic()`                                                                                                      |
| 划词支持源语言           | `en, ja, ko, fr, de, ru, pt, es`（+ 中文走反向语言对）                                                                   | `SUPPORTED_HUACI_SOURCE_LANGS`                                                                                              |
| 整页翻译默认模式         | `mode: "dual"`、`bilingualLayout: "paragraph"`、`highLightStyle: 0`                                                      | `defaultConfig`                                                                                                             |
| 引擎默认值               | `engine: "youdao"`（`youdaollm` 需 SVIP，否则 `resolveAllowedEngine` 降级）                                              | `defaultConfig`、`resolveAllowedEngine`                                                                                     |
| 重试次数                 | `retries: 2`                                                                                                             | `defaultConfig.retries`                                                                                                     |
| 退避公式                 | `min(random × 1000 × 2^n, 60000)` ms                                                                                     | `queueTranslateJob()` catch                                                                                                 |
| 单请求超时               | 30,000 ms                                                                                                                | `pTimeout(..., { milliseconds: 1e3 * 30 })`                                                                                 |
| 并发（youdao）           | 10，且 10 req / 1000ms                                                                                                   | `OldQueueSetting.youdao`                                                                                                    |
| 并发（youdaollm）        | 7，且 7 req / 1000ms                                                                                                     | `OldQueueSetting.youdaollm`                                                                                                 |
| 队列初始配额             | youdao `3000`，youdaollm `200`                                                                                           | `OldQueueSetting.*.initTranslationCount`                                                                                    |
| 队列优先级               | 主内容区 `100` / 普通 `50` / 未渲染 `0`                                                                                  | `getCurrentPriorty()`                                                                                                       |
| 字幕并发                 | 6                                                                                                                        | `SubtitleTranslator.maxConcurrent`                                                                                          |
| 视口懒加载               | `IntersectionObserver`，`threshold: [0, 0.5, 1]`，回调 `debounce 300ms`                                                  | `createLazyTranslateObserver()`                                                                                             |
| 动态重扫去抖             | 160ms；每批 80 个，续批间隔 16ms                                                                                         | `scheduleDynamicRescan()`、`DYNAMIC_RESCAN_BATCH_SIZE = 80`                                                                 |
| 属性变化重扫             | 120ms                                                                                                                    | `scheduleAttributeRescan()`                                                                                                 |
| 兜底重扫                 | 1400ms 后一次，最多 3 轮，单轮 ≤ 60 个目标                                                                               | `scheduleMissedVisibleTextRescan()`、`collectMissedVisibleTextTargets(root, limit = 60)`                                    |
| 长文本切分               | `maxLength = 900`（按空行→句子切）                                                                                       | `splitLongPlainText()`                                                                                                      |
| 译文块入场动画（补充）   | `append-animate .3s cubic-bezier(.38,.97,.56,.76)`，仅 `opacity 0→1`                                                     | `assets/index.ts-5453c9c6.js` 偏移 964 750                                                                                  |
| 译文块间距（补充）       | 块级 `margin: 6px 0 16px 0 !important`；行内无外边距                                                                     | 同上 `.yd-wrapper-block` / `.yd-wrapper-inline`                                                                             |
| 译文加载 spinner（补充） | 普通 `12 × 12` / 顶边 `#3498db`；LLM 态 `16 × 16` / 顶边 `green`；`spin .5s`                                             | 同上 `.yd-translate-loader(-llm)`                                                                                           |
| 行内判定                 | ≤ 4 词、≤ 24 字符、且不含换行                                                                                            | `isInline()` 的 `ruleDetails = { wordCount: 4, textCount: 24 }`                                                             |
| 强制行内补偿             | `inline-block/inline-table/inline-flex/inline-grid` 且高度 < `2.5 × fontSize`                                            | `shouldBeForceInline()`                                                                                                     |
| 加载占位阈值             | 非行内且文本 ≥ 80 字符                                                                                                   | `shouldShowLoading()`                                                                                                       |
| 悬浮球                   | 默认关闭；`position: 0.56`、`side: "right"`；展开占位 113px；上下 clamp `[24, 视口高 - 113]`                             | `DEFAULT_FLOATING_BALL_CONFIG`、`FLOATING_BALL_EXPANDED_FOOTPRINT_PX`、`getDockedPlacement()`                               |
| 块级图标                 | 24 × 24；tooltip 150 × 40（LLM 态 200 × 40）；`gap: 8`；视口边距 8                                                       | `BLOCK_ICON_SIZE = 24`、`showTooltip()`                                                                                     |
| 输入框图标               | 容器初始 26px、最小 24px；hover 展开为 `3 × 宽`；图标与输入框右边距 `gap = 8`；位置校正 100ms throttle + 500ms 二次校正  | `initSize = 26`、`minSize = 24`、`iconGap = 8`、`doubleCheckTimeout = 500`、`handleRepositonChange` 的 `throttle(..., 100)` |
| 输入框触发词             | 连续 3 个空格 `"   "` 结尾                                                                                               | `inputTranslateTriggerSpaces = "   "`                                                                                       |
| 信息高亮                 | 6 色 × 3 浓度（0.14/0.26/0.40）× 3 密度（12/24/36 词）                                                                   | `INFORMATION_COLORS`、`selectInformationSpans()`                                                                            |
| 快捷键                   | `Alt+S`（translate）、`Alt+F`（inputTrans，Win `Alt+Shift+Q`）、`Alt+H`（informationHighlight）、`Alt+Shift+E`（action） | `manifest.commands`                                                                                                         |

---

## 5. 对 Snapword 的启示

> 本节严格区分：**「该扩展的做法」= 上面验证过的事实**；**「我们的建议」= 判断**，理由与约束写在条目里。

### 5.1 可以直接沿用的做法（事实 → 建议）

| 该扩展的做法（事实）                                                                                     | 对 Snapword 的建议（判断）                                                                                     |
| -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| 图标用 `position: fixed` + `z-index: 2147483647`，挂在 `body` 下一个自定义元素里，组件走 shadow DOM      | 沿用。shadow DOM + 自定义元素是浏览器扩展页面内 UI 的最低成本隔离方案，比类名前缀可靠                          |
| 图标位置只依赖一个 `Range` 矩形，落点是「选区左下角 + 8px」，并 clamp 到视口 8px                         | 沿用几何，**建议改成「选区右下角 + 8px」**（中文阅读视线在行末）；偏移与 clamp 用同一套常量                    |
| 滚动/缩放时**跟随重算**而不是隐藏                                                                        | 沿用。隐藏会让用户以为功能失效；重算成本只有一次 `getBoundingClientRect`                                       |
| 卡片宽 `420px`、最大高 `620px`、圆角 `20px`、白底、`0 8px 28px` 阴影                                     | 沿用尺寸档位（与 Snapword 桌面卡片既有 420px 口径一致），圆角可保留 16–20px                                    |
| 卡片由头部拖动、Pin 固定、关闭三件套；Pin 后不随新选区关闭                                               | 沿用"防误关"语义；建议 Pin 状态显式可见（图标实心/空心已具备）                                                 |
| 站点排除用「根域名 + 是否含子域」的显式名单，另有「本次/当前站点/永久」三档规则                          | 沿用双机制：显式名单更适合「我永远不想在这个站划词」，规则表更适合「就这一次」                                 |
| 译文块统一 `yd-` 前缀 + 属性标记（`yd-root-id` / `yd-parent-id` / `dy-tran-visited`）+ `!important` 注入 | 沿用「属性标记 + 前缀」思路；`!important` 建议只用于必要的 `display`/`line-height` 覆盖，避免全量 `!important` |
| 行内标签用 `<b0></b0>` 占位符保护、返回后按序回填                                                        | 沿用。这是保住链接、粗体、上下标的最小实现                                                                     |
| 视口懒加载（IntersectionObserver）+ 队列限流（并发 10 / 7，1s 窗口 10 / 7）                              | 沿用机制，**建议把并发降到 2–3**（Snapword 侧是用户自付 LLM 费用，见第 6 节）                                  |
| 失败退避 `min(random × 1000 × 2^n, 60s)`、单请求 30s 超时、失败块可点击重试                              | 沿用，指数退避 + 抖动是防雪崩的正确形状                                                                        |
| 翻译后向上 8 层检查 `-webkit-line-clamp` / `max-height` / `overflow` 并展开                              | 沿用，但建议做成开关（有些站点靠这些属性维持布局）                                                             |

### 5.2 必须改造的做法（事实 → 建议 + 理由）

| 该扩展的做法（事实）                                                | Snapword 建议                                                   | 理由（判断）                                                                      |
| ------------------------------------------------------------------- | --------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| **悬停即翻译**（`onMouseenter` 与 `onClick` 同绑 `openIconCard()`） | **只保留点击**，hover 仅做强弱视觉反馈（`scale(1.04)` 之类）    | 鼠标划过就发请求，等于用户没有表达意图就产生费用；LLM 场景下成本与延迟都不可接受  |
| 28px 圆形图标、可点击区域就是 28px                                  | 视觉 24–28px，**热区扩到 ≥ 32px**（透明 padding 或伪元素扩展）  | 桌面鼠标精度与可访问性；扩展本身在 28px 上已经偏小                                |
| 选区变化 120ms 去抖 + 无最小长度                                    | 沿用 120ms 去抖，**加最小长度门槛（如 ≥ 2 字符或 ≥ 1 个词）**   | 单击产生的折叠选区、误拖产生的 1 字符选区会白跑一次请求                           |
| 没有 Esc 关闭                                                       | **加 Esc 关闭**（卡片聚焦时）                                   | 键盘用户没有退出路径                                                              |
| 无暗色适配（卡片恒白）                                              | 跟随 `prefers-color-scheme`                                     | 深色站点上白卡片刺眼                                                              |
| 无入场/退场动画                                                     | 建议 120–160ms 的 `opacity + scale` 入场                        | 纯 `v-if` 硬切会显得"闪"                                                          |
| 卡片内放语言对下拉 + 基础/高级 + 会员锁                             | **不放语言切换和会员入口**，语言在设置里定                      | 卡片是"读当前结果"的面，不是设置面；会员引导对 Snapword 无意义                    |
| 输入框翻译用「连打 3 个空格」触发                                   | 不建议沿用                                                      | 隐式手势难发现、易误触；Snapword 若做输入框翻译，建议显式按钮或快捷键             |
| 整页翻译有字幕、图片翻译、信息高亮等多条链路                        | 建议**只做划词 + 整页对照**两条链路                             | 每条链路都是独立的维护与规则成本                                                  |
| 站点规则表用「正则 pattern + 十余个选择器字段」硬编码数百站点       | 建议**先只做通用规则 + 用户级站点排除**，把站点特化当作后续增量 | 规则表是最容易腐化的资产（`account-16a22510.js` 里仅 `specificRules` 就占上千行） |
| 悬浮球默认关闭且有一次强制迁移                                      | 若做悬浮球，默认关闭是正确选择                                  | 页面级常驻控件容易被用户视为侵入                                                  |

### 5.3 落地顺序建议（判断）

1. 先做「圆点 → 卡片」最小闭环（点数几何 + shadow DOM + 点击触发 + Esc/外部点击关闭 + 站点排除），这一层不依赖整页引擎；
2. 再做整页对照（DFS 切块 + 占位符 + 兄弟节点插入 + 属性标记 + 视口懒加载 + 队列），先只支持 `paragraph` 对照；
3. 最后补动态内容（MutationObserver + 兜底重扫）与「仅译文」模式（源节点隐藏/回滚），这两块最容易写出死循环与回滚不干净的问题。

---

## 6. 迁移到自建 LLM 的差异点

> 本节目标侧事实由本任务下发（已在 Snapword 仓库内核实，未逐行复验）；扩展侧事实来自第 2–3 节。凡属判断均标注「判断」。

### 6.1 Snapword 目标侧现状（事实）

- **模型接入口径**：只支持 OpenAI 兼容接口，用户自填 Base URL / Key / 模型名（`docs/specs/PRD.md` S-7）；端点拼接规则见 `packages/main/src/services/protocol-adapter.service.ts` L138-141——末尾已含 `/chat/completions` 则原样使用，否则追加。
- **主翻译链路是流式补全**（`POST {baseUrl}/chat/completions`，`stream: true`）；语境决策等辅助链路为非流式（同文件 L89-95、L244-430）。
- **长文本分段参数**（`docs/contracts/prompt-contract.md` §9）：分段阈值 3,000 字符、单请求目标 1,500 字符、总字符上限 20,000、请求分段上限 15、**并发 3**、token 估算 `ceil(chars/4)`；失败重试 1 次；分段不发送 context；占位符保护与还原在句子模式生效（同文件 §6）。
- **模型服务商是「服务商池 + 场景指派」**（ADR-0013；IPC 通道 `CONFIG_PROVIDER_*` / `CONFIG_UPDATE_MODEL_ASSIGNMENTS`，见 `packages/shared/src/constants/ipc-channels.ts`）。
- **产品边界**：PRD N-11 明确「整页 / 全文自动翻译」属浏览器扩展能力范畴，本产品不做；PRD 第 75 行、E-12 处也把网页内划词场景指向浏览器扩展——这正是现在新做扩展的动机。
- **桌面端密钥由 Electron 主进程持有**（`secret-storage.service.ts`，加密存 `secrets.json`），**当前没有对外 HTTP/WebSocket 接口**。

### 6.2 逐项差异（事实 vs 判断）

| 维度                 | 扩展的做法（事实）                                                                                                                                                                | Snapword 的约束（事实/判断）                                                           | 影响（判断）                                                                                                                                                                                      |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **批量与并发**       | 队列限流：youdao 并发 10（10 req/s）、youdaollm 并发 7（7 req/s）；每块一次请求，句级模式才有 `buildSentenceBatch` 批量通道                                                       | 分段口径：阈值 3,000 字符、目标 1,500 字符/请求、总上限 20,000、最多 15 段、**并发 3** | 整页翻译若逐块请求，段落数远超 15；必须先把页面文本**归并成分段批次**再发，否则会撞上「请求分段上限 15」与并发 3 的硬约束。判断：整页翻译需要独立的「页面级聚合器」，不能直接复用句子模式的分段器 |
| **流式返回**         | **非流式**：`await` 整串回来后 `innerHTML` 一次性写入，写缓存也在之后                                                                                                             | 主链路是 SSE 流式（`stream: true`），辅助链路非流式                                    | 判断：整页场景建议**关掉流式**（按段非流式），因为逐块渲染 + 流式会让页面文字反复跳动；但划词卡片应保留流式（首字延迟体感更好）。需要扩展侧支持两种模式                                           |
| **错误重试**         | 重试 `retries`（默认 2），退避 `min(random × 1000 × 2^n, 60000)`，单请求 30s 超时；失败块可点击重试                                                                               | 分段链路失败重试 1 次                                                                  | 判断：扩展侧的重试次数应少于桌面端风格（LLM 按 token 计费，重试即重复计费）；建议「1 次自动重试 + 手动重试」，并把 30s 超时对齐到模型实际首 token 时间                                            |
| **成本与配额**       | 无本地配额概念；有 `initTranslationCount` 消费计数（youdao 3000 / youdaollm 200）与 SVIP 门槛；`resolveAllowedEngine` 对非会员做引擎降级                                          | 用户自付 Key；token 估算 `ceil(chars/4)`；分段总上限 20,000 字符                       | 判断：扩展必须在**发请求前**做成本可见性（预计段数/字符数），并提供「整页翻译前确认」或「每日额度」；否则一次误触就可能触发数百请求                                                               |
| **CORS**             | 无 CORS 问题：请求都由扩展自身发起（`host_permissions: ["<all_urls>"]` + `declarativeNetRequest`），且服务端是有道自有域名                                                        | 桌面端无对外接口；扩展若要直连用户自填的 Base URL，会遇到第三方端点的 CORS 策略        | 判断：这是三条候选路径里**最大的技术分水岭**——直连端点只在「用户填的是允许浏览器跨域的网关」时可用                                                                                                |
| **鉴权**             | 有道自有登录态 + `credentials: "include"` + MD5 签名（`genVipStatusParams` 里对 `keyfrom/keyid/yduuid/sign` 排序签名）                                                            | 桌面端 API Key 存在 `secrets.json`（加密），扩展侧没有等价的安全存储                   | 判断：扩展若直连端点，Key 会落在 `chrome.storage`（默认可被同扩展上下文读取，且随配置同步可能上云）——安全等级低于 Electron 的加密存储                                                             |
| **隐私与本地化**     | 埋点齐全：`track()` 事件 + `_rlog` 单点日志（含 `current_url`、`referrer`、imei、`ne_info` cookie 账号）；翻译内容**会发到有道服务端**；另有本地缓存（`get`/`set` 到 background） | Snapword 是本地优先、用户自带 Key                                                      | 判断：扩展不应复用「上报页面 URL + 选中文本摘要」这类埋点；缓存策略也需要明确「译文是否落本地、是否随浏览器同步」                                                                                 |
| **占位符与行内标签** | `<b0></b0>` 占位符 + `getHtml()` 回填 `outerHTML`；`config.preservePageFormulas` 保护公式                                                                                         | 占位符保护与还原在**句子模式**生效（`prompt-contract.md` §6）                          | 判断：整页翻译要复用同一套占位符契约，否则链接/粗体会被模型吃掉；这需要与 `prompt-contract` 对齐占位符语法                                                                                        |
| **模型选择**         | 单引擎二选一（`youdao` / `youdaollm`），非会员降级                                                                                                                                | 服务商池 + 场景指派（不同场景可指派不同模型）                                          | 判断：扩展应把「整页翻译」和「划词翻译」当作两个场景，各自可指派模型——这比扩展的"页面上有 LLM 追加按钮"更干净                                                                                     |
| **长文上限**         | 无显式总字符上限；有 `translationQueue` 队列 + 视口懒加载自然限流                                                                                                                 | 总上限 20,000 字符、单请求 1,500 字符                                                  | 判断：整页翻译必然超出 20,000 字符上限，扩展侧需要自己的「页面分批 + 优先级」策略，**不能指望服务端分段器兜住**                                                                                   |

### 6.3 三条候选路径（待决策，均为判断）

| 路径                                      | 形状                                                          | CORS                                                                                                           | 鉴权/密钥保管                                                         | 离线可用性                         | 商店审核                                                                                                                                    | 主要风险                                                                                                                          |
| ----------------------------------------- | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| **A. 扩展直连用户自填的 OpenAI 兼容端点** | 扩展内保存 Base URL / Key / 模型名，直接 `fetch`              | 取决于端点是否允许浏览器跨域；不允许则不可用                                                                   | Key 落在扩展 storage，安全等级低；需明示「Key 保存在本机明文/可同步」 | 网络通即可用；桌面端不必启动       | 需声明 `host_permissions`（用户自填域名难以预先声明，可能要 `<all_urls>` 或 `optional_host_permissions`），审核关注「远程代码」与宽主机权限 | 判断：**实现最简单，但 CORS 与密钥保管是两个硬伤**；且与桌面端配置不同源（用户要填两次）                                          |
| **B. 桌面端新开本地回环 HTTP 服务做代理** | Electron 主进程监听 `127.0.0.1:<port>`，扩展 `fetch` 本地接口 | 回环地址可被网页上下文访问，需处理 CORS 预检（扩展 origin 为 `chrome-extension://<id>`，需显式允许）与端口探测 | Key 仍只在桌面端加密存储，扩展不接触密钥（最佳）                      | 依赖桌面端运行；未启动时需优雅降级 | 主机权限可限定为 `http://127.0.0.1/*`，审核风险最低                                                                                         | 判断：**安全与体验最佳，但需要给桌面端新增一个对外接口面**（当前明确"没有对外 HTTP/WS 接口"），等于扩大了桌面端的攻击面与发布耦合 |
| **C. 云端中转**                           | 扩展 → Snapword 云端 → 用户配置的模型                         | 无（自有域名可控）                                                                                             | 需要账号体系与云端密钥托管，与「本地优先、用户自带 Key」定位冲突      | 必须联网                           | 审核最容易                                                                                                                                  | 判断：**与产品定位冲突最大**，且引入服务端成本与合规责任                                                                          |

**倾向（判断，非结论）**：短期用 A 打通功能验证（把「仅支持允许跨域的端点」写进前置条件），中期评估 B，因为只有 B 能同时满足「密钥不进浏览器」与「不引入服务端」。这条选择应在 ADR 中落定，而不是在扩展实现里默认。

---

## 7. 调研限制

1. **未实测**：全程只读静态产物，未登录、未发真实翻译请求、未在浏览器里观察真实渲染；所有"行为"结论来自事件绑定与状态机代码，非运行期观察。
2. ~~**CSS 未能全量解析**~~（父任务复核后消除）：`assets/index-316ec26a.css` 已用 `grep -c -o` 整体扫描，`yd-translate-container` / `yd-wrapper-block` / `hc-card` / `yd-highlight` / `dy-tran-visited` / `prefers-color-scheme` **全部 0 命中**，命中主体是 Element Plus 的 `.el-*` 类。即：该文件是 popup/options 侧样式，与注入页面无关，**不存在因未解析而丢失的页面内 UI 事实**。页面内样式全部来自 JS 内联 `styles` 字符串与运行期注入字符串。
3. ~~**译文块完整样式缺失**~~（已部分消除）：基础注入样式已在 3.7「补充」量化（尺寸、边距、动画曲线、loader 颜色）。仍缺的是 18 个外观预设的逐项色值。
4. **权限用途未确认**：`declarativeNetRequest`、`offscreen`、`alarms`、`scripting` 的调用点未读到。
5. **规则表未穷举**：`specificRules` 站点规则数量多（`account-16a22510.js` 中占上千行），本文只引用了全局规则与少数代表性站点规则。
6. **版本绑定**：结论仅对应 `1.1.20`；该扩展迭代较快（存在 `floatingBallDefaultOffMigrated` 这类一次性迁移），后续版本行为可能变化。
7. **目标侧事实来自任务下发**：第 6 节中 Snapword 侧参数（分段、并发、PRD 边界、密钥存储）由父任务提供并已声明在仓库核实，本文未逐行复验。

---

## 8. 参考文件

| 文件                                     | 用途                               | 本次读到的关键内容                                                                                                                                                                                                                                             |
| ---------------------------------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `manifest.json`                          | 扩展清单                           | 版本 1.1.20、MV3、三段 content_scripts（含 `all_frames`、YouTube MAIN world）、commands（`translate`/`inputTrans`/`informationHighlight`/`_execute_action`）、permissions、`web_accessible_resources`（含 `huaci*` 模块与 `toolbar-page-*.png`）、`sandbox` 页 |
| `assets/index.ts-5453c9c6.js`            | content script 主逻辑（25,191 行） | 划词图标与卡片（`huaciTranslatorIcon.ce`）、输入框图标、块级图标、整页翻译引擎（DFS/占位符/队列/MutationObserver/IntersectionObserver/回滚）、消息路由、字幕链路                                                                                               |
| `assets/userConfig-9311474b.js`          | 默认配置与样式生成                 | `defaultConfig`、`localDefaultConfig`、`TRANSLATION_STYLE_PRESETS`、`buildTranslationStyleCss`、悬浮球配置、信息高亮配置、URL 支持判定                                                                                                                         |
| `assets/account-16a22510.js`             | 站点规则与队列参数                 | `rules.globalRules`（含 `.notranslate` 注释）、`rules.specificRules`（代表性站点）、`OldQueueSetting`（并发 10 / 7）、账号与会员判定                                                                                                                           |
| `assets/huaciDisabledSites-03baf232.js`  | 站点关闭规则                       | `Rule.getRule()` 的完整规则字段、`isHuaciSiteDisabled`、`getHuaciSiteKey`、`clearHuaciSiteRule`                                                                                                                                                                |
| `assets/huaciSiteExclusions-9c40509b.js` | 站点排除名单                       | `HUACI_SITE_EXCLUSIONS_KEY`、`parseHuaciSiteExclusions`、`isHuaciSiteExcluded`、`mutateHuaciSiteExclusions`                                                                                                                                                    |
| `assets/inlinePlaceholders-b2b2d44a.js`  | 占位符工具                         | `normalizeInternalPlaceholders` / `stripInternalPlaceholders`                                                                                                                                                                                                  |
| `assets/str.ts-8a16bad1.js`              | `document_start` 注入的埋点        | `_rlog` 单点日志、`trackSingleLog` 消息、`data-rlog` 点击监控                                                                                                                                                                                                  |
| `assets/index-23634095.js`               | 依赖库                             | CryptoJS 打包（与本次结论无关，已排除）                                                                                                                                                                                                                        |
| `assets/index-752c5480.js`               | 依赖库                             | browserify crypto（与本次结论无关，已排除）                                                                                                                                                                                                                    |
| `assets/index-250b1a1d.js`               | 依赖库                             | Element Plus Icons Vue（与本次结论无关，已排除）                                                                                                                                                                                                               |
| `assets/index-316ec26a.css`              | 共享样式（317KB 单行）             | 已复核：`yd-*` / `hc-card` / `prefers-color-scheme` 全 0 命中，主体为 Element Plus `.el-*`，即 popup/options 侧样式，与注入页面无关（见第 7 节限制 2）                                                                                                         |
| `src/popup/index.html`                   | Popup 入口                         | 标题「弹出框」、加载的模块清单（含 `huaciDisabledSites`、`service`、`account`）                                                                                                                                                                                |
| `src/options/index.html`                 | Options 入口                       | 标题「设置」、加载 `OfficialTopNav`、`huaciSiteExclusions*`、`userConfig`                                                                                                                                                                                      |
