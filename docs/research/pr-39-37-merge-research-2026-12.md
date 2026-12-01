# PR #39 与 PR #37 合并冲突及风险调研报告

> 调研日期：2026-12-01  
> 调研基线：基于仓库当前远端引用与只读推演（`git merge-tree --write-tree`、`git diff`、`git show`、`git log`、`git reflog`），未切换工作区分支或修改任何受版本控制文件  
> 涉及 PR：[#24](https://github.com/BanShan-Alec/Snapword/pull/24)（`fix/selection-capture-and-card-display`）、[#37](https://github.com/BanShan-Alec/Snapword/pull/37)（`docs/compare-translation-flow`）、[#38](https://github.com/BanShan-Alec/Snapword/pull/38)（`feat/ux-refactor-variant-c`）、[#39](https://github.com/BanShan-Alec/Snapword/pull/39)（`chore/sync-temp5`）

---

## 1. 调研结论摘要

1. **Git 文本冲突只是表象，真正的高危风险在于「语义与架构重复造轮子」**：
   - 若将 PR #39（`origin/chore/sync-temp5`）先合入 PR #38（`origin/feat/ux-refactor-variant-c`），再合入 PR #37（`origin/docs/compare-translation-flow`）：
     - 第一步（`#38 + #39`）实测 **9 个文件**产生 Git 冲突；
     - 第二步面对的 `#38` 与 `#37` 实测 **15 个文件**产生 Git 冲突，`#39` 与 `#37` 实测 **9 个文件**产生 Git 冲突，三方共同修改的交集达 **12 个核心文件**。
2. **三大阻断级架构/语义冲突（即使 Git 自动合并成功也会导致编译失败、运行时缺陷或规格自相矛盾）**：
   - **环境变量边界重构（PR #39 vs PR #38/#37）**：PR #39 彻底删除了 `build/lib/env.ts` 的 `loadRepoEnv`/`getRepoEnvValue`、`packages/main/vite.config.ts` 的 `ALLOWED_ENV_KEYS`/`__ENV_DEFAULTS__` 以及 `packages/main/src/env.ts` 的 `getEnv()`，改用 `EL_*` 前缀白名单 + `__BUNDLED_RUNTIME_ENV__`；而 PR #38 与 PR #37 均在 `packages/main/vite.config.ts`、`env.d.ts`、`translation.service.ts`、`config.service.ts` 中直接读写 `__ENV_DEFAULTS__.SNAPWORD_*`。直接合并会立即触发 TypeScript 编译失败及运行时默认值失效。
   - **API Key 安全存储与模型配置双轨撞车（PR #38 vs PR #37）**：PR #38（Issue #35）在 `ConfigStore`（`config.json`）中新增 `apiKeyCipher` + `SecretService` + `CONFIG_SET_API_KEY`/`CONFIG_CLEAR_API_KEY` + `TRANSLATION_TEST_CONNECTION`，且在 `ADR-0007` 与 `TranslationService` 中规定优先级 **`环境变量 > 用户配置 > 内置默认`**；而 PR #37（Issue #20）新增独立 `secrets.json`（`SecretStorageService`）+ `apiKeyStatus`/`judgeKeyStatus`（脱敏预览）+ `CONFIG_UPDATE({ apiKey, judgeApiKey })` + `CONFIG_TEST_CONNECTION` + `vocab.db` `setting` 表双层同步 + `BackupService`，且在 `ConfigService` 与 `settings-models-backup-spec.md` 中规定优先级 **`设置页 > 环境变量 > 默认值`**。**两套实现 100% 互斥，不能并存。**
   - **配置日志脱敏与 UI 规范背离（隐形炸弹）**：`#38 + #39` 自动合并后的 `ConfigService.updateConfig` 仍保留 `this.logger.info('App config updated:', input)`；一旦并入 PR #37 的明文入参 `input.apiKey` / `input.judgeApiKey`，未脱敏日志会把明文密钥直接写入磁盘日志。此外，PR #38 升级了 Bento 16/10/6 圆角令牌、`StatusTag`、40/60 翻译工作区与卡片去原文框，而 PR #37 仍沿用旧单栏翻译页、`Tag color="blue|green"`、卡片单词模式保留 `CardSourceText` 等旧布局。
3. **当前本地仓库状态澄清**：`H:\snapword` 当前停在 `chore/sync-temp5`（PR #39），系开发者于 `2026-12-01 18:08:30` 从 `main` 切出同步 temp5 所致；PR #38（`feat/ux-refactor-variant-c`）未在本目录检出，PR #37（`docs/compare-translation-flow`）独占挂在独立 worktree `H:/worktrees/snapword/t3-a7aecd34-59b1b526ec88bb73` 中。开始任何合并前，必须先拍板「当前分支」目标究竟是 **PR #38**、**`main`** 还是 **新建集成分支**，以及 **#38 与 #37 在凭据/模型/UI 上以谁为单一真源**。

---

## 2. 分支拓扑与 Git 一手事实

### 2.1 分支血缘拓扑图

```mermaid
gitGraph
  commit id: "10d9dab (origin/main, PR #22)"
  branch fix/selection-capture-and-card-display
  checkout fix/selection-capture-and-card-display
  commit id: "731c36a..f636f59..04be986 (5 commits)"
  commit id: "4018fd5 (PR #24 倒数第2提交)"
  branch docs/compare-translation-flow
  checkout docs/compare-translation-flow
  commit id: "a1a72c9 (PR #37: 两阶段查词/双层设置/备份)"
  checkout fix/selection-capture-and-card-display
  commit id: "6e7446d (PR #24 最终提交: 竞态与主题同步)"
  branch feat/ux-refactor-variant-c
  checkout feat/ux-refactor-variant-c
  commit id: "4a21b92..1f60433 (PR #38: 18 commits)"
  checkout main
  branch chore/sync-temp5
  checkout chore/sync-temp5
  commit id: "cc0228b..5aba33c (PR #39: 8 commits)"
```

### 2.2 分支与 PR 精确台账

| 分支 / PR                                                                                           | Head SHA  | Base   | 相对 `origin/main` 提交数                | 共同祖先（`merge-base`）                     | 当前检查状态（CI）                            |
| --------------------------------------------------------------------------------------------------- | --------- | ------ | ---------------------------------------- | -------------------------------------------- | --------------------------------------------- |
| `origin/main`                                                                                       | `10d9dab` | —      | 0                                        | —                                            | —                                             |
| PR [#24](https://github.com/BanShan-Alec/Snapword/pull/24) `fix/selection-capture-and-card-display` | `6e7446d` | `main` | 7                                        | `10d9dab`（vs `main`）                       | 6 passed，mergeable                           |
| PR [#39](https://github.com/BanShan-Alec/Snapword/pull/39) `chore/sync-temp5`                       | `5aba33c` | `main` | 8                                        | `10d9dab`（vs `main`/`#24`/`#38`/`#37`）     | 6 passed，AI Code Review pending，mergeable   |
| PR [#38](https://github.com/BanShan-Alec/Snapword/pull/38) `feat/ux-refactor-variant-c`             | `1f60433` | `main` | 25（含 #24 全部 7 提交 + 18 新提交）     | `6e7446d`（vs `#24`），`4018fd5`（vs `#37`） | 6 passed，AI Code Review cancelled，mergeable |
| PR [#37](https://github.com/BanShan-Alec/Snapword/pull/37) `docs/compare-translation-flow`          | `a1a72c9` | `main` | 7（含 #24 前 6 提交 + `a1a72c9` 1 提交） | `4018fd5`（vs `#24`/`#38`）                  | 6 passed，AI Code Review failed，mergeable    |

### 2.3 关键事实澄清

1. **为什么 `H:\snapword` 当前停在 `chore/sync-temp5`？**
   - 只读核查 `git reflog --date=iso` 显示：`17:11:07` 在 `feat/ux-refactor-variant-c` 提交 `1f60433`（PR #38）；`17:51:49` 从 `feat/ux-refactor-variant-c` 切回 `main`；`18:08:30` 从 `main` 切出 `chore/sync-temp5`，并在 `18:10:24`–`18:40:40` 完成了 PR #39 的 8 个提交（最终 `5aba33c`）。
   - 当前两个 worktree 均无未提交改动：`H:\snapword` 干净停在 `chore/sync-temp5`；`H:/worktrees/snapword/t3-a7aecd34-59b1b526ec88bb73` 干净停在 `docs/compare-translation-flow`（PR #37）。`git stash list` 为空。
2. **「当前分支」的四种候选解释与影响**：
   - **解释 1（大概率本意）：`feat/ux-refactor-variant-c`（PR #38）**——线程历史主分支。若目标是将 PR #39 与 PR #37 都整合进 UX 重构成果，应在基于 `feat/ux-refactor-variant-c` 的分支（或直接在该分支）推进。
   - **解释 2：`main`**——所有 4 个开放 PR 的目标基线。若用户实指先合 PR #39 到 `main`、再合 PR #37 到 `main`，那么 PR #38 仍会在之后面临与 `main`（已含 #39 + #37）的同量级冲突，且需要先决定 PR #24 的去向。
   - **解释 3：`chore/sync-temp5`（字面当前检出分支）**——把 PR #39 合入 `chore/sync-temp5` 为空操作；若直接把 PR #37 合入 `chore/sync-temp5`，结果将缺失 PR #38 全部 UX 重构与 `6e7446d` 修复。
   - **解释 4：新建集成分支（推荐操作形态）**——从 `origin/feat/ux-refactor-variant-c`（或先合入 #39 的 `main`）拉出新分支（如 `feat/integrate-ux-sync-lookup`）统一解决语义冲突与跑通全量门禁，避免在合并未定稿前污染 PR #38 或 PR #39 的远端历史。
3. **PR #24 提交差异（`4018fd5` vs `6e7446d`）的影响**：
   - PR #38 完整包含 PR #24 的全部 7 个提交（`731c36a..6e7446d`）。
   - PR #37 基于 PR #24 的倒数第二个提交 `4018fd5` 分出，**缺少 `6e7446d`**（`fix(card): 修复 notice 状态残留、卡片加载竞态与主题底色同步`）。
   - `6e7446d` 修改了 5 个文件：`e2e/window-state.spec.ts`、`packages/main/src/modules/native-theme.module.ts`、`packages/main/src/modules/window/card-window.module.ts`（删除 `getCurrentAction`、修复 `pendingAction` 与 `did-finish-load` 竞态）、`packages/main/test/card-window.test.ts`、`packages/renderer/src/features/card/hooks/useCardTranslation.ts`（`notice` 动作时中止在途请求并重置 `error`/`isSlow`/`isStopped`）。
   - 若基于 `#38` 合入 `#37`，前 4 个文件 `#37` 未改动，可无损保留 `6e7446d` 修复；唯独 `useCardTranslation.ts` 在 `#38` 与 `#37` 均被修改（见下文 §4.3），合并时**必须保留 `6e7446d` 的 `notice` 状态清理逻辑**。若脱离 `#38` 直接把 `#37` 合入 `main`，则必须连同 PR #24（含 `6e7446d`）一起合入或补 cherry-pick `6e7446d`。

---

## 3. Git 文本冲突实测矩阵（`git merge-tree --write-tree`）

以下均使用 Git 2.53 只读命令 `git merge-tree --write-tree` 对真实提交树执行三方合并推演：

### 3.1 各组合推演总览

| 推演路径            | Merge-Tree 命令组合                                                                                  | 退出码 / 状态       | 冲突文件数 | 精确冲突文件列表                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------- | ---------------------------------------------------------------------------------------------------- | ------------------- | ---------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **路径 A-1**        | `origin/feat/ux-refactor-variant-c` (#38) + `origin/chore/sync-temp5` (#39)                          | `EXIT: 1`（有冲突） |      **9** | `packages/main/src/env.d.ts`、`packages/main/vite.config.ts`、`packages/renderer/docs/DESIGN.md`、`packages/renderer/src/components/layout/Header/index.tsx`、`packages/renderer/src/features/settings/components/SettingsCard/index.tsx`、`packages/renderer/src/features/settings/index.tsx`、`packages/shared/src/constants/window-geometry.ts`、`packages/shared/src/schemas/config.ts`、`scripts/dev.ts`                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **路径 A-2a**       | `origin/feat/ux-refactor-variant-c` (#38) + `origin/docs/compare-translation-flow` (#37)             | `EXIT: 1`（有冲突） |     **15** | `packages/main/src/controllers/config.controller.ts`、`packages/main/src/services/config.service.ts`、`packages/main/src/services/translation.service.ts`、`packages/preload/src/index.ts`、`packages/renderer/src/features/card/index.tsx`、`packages/renderer/src/features/settings/components/SettingsCard/index.tsx`、`packages/renderer/src/features/settings/hooks/useAppConfig.ts`、`packages/renderer/src/features/settings/index.tsx`、`packages/renderer/src/features/translation/components/TranslationResult/index.tsx`、`packages/renderer/src/features/translation/index.tsx`、`packages/renderer/src/locales/en-US/messages.po`、`packages/renderer/src/locales/zh-CN/messages.po`、`packages/shared/src/constants/ipc-channels.ts`、`packages/shared/src/schemas/config.ts`、`packages/shared/src/types/api.ts` |
| **路径 A-2b / B-2** | `origin/chore/sync-temp5` (#39) + `origin/docs/compare-translation-flow` (#37)                       | `EXIT: 1`（有冲突） |      **9** | `packages/main/src/env.d.ts`、`packages/main/src/services/config.service.ts`、`packages/main/vite.config.ts`、`packages/renderer/src/features/settings/hooks/useAppConfig.ts`、`packages/renderer/src/features/settings/index.tsx`、`packages/renderer/src/locales/en-US/messages.po`、`packages/renderer/src/locales/zh-CN/messages.po`、`packages/shared/src/constants/window-geometry.ts`、`scripts/dev.ts`                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **路径 B-1**        | `origin/main` + `origin/chore/sync-temp5` (#39)                                                      | `EXIT: 0`（无冲突） |      **0** | Fast-forward 无冲突                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| **对照组 1**        | `origin/fix/selection-capture-and-card-display` (#24) + `origin/chore/sync-temp5` (#39)              | `EXIT: 1`（有冲突） |      **4** | `packages/main/src/env.d.ts`、`packages/main/vite.config.ts`、`packages/shared/src/constants/window-geometry.ts`、`scripts/dev.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| **对照组 2**        | `origin/fix/selection-capture-and-card-display` (#24) + `origin/docs/compare-translation-flow` (#37) | `EXIT: 0`（无冲突） |      **0** | Git 可自动合并（但 `useCardTranslation.ts` 需语义复核 `6e7446d`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

### 3.2 三方文件修改交集（3-Way Overlap）

通过 `git diff --name-only` 交叉比对三者改动面，同时被 **PR #39、PR #38（含 #24）、PR #37** 修改的文件共 **12 个**（是步骤 1 解决后步骤 2 必然再次碰头的区域）：

1. `packages/main/src/env.d.ts`
2. `packages/main/vite.config.ts`
3. `packages/main/src/services/config.service.ts`
4. `packages/shared/src/schemas/config.ts`
5. `packages/shared/src/constants/ipc-channels.ts`
6. `packages/shared/src/types/api.ts`
7. `packages/preload/src/index.ts`
8. `packages/renderer/src/features/settings/components/SettingsCard/index.tsx`
9. `packages/renderer/src/features/settings/hooks/useAppConfig.ts`
10. `packages/renderer/src/features/settings/index.tsx`
11. `packages/renderer/src/locales/en-US/messages.po`
12. `packages/renderer/src/locales/zh-CN/messages.po`

### 3.3 路径 A 各冲突文件精确区块性质

- **#38 + #39 冲突区块（9 处）**：
  - `packages/main/src/env.d.ts` & `packages/main/vite.config.ts`：#38 在 `EnvKey`/`ALLOWED_ENV_KEYS` 追加了 `SNAPWORD_API_*`；#39 删除了 `EnvKey`/`ALLOWED_ENV_KEYS`/`__ENV_DEFAULTS__`/`__ENV_PREFIX__`，改为 `RUNTIME_ENV_KEYS`（`EL_*`）与 `__BUNDLED_RUNTIME_ENV__`、新增 `__BUILD_REPO_ROOT__`。
  - `packages/shared/src/schemas/config.ts`：`configBaseSchema` 与 `configSchema` 末尾，#38 新增 `dotShowLogo/dotInverted/apiBaseUrl/apiModel/apiKeyCipher/hotkey`；#39 新增 `autoLaunch`。
  - `packages/renderer/src/features/settings/components/SettingsCard/index.tsx` & `settings/index.tsx`：#38 将单张 `SettingsCard` 重构为 5 组 Bento 卡片并接入 `onSetApiKey`/`onClearApiKey`/`onTestConnection`；#39 在旧 2 列网格内新增 `autoLaunch` 开关与 `autoLaunchStatus` 提示。
  - `packages/renderer/src/components/layout/Header/index.tsx`：#38 移除右侧副标题改放居中 `Ctrl+K` 命令面板触发条；#39 将旧副标题替换为 `appTagline()`（`@/lib/brand`）。
  - `packages/renderer/docs/DESIGN.md`：#38 升级品牌基线与 Bento 规范导致 §0/§1/§3/§7–§9 变化；#39 增量同步 §3 次要图标例外、新增 §5 recipes、§8 动效独立成章（章节编号整体错位）。
  - `packages/shared/src/constants/window-geometry.ts`：#38 将卡片几何改为 `400×280` 固定视口（`CARD_WINDOW_WIDTH=400`, `CARD_WINDOW_HEIGHT=280`, `CARD_WINDOW_MAX_WORK_AREA_RATIO=0.45`）；#39 将更新窗口基准宽度改为 `UPDATER_WINDOW_WIDTH=700` 并新增 `UPDATER_WINDOW_MIN_WIDTH=480`/`UPDATER_WINDOW_MIN_HEIGHT=380`，同时保留了旧卡片常数 `CARD_WINDOW_DEFAULT_HEIGHT=240`/`0.7`。
  - `scripts/dev.ts`：#38（来自 #24）在 `env.ts` import 下方插入 `copyNativeAddon`；#39 将 `applyRepoEnv, loadRepoEnv` 重构为 `ensureRepoEnv`（并改写端口读取为 `DEV_RENDERER_PORT`/`DEV_MAIN_INSPECT_PORT`/`DEV_RENDERER_CDP_PORT`）。

- **#38 + #37 新增的核心冲突区块（除上述重合文件外）**：
  - `packages/main/src/controllers/config.controller.ts`、 `packages/preload/src/index.ts`、`packages/shared/src/constants/ipc-channels.ts`、`packages/shared/src/types/api.ts`：#38 在 `config` 域新增 `CONFIG_SET_API_KEY`、`CONFIG_CLEAR_API_KEY`，在 `translation` 域新增 `TRANSLATION_TEST_CONNECTION`；#37 在 `config` 域新增 `CONFIG_TEST_CONNECTION` 及 `PERSONAS_*`、`BACKUP_*` 通道。
  - `packages/main/src/services/config.service.ts`：#38 加入 `pushDotAppearance`；#37 将 `ConfigService` 改造成带 `SettingRepository`、双层同步（`syncFromDatabase`）、`secretStorageService`（`secrets.json`）、`buildKeyStatus`、`getEffectiveModelRuntimeConfig()` 及脱敏日志的复杂服务。
  - `packages/main/src/services/translation.service.ts`：#38 新增 `refreshCredentials()` 与 `testConnection(TranslationTestConnectionInput)`（OpenAI ping）；#37 全面引入 `JudgeProvider`（`typesafe`/`openai`）、`dictService` 两阶段查词、`resolveRuntimeConfig()` 与分流 `testConnection(TestConnectionInput)`（`primary`/`judge`）。
  - `packages/renderer/src/features/card/index.tsx`：#38 新增 `autoPinNotice` 浮条、单词模式移除 `<CardSourceText />`、`<div className="card-content-fade">` 淡入包裹、`CardBottomBar` 传入 `initialText`/`onRetranslate`；#37 保留单词模式 `<CardSourceText />`、向 `<CardWordResult />` 传入 `phase={lookupPhase}`。
  - `packages/renderer/src/features/translation/index.tsx` & `TranslationResult/index.tsx`：#38 改为 `lg:grid-cols-[2fr_3fr]` Bento 双栏并传递 `isFavorite`/`onToggleFavorite`；#37 保留单栏布局并传递 `lookupPhase`、新增命中义项置顶高亮。
  - `packages/renderer/src/features/settings/hooks/useAppConfig.ts`：#38 暴露 `handleSetApiKey`/`handleClearApiKey`/`handleTestConnection(translation.testConnection)`；#37 暴露 `isTestingConnection` 与 `handleTestConnection(config.testConnection)`（#39 还额外引入 `autoLaunchStatus`）。
  - `packages/renderer/src/locales/{zh-CN,en-US}/messages.po`：三方均增删词条，文本块紧密相邻必冲突，需先解决源码后重跑 `pnpm i18n:extract` 并合并翻译。

---

## 4. 重点子系统深度语义与架构冲突剖析

### 4.1 环境变量体系重构（PR #39 vs PR #38 / PR #37）

| 维度                              | PR #39 (`chore/sync-temp5`)                                                                                                                                                                                                                  | PR #38 (`feat/ux-refactor-variant-c`)                                                                                                                             | PR #37 (`docs/compare-translation-flow`)                                                                                          |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| 根环境加载器 (`build/lib/env.ts`) | 仅导出 `ensureRepoEnv` / `resetRepoEnvCacheForTest`（删除 `loadRepoEnv`/`getRepoEnvValue`/`applyRepoEnv`）                                                                                                                                   | 使用 `loadRepoEnv` / `getRepoEnvValue` / `applyRepoEnv`                                                                                                           | 同 #38（含 #24）                                                                                                                  |
| 运行时白名单机制                  | `packages/shared/src/constants/env.ts` 定义 `RUNTIME_ENV_PREFIX = 'EL_'` 与 `RUNTIME_ENV_KEYS`（4 个 `EL_*` 键），由 `packages/main/vite.config.ts` 打入 `__BUNDLED_RUNTIME_ENV__`，启动时由 `hydrateBundledRuntimeEnv()` 回填 `process.env` | `packages/main/vite.config.ts` 定义 `ALLOWED_ENV_KEYS`（7 键，含 3 个 `SNAPWORD_API_*`），注入 `__ENV_DEFAULTS__` + `__ENV_PREFIX__`；`env.ts` 提供 `getEnv(key)` | `ALLOWED_ENV_KEYS` 扩至 11 键（追加 4 个 `SNAPWORD_JUDGE_*`），注入 `__ENV_DEFAULTS__`                                            |
| 主进程业务代码读取方式            | 删除 `getEnv()`；`csp.ts`、`sentry.module.ts`、`updater.service.ts`、`env.ts` 全改读 `process.env.EL_*`                                                                                                                                      | `translation.service.ts` 读 `process.env.SNAPWORD_API_*` 与 `__ENV_DEFAULTS__.SNAPWORD_API_*`                                                                     | `config.service.ts`（`readEnvDefault`）与 `translation.service.ts` 均读 `process.env.SNAPWORD_*` 与 `__ENV_DEFAULTS__.SNAPWORD_*` |
| `.env` / `.env.example`           | 删 `ENV_PREFIX=APP_`，改为 `EL_DISTRIBUTION_CHANNEL`、`EL_SENTRY_DSN`、`EL_API_BASE_URL`、`EL_SYSTEM_CODE`；`.env` 已迁为 `EL_` 前缀（保持本地业务密钥隔离）                                                                                 | 沿用 `ENV_PREFIX=APP_`（仅 #24/.env）                                                                                                                             | `.env.example` 沿用 `ENV_PREFIX=APP_`，并在中部新增 4 个 `SNAPWORD_JUDGE_*`                                                       |

**语义/编译阻断点**：
1. `#38` 与 `#37` 在 `translation.service.ts` 与 `config.service.ts` 引用了全局常量 `__ENV_DEFAULTS__`。合并 PR #39 后 `__ENV_DEFAULTS__` 和 `EnvKey` 被移除，`pnpm typecheck` 将直接报错。
2. PR #39 提交 `654b2db` 明确确立了「**保持本地业务密钥隔离**、不带 `EL_` 前缀的变量严禁进入打包产物运行时白名单」的原则：
   - **API Key 类（`SNAPWORD_API_KEY`、`OPENAI_API_KEY`、`SNAPWORD_JUDGE_API_KEY`）绝对不应该打包进 `__BUNDLED_RUNTIME_ENV__`**（否则密钥会被硬编码进 ASAR 产物）；本地开发期通过 `scripts/dev.ts` 调用 `ensureRepoEnv()` 即可注入 `process.env`，测试或桌面启动通过外部环境变量或设置页 `safeStorage` 注入。
   - **非密钥默认配置（`SNAPWORD_API_BASE_URL`、`SNAPWORD_API_MODEL`、`SNAPWORD_JUDGE_PROVIDER`、`SNAPWORD_JUDGE_BASE_URL`、`SNAPWORD_JUDGE_MODEL`）**：在代码中已经有明确的硬编码默认值兜底（`https://token.sensenova.cn/v1`、`sensenova-6.8-flash-lite`、`https://api.typesafe.ai`、`jev-latest`），因此合并时**直接去除对 `__ENV_DEFAULTS__` 的依赖、统一只读 `process.env.*`（或按需决定是否升格为 `EL_*`）是最干净安全的解法**。
3. **隐性构建风险**：`packages/main/src/env.ts` 在 `#38` 未修改、在 `#39` 被大幅改写（删 `getEnv`），所以 Git 自动合并会直接采用 `#39` 的 `env.ts`；若合并人员在解决 `vite.config.ts` 冲突时保留了旧 `ALLOWED_ENV_KEYS` 却没留意 `env.ts` 已被替换为 `hydrateBundledRuntimeEnv()`，会导致 `csp.ts` / `sentry.module.ts` / `updater.service.ts` 全部读到空字符串！

---

### 4.2 设置页、配置契约与凭据存储（PR #38 vs PR #37 vs PR #39）

这是本次三方合并**重叠最严重、冲突最本质**的核心子系统。三者对比如下：

| 能力维度                   | PR #38 (`feat/ux-refactor-variant-c`)                                                                                                                 | PR #37 (`docs/compare-translation-flow`)                                                                                                                                                                          | PR #39 (`chore/sync-temp5`)                                                                                    |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| **API Key 存储载体**       | `SecretService`（`secret.service.ts`）加密为 base64 后**直接写入 `config.json` 的 `apiKeyCipher` 字段**                                               | `SecretStorageService`（`secret-storage.service.ts`）写入**独立 `secrets.json`**（`apiKeyEncrypted` / `judgeKeyEncrypted` / `deviceId` / `settingMigrated`），且不可用时抛 `ErrorCode.SECURE_STORAGE_UNAVAILABLE` | 无（不涉及凭据）                                                                                               |
| **渲染层感知形态**         | `AppConfig` 暴露 `apiKeyCipher` 密文字段；前端通过 `Boolean(appConfig.apiKeyCipher)` 判断是否已配置                                                   | `AppConfig` **不暴露密文**，仅暴露脱敏结构 `apiKeyStatus` & `judgeKeyStatus`（`{ configured, masked, source: 'saved' \| 'env' \| 'unset' }`）                                                                     | 无                                                                                                             |
| **凭据更新 IPC**           | 新增 `CONFIG_SET_API_KEY`（`config:set-api-key`）和 `CONFIG_CLEAR_API_KEY`（`config:clear-api-key`）                                                  | 复用 `CONFIG_UPDATE`（`updateConfigInputSchema` 扩展可选明文写入字段 `apiKey` / `judgeApiKey`，传 `''` 清空）                                                                                                     | `CONFIG_UPDATE` 更新 `autoLaunch`                                                                              |
| **连通测试 IPC**           | `TRANSLATION_TEST_CONNECTION`（`translation:test-connection`），在 `translation.controller.ts` 注册，仅测单模型                                       | `CONFIG_TEST_CONNECTION`（`config:test-connection`），在 `config.controller.ts` 注册，支持 `target: 'primary' \| 'judge'`（TypeSafe `/v1/models` 或 OpenAI ping）                                                 | 无                                                                                                             |
| **凭据优先级（重大冲突）** | **`环境变量 > 用户配置 > 内置默认`**（`ADR-0007` 与 `TranslationService.refreshCredentials()`）                                                       | **`设置页 > 环境变量 > 默认值`**（`ConfigService.getEffectiveModelRuntimeConfig()` 与 `settings-models-backup-spec.md`）                                                                                          | 无                                                                                                             |
| **双层存储与备份迁移**     | 无（仅 `config.json`）                                                                                                                                | `ConfigService` 注入 `SettingRepository`，启动时 `syncFromDatabase()` 将可同步项同步至 `vocab.db` `setting` 表；`BackupService` 依赖 `secretStorageService` 读写 `apiKey`/`judgeApiKey` 与 `deviceId`             | 无（仅 `config.json`）                                                                                         |
| **Settings UI 架构**       | `SettingsCard` 重构为 **5 组 Bento 卡片**（外观与语言 / 取词与圆点外观+实时预览 / 翻译接口 / 热键与白名单 / 托盘与窗口 / 软件更新），单组件自包含渲染 | `SettingsFeature` 纵向堆叠 4 张卡：`SettingsCard`（旧 2 列网格 + 单词查词链路选择）+ `ModelConfigCard`（双槽位+测试+脱敏 Tag）+ `PersonasCard` + `BackupCard`                                                     | `SettingsCard`（旧 2 列网格）新增 `autoLaunch` 开关 + `autoLaunchStatus` 系统拦截 Warning Tooltip + 免安装提示 |

**关键语义风险分析**：
1. **不能同时保留两套 Key 存储与两套 TestConnection**：
   - PR #37 的 `BackupService`（导出/导入加密凭据）、`ConfigService.syncFromDatabase()`（`deviceId`、`settingMigrated`）、`ModelConfigCard`（双槽位 `apiKeyStatus`/`judgeKeyStatus`）**强依赖 `SecretStorageService`（`secrets.json`）**；
   - PR #38 的 `SecretService` 仅用于单槽位 `apiKeyCipher`，没有 `deviceId`、没有 `judge` 槽位、没有脱敏预览 `masked`、也不支持区分 `saved` vs `env` 来源。
   - **架构判定**：`SecretStorageService`（`secrets.json`）功能严格超集覆盖 `SecretService`（`apiKeyCipher`），且不把 DPAPI 密文通过 IPC 暴露给渲染层，安全性与 PR #37 备份/同步闭环兼容性更优；若采用 `SecretStorageService`，需废除 PR #38 的 `secret.service.ts`、`apiKeyCipher`、`CONFIG_SET_API_KEY`/`CONFIG_CLEAR_API_KEY`、`TRANSLATION_TEST_CONNECTION` 以及同步改写 `ADR-0007`。
2. **凭据优先级矛盾必须由产品/架构拍板**：
   - PR #38 的理由（`ADR-0007`）：环境变量用于开发/CI 调试临时覆写已保存的设置；
   - PR #37 的理由（`config.service.ts`）：用户在设置页显式填写并加密保存的模型 Key 应覆盖 `.env` 里自带的默认体验 Key（否则用户在设置页配了自己的 Key 却因 `.env` 里有环境变量而不生效！）。
3. **ConfigService 密文/明文日志泄露隐患**：
   - `e96d4e8`（`#38 + #39` 自动合并）保留了 `this.logger.info('App config updated:', input)`；若并入 PR #37 的 `updateConfigInputSchema`（入参带明文 `apiKey`/`judgeApiKey`），**必须**采用 PR #37 的脱敏日志写法（`{ ...plainPatch, apiKeyUpdated, judgeApiKeyUpdated }`），严禁打印 `input`。
4. **Hotkey 与 AutoLaunch 整合**：
   - PR #38 在 `config.controller.ts` 的 `CONFIG_UPDATE`/`CONFIG_RESET` 中调用 `getCardWindowModule().reregisterHotkey(...)` 并有「热键与白名单」卡片；
   - PR #39 在 `ConfigService.updateConfig/resetConfig` 调用 `autoLaunchService.setAutoLaunch(...)`、`main/src/index.ts` 启动校验 `autoLaunchService.checkStartupStatus(...)`、`useAppConfig.ts` 拉取 `system.getAutoLaunchStatus`；
   - 这两块功能互不冲突，可以完整并入统一后的 `SettingsCard`（建议按 PR #38 的 Bento 分组架构重新安放：外观与语言、取词与圆点外观、单词查词链路、主翻译与决策模型、翻译角色、热键与白名单、托盘与开机自启、备份与迁移、软件更新）。

---

### 4.3 翻译流水线、卡片窗口与主窗口翻译页（PR #38 vs PR #37）

| 维度                                                             | PR #38 (`feat/ux-refactor-variant-c`)                                                                                                                                                                                                                     | PR #37 (`docs/compare-translation-flow`)                                                                                                                                                                                             | 语义冲突判定                                                                                                                                                                                                                            |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **翻译卡片结构 (`card/index.tsx`)**                              | 单词模式**不渲染 `<CardSourceText />`**（`mode === 'sentence' && text`）；新增 `autoPinNotice` 顶部轻提示；包裹 `<div className="card-content-fade">` 交叉淡入；`CardBottomBar` 新增 `CardEditBubble` 改词气泡原地重译（`initialText` + `onRetranslate`） | 单词模式仍渲染 `<CardSourceText />`；向 `<CardWordResult />` 传 `phase={lookupPhase}`；无改词气泡与 `autoPinNotice`                                                                                                                  | **交互叠加需谨慎**：合并时应保留 #38 的去原文框、改词气泡与 `autoPinNotice`，同时向 `CardWordResult` 透传 `phase={lookupPhase}`；注意核对 `card-fixed-viewport.test.ts` 与 `card-edit-bubble.test.ts` 断言                              |
| **卡片状态 Hook (`useCardTranslation.ts`)**                      | 包含 PR #24 `6e7446d` 修复（`notice` 时 abort 请求并清理 `error`/`isSlow`/`isStopped`），新增 `autoPinNotice`、`dismissAutoPinNotice`                                                                                                                     | **缺失 `6e7446d`**；新增 `lookupPhase`（`idle`/`local_ready`/`decided`/`fallback`）、`hasLocalWordResultRef`、订阅 `onLocalReady`/`onDecided`、`saveFavorite` 优先保留 `matched_index` 义项                                          | 必须以 `#38`（含 `6e7446d`）为底叠加 `#37` 的两阶段订阅与收藏逻辑；同时注意 `#38` 改词气泡 `triggerTranslate` 重新查词时重置 `lookupPhase`/`hasLocalWordResultRef`（#37 已在 `triggerTranslate` 内处理）                                |
| **卡片单词结果 (`CardWordResult/index.tsx`)**                    | 未修改（沿用 #24）                                                                                                                                                                                                                                        | 支持四态渐进渲染（静态灰条占位禁 shimmer）、`matched_index` 义项高亮前置、词典来源徽章、`offline_context` 降级提示                                                                                                                   | **无代码冲突**，但设计规范有轻度漂移：#37 使用了 `<Tag color="blue">` 与 `rounded-md`（需评估是否按 #38 `DESIGN.md` 改为 `StatusTag` / `rounded-control`）                                                                              |
| **卡片几何 (`window-geometry.ts` vs `card-window.module.ts`)**   | `400×280` 固定视口；新增 `exceedsDragThreshold(>6 DIP)` 自动 `auto_pin`；支持从配置注册/重注册热键                                                                                                                                                        | 继承 `4018fd5`（旧 `card-window.module.ts`），`window-geometry.ts` 仍为 `400×280`                                                                                                                                                    | #39 `window-geometry.ts` 仍保留旧 `CARD_WINDOW_WIDTH=420`；合并时**必须保留 #38 的卡片常数 + #39 的 Updater 常数**                                                                                                                      |
| **主窗口翻译页 (`translation/index.tsx` & `TranslationResult`)** | 改为 **40/60 Bento 双栏**（`lg:grid-cols-[2fr_3fr]`），消费 `pendingReplay`（从历史带回编辑），右栏结果舞台新增朗读与单词收藏按钮（`isFavorite`/`onToggleFavorite`）                                                                                      | 沿用单栏 `<AppCard>`，新增 `lookupPhase`、义项置顶、`Tag color="blue"` 语境命中标签、`offline_context` 标注                                                                                                                          | 必须保留 #38 的 40/60 Bento 双栏、`pendingReplay` 与收藏/朗读按钮，同时合入 #37 的 `lookupPhase` 与两阶段结果渲染；注意 #37 新增的 `Tag color="blue"`/`green`（`TranslationResult` 与 `ModelConfigCard`）与 #38 `DESIGN.md` §3 规范冲突 |
| **主进程翻译引擎 (`translation.service.ts`)**                    | `refreshCredentials()` + 单模型 `testConnection`；**注意 `TranslationService` 直接在 `this.apiKey/baseURL/model` 实例字段上刷新**                                                                                                                         | `resolveRuntimeConfig()` 按次动态读取 `configService.getEffectiveModelRuntimeConfig()`（支持 `fetchFn` 单测隔离）+ 两阶段本地词典（`DictService`）+ `JudgeProvider`（`typesafe`/`openai`）+ `persona` 注入 + 双槽位 `testConnection` | #37 的 `resolveRuntimeConfig()` 设计更优（避免 #38 已知的并发串扰缺陷），且能完整承接两阶段查词与双模型测连；只需注意移除 `__ENV_DEFAULTS__` 引用并确认 Key 优先级方向                                                                  |

---

### 4.4 数据库与 Drizzle 迁移（PR #37 独有，但与 `ConfigService` 强耦合）

- **Git 事实**：PR #38 与 PR #39 均未触及 `packages/main/src/db/`、`packages/main/drizzle/` 或 `packages/main/src/modules/db.module.ts`。
- **PR #37 改动**：
  - `packages/main/src/db/schema.ts` 新增 `personas` 表及 Drizzle 迁移 `packages/main/drizzle/20261125170955_burly_agent_zero/`。
  - `packages/main/src/db/repository.ts` 新增 `PersonaRepository` 与 `SettingRepository`。
  - `packages/main/src/modules/db.module.ts` 启动时依次调用 `initDatabase()` → `personasService.ensureInitialized()` → `configService.syncFromDatabase()`，并在 `will-quit` 关闭 `dictService.close()`。
- **语义联动风险**：`configService.syncFromDatabase()` 会把 `vocab.db` `setting` 表中的 `ui.theme`、`ui.language`、`lookup.mode`、`api.model` 等 9 项可同步偏好回填到 `ConfigStore`。注意 PR #38 新增的本机偏好（`dotShowLogo`、`dotInverted`、`hotkey`）与 PR #39 新增的 `autoLaunch` 均属**本机特性**，不应加入 `SYNCABLE_SETTING_KEYS`，以免跨设备污染；在合并 `ConfigService` 时必须保证它们继续保留在 `ConfigStore`（`config.json`）且不被 `syncFromDatabase()` 覆盖。

---

### 4.5 打包、脚本、构建测试与 E2E

| 文件 / 模块                                                           | PR #39 改动                                                                                                                   | PR #38 改动                                                                                                | PR #37 改动                                                                  | 合并注意项                                                                                                                                                                         |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `package.json`                                                        | 补 `author.url`                                                                                                               | 无                                                                                                         | 新增 `"dict:build": "tsx scripts/build-dict-db.ts"`                          | 三者非同区或互补，可全部保留                                                                                                                                                       |
| `build/electron-builder.ts`                                           | 新增 `afterPack` 钩子 `ensureAppUpdateConfig` 补齐 `app-update.yml`                                                           | 无                                                                                                         | `extraResources` 新增 `resources/dict` → `dict`（`ecdict-core.db`，5.06 MB） | 两项都必须保留；注意 `verify-postbuild.ts` 的 `MAX_ASAR_SIZE_MB=10` 门禁（词典走 `extraResources` 不进 asar，不会超阈值，但建议合后实测 `pnpm build:unpack` + `verify-postbuild`） |
| `scripts/dev.ts` / `scripts/build.ts` / `scripts/verify-postbuild.ts` | 全部迁至 `ensureRepoEnv()`；`dev.ts` 改为 `parseOptionalPort` 读 `.env` 端口；`verify-postbuild.ts` 强制检查 `app-update.yml` | `scripts/dev.ts`（来自 #24）在 `writeBundle` 调用 `copyNativeAddon()`                                      | 同 #24                                                                       | `scripts/dev.ts` 冲突需**同时保留** #39 的 `ensureRepoEnv`+端口解析 与 #24/#38 的 `copyNativeAddon()`                                                                              |
| `packages/renderer/vite.config.ts` & `.config/vitest.config.ts`       | 注入 `__APP_INFO__: JSON.stringify(APP_DISPLAY)`；vitest 纳管 `build/tests/**/*.test.ts`                                      | 无                                                                                                         | 无                                                                           | 需确保合并后 `__APP_INFO__` 在 vitest 与 renderer 构建中同时生效                                                                                                                   |
| `e2e/first-screen.spec.ts` & `e2e/updater.spec.ts`                    | URL 匹配从 `'updater'` 精准改为 `'entries/updater'`；更新窗口断言对齐 `Snapword`、700×460、下载/关闭交互                      | 将点击「设置」Tab 从 `getByRole('tab')` 改为 `[data-testid="nav-settings"]`（适配方案 C `Segmented` 导航） | 无                                                                           | **双方修改互补且必须共存**：既要用 `[data-testid="nav-settings"]` 才能在方案 C 下切到设置页，又要用 `'entries/updater'` 与新版断言匹配 PR #39 的更新窗口                           |
| `e2e/window-state.spec.ts`                                            | URL 匹配改 `'entries/updater'`                                                                                                | 包含 #24 `6e7446d` 对 `window-state.spec.ts` 的调整                                                        | 缺少 `6e7446d`                                                               | `#38 + #39` 已可自动合并                                                                                                                                                           |

---

### 4.6 多语言（i18n）与文档/规则同步

1. **i18n（`zh-CN/messages.po`、`en-US/messages.po`）**：
   - PR #39（更新窗口/开机自启）、PR #38（方案 C/命令面板/取词外观/翻译接口/热键）、PR #37（两阶段查词/双模型/角色/备份）均新增了大量词条。
   - **操作注意**：不要手动逐行解 `.po` 文本冲突。应在全部 `.ts/.tsx` 源码合并完毕后，保留两边的已有英译映射，执行 `pnpm i18n:extract` 重新抽取，并补全缺失英译后通过 `pnpm i18n:check`。
   - **已知偏差提醒**：PR #38 的卡片组件（`CardHeader`、`CardBottomBar`、`CardEditBubble`、`CardNotice`）为适配 Vitest SSR 单测无 Lingui 宏转换而沿用硬编码中文；PR #37 的 `CardWordResult` 亦为硬编码中文，但 `ModelConfigCard` / `PersonasCard` / `BackupCard` 使用了 `t` 宏。
2. **规则与设计文档（`DESIGN.md`、`AGENTS.md`、ADR 与 Specs）**：
   - `packages/renderer/docs/DESIGN.md`：PR #38 与 PR #39 对 §5–§9 的章节编号不同（#38 §6=状态标签/组件封装，#39 §5=组件 recipes、§8=动效独立成章），合并时必须统一章节编号与交叉引用，并校验 PR #37 新引入组件（`ModelConfigCard`、`PersonasCard`、`BackupCard`、`CardWordResult`、`TranslationResult`）是否违反 #38 `DESIGN.md` 的两条硬纪律：**禁止 `<Tag color="warning|success|error|blue|green">` 承载语义状态（改用 `StatusTag`）**、**统一使用 Bento 圆角令牌（`rounded-card` / `rounded-panel` / `rounded-control`）**。
   - `packages/renderer/AGENTS.md`（PR #39 新增 §5.3 铁律）：无边框窗口中叠在 `.drag-region` 上的浮层（`Dropdown` / `Popover` / `Tooltip`）必须将 `no-drag` 挂在浮层根节点（`rootClassName="no-drag"` / `overlayClassName="no-drag"`）。合并后需顺手复核 PR #38 新增的 `Header` 居中按钮、`CardHeader`、`CardBottomBar` / `CardEditBubble` 浮层是否满足此规则。
   - 架构决策冲突：`docs/adr/0007-translation-credentials-storage.md`（#38，记载 `apiKeyCipher` 存 `config.json` 且 `env > saved`）与 `docs/specs/settings-models-backup-spec.md`（#37，记载 `secrets.json` 且 `saved > env`）直接矛盾，**必须在同一集成 PR 内修正其中一份使全仓单一事实源一致**（符合根 `AGENTS.md` 红线 5）。

---

## 5. 合并顺序与集成策略建议（供 Grill-Me 决策）

### 5.1 为什么不建议直接在旧分支上盲目「串行 merge」

- 若把 PR #39 直接合进 PR #38，紧接着把 PR #37 合进来：虽然可分两步消化冲突，但 **12 个核心文件在两步里重复冲突/改写**（尤其是 `config.schema`、`config.service`、`vite.config.ts`、`SettingsCard`、`useAppConfig`、`.po`），且第一步若先改掉了 `env`/`SettingsCard`，第二步面对 PR #37 时仍然要推翻 PR #38 的 `SecretService` / `apiKeyCipher` / `TRANSLATION_TEST_CONNECTION` / 单栏 UI 等重资产。
- 反之，若先明确架构裁决，再按**「先底座、后特性、单集成点一次性收敛」**执行，可将返工降到最低。

### 5.2 推荐的整合策略选项

- **方案 1（推荐）：PR #39 先独立合并进 `main`，再在基于 `main` 的集成阶段整合 #38 与 #37**
  - **步骤**：
    1. PR #39（`chore/sync-temp5`）与 `main` **0 冲突**、且自身 CI 6 项全绿（仅差 AI Code Review 完成），可先独立合并入 `main`，确立 `EL_*` 环境边界、更新窗口与开机自启基线。
    2. 决定 PR #38 与 PR #37 在重叠领域（凭据存储、测连通道、Key 优先级、UI 规范）的裁决方案。
    3. 让 PR #38（已完整包含 PR #24）基于新 `main` 合并/变基并适配 `EL_*` + `autoLaunch` + 更新窗口；或从新 `main` 拉出集成分支依次合入 #38 与 #37，统一解决重迭模块后以单 PR 收敛（并关闭被吸收的旧 PR）。
- **方案 2：不先动 `main`，基于 `feat/ux-refactor-variant-c`（PR #38）新建集成分支 `feat/integrate-38-39-37`**
  - **步骤**：保持 `H:\snapword` 当前干净现场不动或仅在新建分支操作（同时注意独立 worktree `H:/worktrees/snapword/t3-a7aecd34-59b1b526ec88bb73` 仍占着 `docs/compare-translation-flow`，用 `origin/docs/compare-translation-flow` 合并即可，不要删除该 worktree）。
  - 先合入 `origin/chore/sync-temp5`（解决 9 个文件 + `env.ts` 移除 `__ENV_DEFAULTS__` 适配），跑通 `typecheck/lint/test`；
  - 再合入 `origin/docs/compare-translation-flow`（按 Grill-Me 裁决，以 PR #37 的 `SecretStorageService`/双模型/`DictService`/Drizzle 为数据与服务层底座，套入 PR #38 的 Bento 壳、40/60 工作区、卡片改词气泡与 `auto_pin`、热键配置）。

### 5.3 Grill-Me 阶段必须由用户拍板的 6 个关键决策点

1. **「当前分支」与 PR 合并目标**：你说的「把 PR #39 合并到当前分支，再把 PR #37 合并」，目标是推进 **PR #38（`feat/ux-refactor-variant-c`）**，还是合入 **`main`**，或是 **新开集成分支**？PR #39 是否可以先单独合进 `main`？
2. **API Key 存储架构二选一**：放弃 PR #38 的 `SecretService`（`apiKeyCipher` 存 `config.json` + `CONFIG_SET_API_KEY` + `TRANSLATION_TEST_CONNECTION`），全面统一到 PR #37 的 `SecretStorageService`（`secrets.json` + `apiKeyStatus`/`judgeKeyStatus` + `CONFIG_TEST_CONNECTION` + `BackupService`），是否确认？
3. **API Key 生效优先级裁决**：发生同时存在时，采用 PR #37 的 **`设置页保存 > 环境变量 > 默认值`**（用户界面填写能覆盖 `.env`），还是 PR #38 `ADR-0007` 的 **`环境变量 > 用户配置 > 默认值`**（方便开发调试覆盖）？
4. **环境变量 `SNAPWORD_*` 在 `EL_*` 架构下的归属**：`SNAPWORD_API_BASE_URL`、`SNAPWORD_API_MODEL`、`SNAPWORD_JUDGE_PROVIDER/BASE_URL/MODEL` 是彻底取消构建期打包内联（仅代码默认值 + 开发期 `.env` 注入 + 设置页配置），还是重命名为 `EL_SNAPWORD_*` 纳入 `RUNTIME_ENV_KEYS`？（两类 Key 均不进打包白名单以保证密钥隔离。）
5. **设置页与翻译页 UI 整合口径**：PR #37 新增的「单词查词链路」「主翻译与决策模型」「角色管理」「备份迁移」4 块设置功能，是否**全部重排进 PR #38 的 Bento 分组卡片风格**（并把 PR #37 的 `<Tag color="blue|green">` 统一改造为 `#38` `DESIGN.md` 的 `<StatusTag>` 与 `rounded-control`）？卡片单词模式保留 PR #38 的「**去掉 `<CardSourceText />` 原文框**」还是 PR #37 的保留原文框？
6. **测试与门禁范围**：合并完成后，除全量 `pnpm typecheck && pnpm lint && pnpm test && pnpm i18n:check && pnpm verify:prebuild` 外，是否要求连同 `pnpm build:unpack`（含 `verify-postbuild` 检查 `app-update.yml` + `ecdict-core.db`）和 Playwright `e2e`（`first-screen` / `updater` / `window-state`）全部跑通？
