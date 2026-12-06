# ADR-0009：Monochrome Swallow Editorial 视觉方向与 3 Tab IA（含浮卡 440×320 与历史落库）

- 状态：已取代（superseded by [ADR-0010](0010-editorial-paper-shell-and-command-palette-ia.md)）
- 日期：2026-12-02
- 相关：`docs/specs/PRD.md`（v3.1 · §2.5 Backlog）、`packages/renderer/docs/DESIGN.md`（Monochrome Swallow Editorial）、`docs/specs/interaction-spec-v2.md`（v2.2）、`docs/contracts/data-model.md`（v2.2 · §4.6a）、[ADR-0006](0006-card-fixed-viewport-native-frameless.md)（部分取代）、`packages/shared/src/constants/window-geometry.ts`、`packages/main/src/db/schema.ts`、`packages/main/src/services/history.service.ts`、`packages/renderer/docs/prototypes/`

## 背景

P6 发版前，产品的界面语言与信息架构在实机使用中暴露出四类问题：

1. **视觉底座与产品场景不匹配**：Paseo 双主题（Claude Light 暖奶油 + Paseo Dark 深青绿）与 Bento 卡片堆叠是仪表盘式后台语言，而 Snapword 是「读文章时随手查词」的桌面词典工具，需要刊物级留白与低干扰层级；双主题还让对比度校验矩阵翻倍，深色下主色前景仅 2.4–2.8:1，只能靠禁用规则回避。
2. **导航项过多**：4 项顶栏导航（翻译 / 历史 / 生词本 / 设置）中，「历史」本质是翻译页的附属回溯视图，被提升为一级目的地后既稀释了主任务，又需要独立页面的空白态与列表态。
3. **历史无回溯能力**：`packages/main/src/services/history.service.ts:11` 的 `private readonly maxItems = 20` 是内存数组，退出应用即清空；用户「查过但没收藏」的结果无法复查，与「单词/句子翻译可回溯」的用户预期冲突。
4. **浮卡视口偏紧**：ADR-0006 确立的 400×280 在新增「模式标签胶囊 + 三个静默图标动作」顶栏与 `2px` 语境左竖线的排版后，句子模式下正文可用高度不足以容纳 1–2 句译文 + 代码保护胶囊，频繁触发内部滚动。

## 决策

以定版原型 `packages/renderer/docs/prototypes/Snapword-Prototype.html`（已取代原 6 张草案画布 `01`–`06`）为视觉基准，一次性收敛以下五项。注意：本 ADR 固化的是**方向与信息架构**；原型已于 2026-12-05 **定版**（配色「燕子编辑部 · 纸感版 v3」，决策链见 `packages/renderer/docs/prototypes/polish-log.md`），可作为实现依据。页面细节的后续迭代不构成对决策的推翻；仅当触及下表五项方向时需要新开 ADR。

1. **视觉方向改为 Monochrome Swallow Editorial（浅色单主题）**：
   - 画布 `#FFFFFF` / 次级表面 `#FAFAFA` / 凹槽 `#F5F2EE`，唯一品牌强调色为栗棕 `#7D553B`（`§3.3 Chestnut 栗棕品牌阶`）；
   - 摒弃 Bento 卡片堆叠，改用 `1px` 柔和发丝线分隔与刊物级留白；
   - **暗色模式与任何主题切换入口移入 `PRD.md` §2.5 Backlog**；正文/辅助/弱化文字组合全部通过 WCAG AA（≥ 4.5:1）。
2. **IA 收敛为 3 Tab + 历史抽屉**：
   - 顶栏 `48px`，仅 `翻译 | 生词本 | 设置` 三个文本标签（激活项底部 `2px` `#7D553B` 下划线）；
   - 取消独立「历史」Tab，改为翻译页右上角入口或 `Ctrl+H` 从右侧滑出 **`420px` 历史抽屉**，覆盖右栏局部，不新建第 4 个窗口；
   - `Ctrl+K` 命令面板指令集同步去掉「切换主题」。
3. **浮卡几何升级为 `440×320`，取代 ADR-0006 §1 的基准尺寸**：
   - 数值单点定义在 `packages/shared/src/constants/window-geometry.ts` 的 `CARD_WINDOW_WIDTH` / `CARD_WINDOW_HEIGHT`（ADR-0008 §3），规格文档只写不变量与指针，不复制数字；
   - 低分屏/高缩放夹限规则沿用 ADR-0006：`height = Math.min(320, Math.floor(workArea.height * 0.45))`；
   - **固定视口、原生无边框（`transparent: false` + `frame: false` + `hasShadow: true`）、零 `card:resize` 重排三项决策继续有效**，仅基准尺寸被取代。
4. **翻译历史改为本地 SQLite 持久化**：
   - 新增 `translation_history` 表（本地上限 **500 条**，写入同事务按 `(created_at ASC, rowid ASC)` FIFO 淘汰最旧记录）；
   - **不进入备份导出/导入，不参与云同步**（过程性本地档案，无软删除墓碑）；
   - 取代内存 20 条实现（`history.service.ts`），列定义与 DDL 以 `packages/main/src/db/schema.ts` 与 Drizzle 迁移为准（`data-model.md` §4.6a）。
5. **本期裁减项移出范围**：朗读（TTS）、音标（IPA）展示、历史与生词本 CSV/JSON 导出、翻译页「在悬浮卡片预览」四项统一归入 `PRD.md` §2.5 Backlog；`vocabulary.phonetic_us` / `phonetic_uk` 列仅为迁移兼容保留。

## 后果

- **规格先行，实现待落地**：本 ADR 落地时，PRD v3.1 / interaction-spec v2.2 / DESIGN.md / data-model v2.2 / 本 ADR 已定稿，但代码仍是旧态——双主题机制（`antd-theme.ts`、`useTheme.ts`、`applyColorScheme`）、`window-geometry.ts` 的 400/280、内存历史 20 条、4 项顶栏导航均未改动。这批差异以「目标态」身份登记在 `docs/progress-checklist.md` 的 `C-05` 行，实现进度不以其为依据视为已完成。
- **`window-geometry.ts` 成为几何唯一数值真源**：`card-fixed-viewport-spec.md` 中的 `400×280` 字面值全部改为指针（ADR-0008 §3），后续调尺寸只改常量 + 迁移断言，不复制到文档。
- **对比度校验矩阵减半**：单主题后 `pnpm` 侧的对比度脚本只需校验浅色一组，深色禁用规则（`text-primary` 写小号正文）随暗色模式一起进入 Backlog。
- **历史占用磁盘**：`translation_history` 引入本地明文 SQLite 增长（上限 500 条、`vocabulary` 语境片段 ≤300 字符），隐私说明需在 `PRIVACY.md` 同步「翻译历史本地留存、不进备份」口径。

## 备选方案

- **保留双主题、只换配色**：改动最小，但 Bento + 双主题的对比度矩阵与两套槽位维护成本继续存在，且暗色下主色前景依旧过不了 4.5:1。
- **保留独立「历史」Tab**：少一层抽屉交互，但 4 项导航与「翻译」主任务争抢注意力，且历史页需要独立的空态/筛选/列表三套布局。
- **历史继续内存实现、仅把上限提到 500**：零迁移成本，但退出即清，与「复查查过的句子」用户故事直接冲突。
- **浮卡维持 `400×280`**：不必改常量与全部规格断言，但新画布的顶栏 + 语境竖线 + 底栏动作下，句子模式必须默认滚动，与「1–2 句常规翻译一屏读完」验收冲突。
- **把浮动预览/朗读等裁减项做成开关而非 Backlog**：保留能力但增加设置项与测试面；本期以发版收敛优先，选择移出范围。
