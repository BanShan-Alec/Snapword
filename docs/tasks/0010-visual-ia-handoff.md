# 0010 · 视觉与 IA 交接任务卡（原型 → 代码）

> 本文件是 [ADR-0010](../adr/0010-editorial-paper-shell-and-command-palette-ia.md) 的实施拆解，把「定版原型 + `DESIGN.md` v3」切成 Agent 可独立验收的六道门。
> 上位依据：`DESIGN.md` v3（视觉真源）> `docs/specs/interaction-spec-v2.md`（交互真源）> `docs/contracts/`（契约真源）> 定版原型（视觉意图证据）。
> 任何阶段的具体数值与既有文档冲突时，**以 `DESIGN.md` 与 `docs/contracts/` 为准**，原型与旧 gate 文档一律不采信。

## 0. 真源清单（每张任务卡都要带进上下文）

| 角色                | 文件                                                                                                                                                                                                            |
| :------------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 视觉令牌 + 画布小节 | `packages/renderer/docs/DESIGN.md` §3（令牌）/ §4（六个画布小节）/ §5（组件与交互）、§6（提交前清单）                                                                                                           |
| 视觉意图证据        | `packages/renderer/docs/prototypes/Snapword-Prototype.html`（只读，**禁拷 class / hex**，见 DESIGN.md §3.6）                                                                                                    |
| 交互行为            | `docs/specs/interaction-spec-v2.md` v2.3                                                                                                                                                                        |
| 跨端契约            | `docs/contracts/architecture.md`、`data-model.md`（含 `translation_history`）、`prompt-contract.md`                                                                                                             |
| 术语                | `GLOSSARY.md`（`固定视口` = 440×320 DIPs，真源 `window-geometry.ts`）                                                                                                                                           |
| 包级纪律            | `AGENTS.md` 与四包各自 `AGENTS.md`                                                                                                                                                                              |
| **禁止读取**        | `packages/renderer/docs/prototypes/_archive/` 下 `design-spec.md` / `direction-approved.md` / `directions.md`（旧 3 Tab / `Ctrl+K` / `Ctrl+H` 门记录，已归档）；`docs/progress-checklist.md` 里 C-05 旧口径残留 |

## 1. 六道门

| 门   | 主题                  | 允许改的目录                                                                             | 必须绿的判据 |
| :--- | :-------------------- | :--------------------------------------------------------------------------------------- | :----------- |
| 门 0 | 冻结登记              | `docs/`（只加不删）                                                                      | 见 §2        |
| 门 1 | 令牌与颜色链路        | `packages/renderer/src/styles/`、`packages/main/src/modules/window/`                     | 见 §3        |
| 门 2 | 几何与数据契约        | `packages/shared/src/constants/`、`packages/main/src/db/`、`packages/main/src/services/` | 见 §4        |
| 门 3 | IA 骨架               | `packages/renderer/src/{app,features}/`                                                  | 见 §5        |
| 门 4 | 逐页落地（一页一 PR） | 单页 feature 目录                                                                        | 见 §6        |
| 门 5 | 视觉验收基线          | `e2e/`、`packages/renderer/tests/`                                                       | 见 §7        |

**门未绿不得开下一张卡**。门 1–5 每张卡都是独立 PR；**禁止把两门塞进一个 PR**。

## 2. 门 0 · 冻结登记（文档only，零代码）

| 字段         | 内容                                                                                                                                     |
| :----------- | :--------------------------------------------------------------------------------------------------------------------------------------- |
| **输入物**   | ADR-0010、`DESIGN.md` v3、定版原型                                                                                                       |
| **改动范围** | `docs/adr/0009*` 状态行、`docs/adr/0006*` 尺寸 supersede 行、`docs/progress-checklist.md` C-05 拆条、`README.md:97` 索引                 |
| **完成判据** | `grep -rn "未定版" docs packages/renderer/docs` 无命中；`grep -rn "3 Tab" docs README.md` 只剩 ADR-0009 正文（历史记录）；`pnpm lint` 绿 |
| **禁止**     | 不新增 ADR 正文、不改 `polish-log.md`、不碰 `packages/` 源码                                                                             |
| **风险**     | 状态行写错会让 ADR-0008 权威链断档（ADR 的 `status` 字段是下游索引与阅读路线的锚，没有机器校验兼容旧别名）                               |

## 3. 门 1 · 令牌与颜色链路

| 字段                 | 内容                                                                                                                                                                                                                                                                                                                                     |
| :------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **输入物**           | `DESIGN.md` §3.1–3.6 的完整表格（含实测对比度与限用范围）                                                                                                                                                                                                                                                                                |
| **前置换源（关键）** | `packages/renderer/src/styles/design-tokens.ts` 当前只是「主题模式入口」（`applyColorScheme` / `CSS_VAR_KEY`），**调色板不在这个文件**——它在 `styles/antd-theme.ts` 的 `claudeLightTheme`（浅色槽）与 Paseo Dark（深色槽）。本门的实质是：把 `cli/tokens` 的真源从「paseo ThemeConfig」搬到 `PALETTE` 常量表，`antd-theme.ts` 只做映射。 |
| **改动范围**         | `design-tokens.ts`（新增不可变 `PALETTE`）、`antd-theme.ts`（改映射、删深色槽）、`tokens.css`（`--window-bg` 改 `#F7F7F4`、`--window-fg` 改 `#141413`；删双主题过滤器）、`packages/main/src/modules/window/titlebar-overlay.ts`（原生层色值）与其单测                                                                                    |
| **完成判据**         | ① `grep -rn "paseo" packages/*/src packages/*/tests scripts --include=*.ts` 无命中；② `package.json` 无 `paseo-antd-themes`；③ `grep "f0ede2" packages` 无命中；④ `pnpm typecheck && pnpm lint && pnpm test` 绿；⑤ `--window-bg` 与 `claudeLightTheme.colorBgLayout` 一致性单测通过                                                      |
| **禁止**             | 不引入任何新依赖；不改 `DESIGN.md` 的令牌数值（要改先改文档、再改代码）；不留 `paseo` 兼容 shim                                                                                                                                                                                                                                          |
| **风险**             | `titlebar-overlay.ts` 是「原生层读不到 CSS 变量」的哨兵，改 renderer 忘了它会得到 Win11 标题栏色差；`scripts/verify-prebuild.ts:12` 的 `HEX_ALLOWLIST` 只白名单 `styles/design-tokens.ts`，且只扫 `.ts`——若令牌改落到 `tokens.css`，需同步扩白名单与扫描后缀，否则 verify 会误报或漏报                                                   |

## 4. 门 2 · 几何与数据契约

| 字段         | 内容                                                                                                                                                                                                                                                   |
| :----------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **输入物**   | `DESIGN.md` §4.2（`440×320`）、§4.3（圆点 `20px` / `48×48` 热区）→ 真源 `packages/shared/src/constants/window-geometry.ts`；`docs/contracts/data-model.md` §`translation_history`；ADR-0005（Drizzle）                                                 |
| **改动范围** | `window-geometry.ts:41,43`（`CARD_WINDOW_WIDTH/HEIGHT`）、几何相关单测与 e2e 断言、`packages/main/src/db/schema.ts`（新增表）、`packages/main/src/db/migrations/`、`packages/main/src/services/history.service.ts`（内存 20 条 → 落库）                |
| **完成判据** | ① `CARD_WINDOW_WIDTH === 440 && CARD_WINDOW_HEIGHT === 320`；② 全仓 `grep -rn "400\b" packages/main/src packages/shared/src` 无卡片尺寸残留；③ Drizzle 迁移可 `pnpm test` 跑通建表；④ 历史写入/读取/上限淘汰有单测；⑤ `pnpm typecheck && pnpm test` 绿 |
| **禁止**     | 不改 IPC 通道名与 `Result<T>` 形状（契约先行：先改 `@app/shared` schema，再改两侧）；不动 `translation_history` 之外的既有表                                                                                                                           |
| **风险**     | 几何常量被 main 与 renderer 双侧引用，改了尺寸必须同时查 `preload` 转发与 `e2e` 的窗口断言；迁移脚本是 `main` 打包产物的一部分，注意 `dist/index.cjs` 里 bundle 进 SQL                                                                                 |

## 5. 门 3 · IA 骨架

| 字段         | 内容                                                                                                                                                                                                    |
| :----------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **输入物**   | `DESIGN.md` §4.1（46px 顶栏 + 244px 可折叠侧栏 + 右侧内浮画布）、`interaction-spec-v2.md` 的 `Ctrl+P` 统一面板与 `Ctrl+N`                                                                               |
| **改动范围** | `packages/renderer/src/app/`（外壳、路由）、`features/`（顶栏项、侧栏、命令面板挂载）；**不做页面细部**                                                                                                 |
| **完成判据** | ① 顶栏项数 = 3（翻译/历史/设置），`grep -rn "Ctrl+K" packages/renderer/src` 仅剩输入框语义；② `Ctrl+P` / `Ctrl+Shift+P` / `#` / `>` 四种前缀行为有 e2e 覆盖；③ 侧栏折叠状态持久化；④ `pnpm test:e2e` 绿 |
| **禁止**     | 不在此门做页面视觉细部（留给门 4）；不引入路由库（现用自有路由，不得新增依赖）                                                                                                                          |
| **风险**     | 侧栏宽度与 `minWidth` 联动，折叠会改可用内容宽度；`interaction-spec-v2.md` 现已随 Wave 4 收口同步至 ADR-0010（移除旧 `Ctrl+K` / `420px` 抽屉口径）                                                      |

## 6. 门 4 · 逐页落地（一页一 PR）

**切分依据是 `DESIGN.md` 的小节，不是原型里的「画布」**——定版原型是单个 7630 行 HTML，没有画布可切。

| 卡  | 页面                                 | 真源小节                                      |
| :-- | :----------------------------------- | :-------------------------------------------- |
| 4a  | 翻译页（工作台 + 内浮画布）          | DESIGN.md §4.1、§5                            |
| 4b  | 翻译卡片（`440×320` 固定视口）       | §4.2、§3.7                                    |
| 4c  | 划词圆点（`20px` 圆 + `48×48` 热区） | §4.3                                          |
| 4d  | 翻译历史                             | `interaction-spec-v2.md` RM-03 + §4.1         |
| 4e  | 生词本 / 术语表                      | `interaction-spec-v2.md` RM-05 / RM-06 + §4.1 |
| 4f  | 设置 / 诊断 / 更新与关于             | §4.1、§4.4、`interaction-spec-v2.md` RM-08    |

每张卡六字段（照抄本表结构）：**输入物**（该页对应小节 + 原型截图）、**上下文文件**（`DESIGN.md` §3 令牌表 + `AGENTS.md`）、**完成判据**（该页截图基线 + `pnpm lint && pnpm typecheck && pnpm test` + `pnpm i18n:check`）、**边界**（只改该页 feature 目录，禁动 `app/` 外壳与其它 feature）、**禁止**（禁新增 npm 包、禁 `as any`、禁新增只做重导出的 `index.ts`、禁新建桶文件）、**风险**（`DESIGN.md` §6 提交前清单里的对比度与限用范围）。

## 7. 门 5 · 视觉验收基线

| 字段         | 内容                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| :----------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **输入物**   | 定版原型（真实手感基准）+ `DESIGN.md` §3 的实测对比度                                                                                                                                                                                                                                                                                                                                                                                           |
| **改动范围** | `e2e/`（或 `packages/renderer/tests/`）新增 `toHaveScreenshot` 用例与 `*-snapshots/` 基线目录；`playwright.config.ts` 的 `expect.toHaveScreenshot` 阈值                                                                                                                                                                                                                                                                                         |
| **完成判据** | ① 每个核心页面/窗口至少 1 张稳定截图（主窗口 `1280×800` 与 `960×640`、浮卡 `440×320`、更新窗 `700×460`）；② 基线文件入库（`e2e/visual-regression.spec.ts-snapshots/`）；③ `pnpm test:e2e` 绿且连续二次运行无 diff；④ 双层对比度验收机制落地并通过：`packages/renderer/tests/unit/design-tokens.test.ts` 色板 WCAG 对比度单测 + `e2e/visual-regression.spec.ts` 运行时 DOM 计算样式对比度与焦点环校验（替代单独的 `scripts/contrast-check.mjs`） |
| **禁止**     | 不改 `e2e` 超时与重试掩盖不稳定；不使用 `--update-snapshots` 掩盖真实差异                                                                                                                                                                                                                                                                                                                                                                       |
| **风险**     | Electron 窗口截图受 DPI / 字体渲染影响，需固定 `deviceScaleFactor` 与窗口尺寸；基线要按平台标记（Windows only）                                                                                                                                                                                                                                                                                                                                 |

> ⚠️ **后续演进（#86 / spec #74 收口）**：像素快照已在票据 #86 撤除——`e2e/visual-regression.spec.ts` 与其 `*-snapshots/` 基线已删除，改为三类可判定事实：几何（`getBoundingClientRect` 宽高/间距）、令牌（计算样式上的颜色/圆角/字号变量）与结构/交互/可访问性（DOM 层级、testid、键盘焦点、`role`/`aria`）。对应契约现在落在 `e2e/visual-contract.spec.ts`、`e2e/card-contracts.spec.ts` 与 `e2e/vocabulary-undo.spec.ts`；本节「截图基线 / `--update-snapshots`」的表述仅作为当时的门禁记录保留，不再作为验收方式。

## 8. 全局禁止清单（R1–R12，每张卡都适用）

1. 不得新增运行时依赖（尤其 UI 库）；不得引入 `paseo-antd-themes` 的回退路径。
2. 不得改动 IPC 通道名、`Result<T>` 形状与 preload 的 `window.api` 签名（契约先行：先改 `@app/shared`）。
3. 不得改 `DESIGN.md` 的令牌数值与限用规则；要改先改文档并在同一 PR 说明理由。
4. 不得新增只做重导出的 `index.ts` 或 `export *`（Biome `noBarrelFile` / `noReExportAll` 为 error）。
5. 不得使用 `as any` / `@ts-expect-error` 压制类型。
6. 日志必须走既有 logger，遵守 `.agents/rules/logging-specification.md`；日志落盘语言与格式不得改。
7. 所有新增 UI 文案必须走 LinguiJS（Source-as-Key），并补 `en` 英译；`pnpm i18n:check` 必须绿。
8. 不得改 `main` / `preload` 的构建形态（lib 输出 `dist/index.cjs`）与 `verify:prebuild` 的隔离规则。
9. 不得改提示词内容（`prompt-contract.md`），不得碰 `temperature=0` 等既定参数。
10. 不得删除或改写既有测试来让门变绿；只允许新增断言。
11. 不得改 `.config/` 全局配置来绕过检查（Biome / tsconfig / vitest 的放宽需单独 PR 说明）。
12. 不得从原型 HTML 拷贝 class 串、Tailwind 配置或硬编码 hex；只用 `--color-*` 令牌名。

## 9. 提交与回滚

- 每个门一个 PR，标题格式：`feat(renderer): 门 2 —— 卡片几何 440×320`（或 `refactor` / `docs`）。
- PR body 必须写「本门判据」与**实际执行的命令输出**（`pnpm typecheck && pnpm lint && pnpm test && pnpm verify:prebuild`）。
- 任一门的判据没全绿，PR 保持 draft，不用「后续 PR 补」当理由。
- 回滚粒度 = 单门单 PR：门 1（令牌）与门 3（IA）不可合并提交，否则回滚会连带。

---

**维护**：本文件随 ADR 变更同步更新；与 `DESIGN.md` 冲突时以 `DESIGN.md` 为准。新增门必须在 `docs/progress-checklist.md` 同时加对应 `C-xx` 条目。
