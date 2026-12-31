---

slug: upstream-sync-v1-16-4
spec_issue: "#166"
spec_branch: "spec/upstream-sync-v1-16-4"
upstream_base: "v1.15.4 (a63db9f)"
upstream_target: "v1.16.4 (3f8cc7b)"
run_mode: "PR mode"
---

## Problem Statement / 问题陈述

Snapword 的工程底座来自上游模板仓库 `electron-react-monorepo-template`（旧名 `temp5` / `electron-app-temp5`）。本地与上游没有 git 共同祖先，历次同步都是按上游发布 tag 区间做人工主题移植。上一次同步落点是上游 `v1.15.4`（本地 PR #46），此后上游已推进到 `v1.16.4`（38 个非 release 提交），积累了仓库结构收拢、依赖与 ESM 基线升级、通道即键 IPC 桥、updater 首帧语言与加载图标体验修复，以及 `pr-review` 工具的通用修复。

与此同时，Snapword 业务与治理体系已独立演进（纸感 v3 浅色单主题、`packages/capture-service`、`packages/extension` 网页翻译与扩展桥、ADR-0008 文档权威链、ADR-0015～0017 PR 与评审规则）。上游部分改动与本地现状存在硬冲突或重复往返（如中途先建再删的根级流程文档、先升再回滚的 Sentry 版本、文档站与 DevTools 扩展两个本地没有的大件、与纸感 updater 结构不符的骨架分支）。本地工程词汇表还与流程契约文档存在重复维护，需要借机收敛。

用户需要一次可追溯、可评审、可独立回滚的上游基座同步：不漏掉上游有真实价值的改进，不把与 Snapword 产品/平台/文档治理冲突的东西搬进来，并以仓库标准的 `implement-spec` 多 PR（PR 模式）交付，最终合入 `main` 的决定权保留在用户手中。

## Solution / 解决方案

以 `v1.15.4` 为基线、`v1.16.4` 为目标，按两端**净差异 + 本地现状对照**的方式选择性移植，不走 git merge 或逐 commit 盲搬。同步范围拆成 7 张有明确 `blocked_by` 依赖的 GitHub 子工单，挂在同一个 Spec 主 Issue 下；按 `implement-spec` 的 PR 模式创建规格分支 `spec/upstream-sync-v1-16-4` 与 Draft Spec PR 进度看板（指向 `main`），每个工单由独立实现子代理在独立 worktree 中以 Ticket PR 合入规格分支，收口修复经 Closing PR 进入规格分支。满足 Ready gate 后 Spec PR 转 Ready（不满足则保持 Draft 披露），最终合入 `main` 留待用户显式指令。

交付过程遵循 Snapword 本地契约优先于 `implement-spec` 技能默认规则的原则：以 `docs/contracts/pr-workflow.md` 与 ADR-0015～0017 为准（单次核实已完成的 Closing PR OCR、不留异步遗留 Issue、维护 `<!-- ocr-spec-rollup -->` 汇总评论、不轮询等待异步评审）。

## User Stories / 用户故事

1. 作为维护者，我希望从已确认的上次同步点 `v1.15.4` 按净差异对照到 `v1.16.4`，以便跳过「先升后回滚、先建后删」的中间往返噪音。
2. 作为维护者，我希望跳过已同步过的上游 #142（OCR 跟踪上游 main）与未合入上游 main 的 PR #177，以便不重复引入配置或带入未定型改动。
3. 作为维护者，我希望文档站子包（`@app/docs`）及其构建、部署、CI 门禁与 README 模板化改动完全不进入 Snapword，以便仓库不背上无关的 Vocs 文档站负担。
4. 作为维护者，我希望不引入 IPC 调试扩展子包（`@app/ipc-devtools`）及其主进程加载、随包分发与相关命名改动，以便避免在取词卡片窗与安装包中多注入一个 Chrome 扩展。
5. 作为 Windows 用户，我希望在英文语言模式下打开更新窗口或主窗口时首帧就显示英文，以便不再看到一闪而过的中文文案（上游 #154）。
6. 作为维护者，我希望首帧语言预置通过主进程写入窗口 URL 查询参数（与既有首帧主题查询参数机制同源）并在 React 挂载前激活语言包实现，以便复用已验证的窗口启动范式。
7. 作为维护者，我希望首帧语言预置适配本地纸感更新窗口结构，保留现有状态组件与底部动作区组件，不搬入上游的骨架占位或紧凑按钮分支，以便纸感 v3 信息架构不被破坏。
8. 作为用户与维护者，我希望全局 Button、Spin、Select 的加载图标统一替换为上游的 `AppLoadingIcon`（含圆环 5px 封顶与 18% 设备像素描边修正，上游 #139/#143），以便大尺寸加载环清晰不发糊。
9. 作为维护者，我希望引入 `AppLoadingIcon` 时不带入上游暗色主题切换逻辑或无关下拉/分段控件样式类覆盖，以便继续保持 Snapword 的浅色单主题令牌链。
10. 作为维护者，我希望主进程模块运行器从隐式 thenable 改为显式 `whenReady()`（上游 #135），以便模块就绪契约清晰可读、类型不误导。
11. 作为维护者，我希望核对并移植上游 #137 净差中本地尚未落地的更新/变更日志/预加载/外链安全加固，以便只补上真实缺口而不覆盖本地已加固的代码。
12. 作为维护者，我希望将编译期 `__APP_INFO__` 常量并入 `AppRuntimeEnv` 运行时环境快照（上游 #136），以便应用身份信息与运行时环境契约统一、消除全局声明注入分歧。
13. 作为维护者，我希望 `pr-review` 查询评审状态与指标时按页拉取未过期产物索引并提前停止（过滤 `.expired`），以便不再全仓无界翻页或对已过期产物发起必败下载。
14. 作为维护者，我希望 `pr-review` 将 `REQUESTED` 检查状态归为进行中而非失败，以便排队中的检查不会被误报为 `failed`。
15. 作为维护者，我希望 `pr-review merge` 在合并前快速识别 GitHub 报告的 `CONFLICTING` 冲突、在冲突检查前先确认 PR 真实目标分支、用本地引用快进同步本地分支，以便合并预演更准更快。
16. 作为维护者，我希望 `pr-review verify-run` 在显式传入运行 ID 时不依赖当前分支名与 `gh` 远端解析，以便在 CI detached HEAD 等离线场景稳定裁决。
17. 作为维护者，我希望 `review-status` 的累计耗时/token/发现数由纯函数汇总并同时出现在报告对象与 `--json` 输出中，以便本地文档契约、文本输出与结构化 JSON 输出完全一致。
18. 作为维护者，我希望合入护栏绝不引入 `'docs'` 作为基础门禁或默认必需检查，以便 `pnpm pr-review merge` 不会永远卡在等待一个不存在的检查上。
19. 作为维护者，我希望保留本地 ADR-0017 的合并前 Closing PR 核实、防漏推与错误提示行为，以便本次代码择优合并不回退本地已有的评审治理成果。
20. 作为维护者，我希望 OCR 自动评审对 Draft PR 默认不自动触发、转 Ready 时通过 `ready_for_review` 自动补跑，同时保留本地 LLM URL 空值守卫和超时/跳过规格 PR 规则，以便节省草稿期评审 token。
21. 作为维护者，我希望在贡献指南中补入分支/工作树/归档清理纪律（上游 #134），包括 squash 合并后的分支判据、本地 `attic/` 归档前缀、Windows 长路径删 worktree 方法，以便多 worktree 并行开发与清理安全可控。
22. 作为维护者，我希望按上游 #148 将 Biome、Vitest、commitlint、changelog 等跨包编排配置从子配置目录上移至仓库根目录，并同步更新根红线与配置白名单，以便基座配置位置与上游一致。
23. 作为维护者，我希望按上游 #148 将主进程核心模块按小写短横线命名并归入环境与运行时子目录，且完整适配 Snapword 独有的取词、翻译、模型与扩展桥模块引用，以便目录结构对齐且不破坏本地业务代码。
24. 作为维护者，我希望仓库根路径推导统一使用 `REPO_ROOT` 常量替代 `findRepoRoot()` 函数调用，以便脚本与构建配置路径锚定一致。
25. 作为维护者，我希望跳过上游 #148 中属于 `ipc-devtools` 与 `packages/docs` 的文件移动或改名，以便不引入已被排除的子包残骸。
26. 作为维护者，我希望按上游 #152/#157/#159 升级 TypeScript 到 `^7.1.2`、Vite 到 `^8.4.4`、Electron 到 `45.8.1` 及相关小版本依赖，并将 Sentry 依赖精确锁定在 `8.3.0` 与 `5.4.0`，以便获得上游验证过的稳定工具链组合。
27. 作为维护者，我希望同步上游 #153 的全仓 ESM 边界与 TS 编译约束（豁免 main/preload 保持 CJS 产物兼容），以便源码模块体系一致而 Electron 主/预加载产物格式不受影响。
28. 作为维护者，我希望 TypeScript 7 升级若撞到本地特有工具链（如 drizzle-kit 或原生构建链）兼容问题，在工单内定位并完成最小必要适配或按上游已收敛方案回退问题子项，以便不带着坏掉的编译门禁进入规格分支。
29. 作为维护者，我希望全量同步 #160「通道即键」：`ElectronApi` 类型以 `IPC_CHANNELS` 常量为键、预加载层用 `defineIpcBridge` 按键生成桥接实现，以便从结构上消灭「方法名 ↔ 通道」手工配对写错的问题。
30. 作为维护者，我希望渲染层 IPC 调用库、hooks 与全部 Snapword 业务域（翻译、卡片、生词本、术语、历史、人设、模型服务商、备份、诊断、扩展桥历史等）迁移到通道常量调用，且保留 invoke 与事件通道语义的拆分，以便 `callIpc`/`useIpc`/`subscribeIpc` 全部使用同一套通道契约。
31. 作为维护者，我希望 #160 迁移保留本地独有的卡片打开主页事件通道等已修正的业务契约，不回退成上游旧的混用通道命名，以便业务行为与本地测试契约不倒退。
32. 作为维护者，我希望新增 ADR-0018 记录 `ElectronApi` 采用通道常量即键的扁平契约（及放弃嵌套命名空间的权衡），以便未来维护者理解这一全仓约定。
33. 作为维护者，我希望按上游 #175 将 E2E 用例统一归入测试子目录、Playwright 配置归入 E2E 目录、测试生成物统一归入产物目录，并在迁移后保持用例总数不减少、Windows 全量 E2E 通过，以便 E2E 工程结构规范整洁。
34. 作为维护者，我希望 CI 继续保持 e2e 在 `windows-latest` 运行、单元测试前构建取词服务包，且不为文档站添加 CI job，以便既有 Windows 专属断言与取词子进程测试稳定运行。
35. 作为维护者，我希望新增独立的国际化文案规则文档并在路由中挂载、在根 AGENTS 追加第 6 条「PR/合并/发版前必读真源且未经用户指令严禁合入主干」红线（不打乱既有 1～5 编号），以便文案质量与合并权限边界都有硬规则约束。
36. 作为维护者，我希望删除独立的工程流程词汇表和根词汇表路由文件、将各术语的禁用叫法并入 PR 流程契约文档并清理 4 处旧链接，以便 PR 流程概念只由契约文档与技能手册承载，消除重复维护。
37. 作为维护者，我希望根产品词汇表继续只维护划词、取词、翻译卡片等领域词汇，文档权威链与 `docs/` 下规格/契约/ADR 体系原样保留，以便产品领域语言不被工程流程概念稀释。
38. 作为维护者，我希望整个同步通过 `implement-spec` PR 模式拆成可独立评审的 Ticket PR 自动推进，而 Spec PR 是否合入 `main` 始终由我显式决定，以便在享受多工单自动流转的同时保留最终主干合并控制权。

## Implementation Decisions / 实施决策

### 基线与范围口径

- **上游基座**：`BanShan-Alec/electron-react-monorepo-template`（旧名 `electron-app-temp5` / `temp5`）。上次同步落点为 tag `v1.15.4`，本次目标为 tag `v1.16.4`（与上游 `main` 当前 HEAD 相同）。
- **对照方法**：不使用 `git merge` 或整段 `git cherry-pick`（无共同祖先且中间有大量 squash 主题差异），统一按 `v1.15.4..v1.16.4` 净差异与本地文件现状逐块对照移植。
- **明确跳过**：上游 #141（SHA 锁定已被后续 #142 抵消，且本地已是跟踪 main）、上游 #142（本地 PR #91 已同步）、PR #177（未合入上游 main）、文档站子包及其 CI/README/部署改动、IPC 调试扩展子包及其主进程加载/打包分发/AGENTS 索引行、上游演示域（计算器/计数器/USB 演示 hook 等）。

### 工单切分与静态依赖图（供下一步 `/to-tickets` 建工单）

规格 slug 定为 `upstream-sync-v1-16-4`，规格分支为 `spec/upstream-sync-v1-16-4`，1 个 GitHub Spec 主 Issue（本 Issue）+ 7 个子 Issue（使用 GitHub sub-issue 父子关系，并用原生 `blocked_by` 依赖表达阻塞边）。7 张工单如下：

1. **T1｜运行时与契约审查加固**：#135 `whenReady()` 显式化；#137 净差中本地尚未落地的 updater、changelog 解析/编码、预加载与外链安全加固；#136 `__APP_INFO__` 并入 `AppRuntimeEnv` 运行时快照（同步调整构建注入、渲染层应用信息读取与相关测试）。无前置依赖，首轮可并行。
2. **T2｜工程评审与协作治理**：`pr-review` 择优吸收上游 7 项通用改进与对应单测（分页早停与过滤过期产物、`REQUESTED` 归进行中、`CONFLICTING` 预检、先解析真实目标分支再 fetch、本地引用快进同步、`--run` 离线裁决、`ticketTotals` 纯函数汇总与 JSON 字段），**严禁把 `'docs'` 加入基础门禁或默认必需检查列表**，保留本地 ADR-0017 规则、Closing PR 分组查询与注释中的本地契约指针；OCR 工作流只加 Draft PR 跳过逻辑（保留 `ready_for_review` 触发、空值守卫与现有超时）；贡献指南补入 #134 的 11 行分支/worktree/归档清理纪律；完成 Q15 的工程词汇表收敛（删除独立工程词汇表与根词汇表路由文件、将 `_Avoid_` 禁用叫法并入 `docs/contracts/pr-workflow.md` 交付结构一节、清理 4 处旧链接，`docs/engineering/` 空目录一并移除）。无前置依赖，与 T1 首轮并行。
3. **T3｜仓库结构收拢（#148）**：Biome/Vitest/commitlint/changelog 配置上移根目录并更新根脚本与 lint-staged 参数；同步修改根 `AGENTS.md` 红线第 4 条与贡献指南配置文件位置白名单；`findRepoRoot()` 收敛为 `REPO_ROOT` 常量；主进程核心文件改小写短横线命名并归入环境/运行时子目录，完整适配本地独有包与模块的 import；跳过 `ipc-devtools` 与 `packages/docs` 相关条目。被 T1 阻塞。
4. **T4｜依赖基线与 ESM 边界（#152/#153/#157/#159）**：catalog 升级 TypeScript `^7.1.2`、Vite `^8.4.4`、Vitest `5.1.2`、React 类型等上游净增量小版本，Electron 升至 `45.8.1`，Sentry 改为精确版本 `8.3.0` 与 `5.4.0`（去掉 `^`），更新 pnpm 锁文件；根包声明 `"type": "module"`，落地 ESM 边界与 TS 编译约束（main/preload 保持 CJS 构建产物并豁免 ESM 目录约束）；不引入上游针对文档站的依赖或 `allowBuilds` 豁免项（本地无对应依赖则不抄 `@firebase/util`、`vue-demi` 之外的无关项，按实际上锁依赖校验 `allowBuilds`）。被 T3 阻塞。
5. **T5｜首帧语言预置（#154）+ 全局加载图标（#139/#143）+ 规则收尾**：URL query 预置语言并在挂载前激活（更新窗口入口内联语言包同步激活；主窗口沿用启动壳遮罩 + 动态 chunk 激活），保留本地纸感 `UpdaterFeature`、`StatusSection`、`StageFooter` 与现有动作按钮结构，跳过上游 #156 的骨架与紧凑按钮改动；引入 `AppLoadingIcon` 并在全局 Provider 的 Button/Spin/Select 加载图标槽位挂载，移植圆环 5px 封顶与 18% 设备像素描边规则，但不引入暗色主题 hook 或无关样式类覆盖；新增独立国际化文案规则文档并挂 AGENTS 路由；追加根 `AGENTS.md` 第 6 条红线（不改动第 1～5 条编号）。被 T4 阻塞。
6. **T6｜通道即键 IPC 桥（#160 全量迁移）**：`ElectronApi` 改为以 `IPC_CHANNELS` 常量作为扁平键的请求/事件成员类型；预加载层通过 `defineIpcBridge`（invoke/sticky/event 三组数组显式给出，成员类型由 `ElectronApi` 映射）生成桥接对象；渲染层 IPC 客户端库的类型路径与调用封装由「域.方法」点分路径迁移为通道常量键，全业务域 hooks、组件、测试与 E2E 中 `window.api` / `callIpc` / `useIpc` / `subscribeIpc` 调用同步迁移；保留本地已拆分的 invoke 与事件通道语义（如卡片打开主页事件通道不回退为混用命名）；同步日志规范文档中的通道示例；新增 `docs/adr/0018-channel-keyed-electron-api.md` 记录该决策与权衡。被 T5 阻塞。
7. **T7｜E2E 目录结构规范（#175）**：E2E 用例统一归入 E2E 目录下的测试子目录，Playwright 配置归入 E2E 目录，测试生成物统一归入产物目录并更新忽略规则与测试类型配置；迁移后逐个修正相对导入，确保既有全部用例（含纸感视觉契约、卡片契约、命令面板、生词本撤销等本地特有 spec）一个不丢且数量不减少。被 T3、T6 阻塞（排在最后统一迁移已被 #160 改好的 E2E 文件）。

首轮并行 frontier 为 `{T1, T2}`，之后主链为 `T3 → T4 → T5 → T6 → T7`（T7 的 T3 依赖此时已满足）。保持串行主链是有意为之：各步都涉及共享配置、全仓路径或包锁文件，强行并行只会制造路径冲突。T3、T6 文件数会超过 `SIZE_OK_MAX_FILES = 15`，按契约仅作拆分提示，不触发 OCR 跳过。

### 规则与文档真源约束

- **根 `docs/` 保留**：不跟随上游 #164 删除或迁移根级文档；`docs/contracts/pr-workflow.md` 仍是 PR 交付与评审的仓库侧唯一真源，`docs/engineering/GLOSSARY.md` 与 `GLOSSARY-MAP.md` 按 Q15 删除后，工程词汇路由回退为根产品词汇表单语境模式（`docs/agents/domain.md` 原生支持，无需改）。
- **CI 与打包本地约束不动**：`.github/workflows/ci.yml` 不跟随上游加 `docs` job、不改 `ubuntu-latest`、不删取词服务预构建；Windows 四必需门禁（typecheck/lint/test/e2e）不变。打包配置只吸收 `REPO_ROOT` 等路径锚定改进，不引入 IPC 调试扩展分发或覆盖本地原生/取词服务打包资源。
- **文档同 PR 同步**：涉及目录、模块、脚本、配置位置或导出变更的工单，在同一 Ticket PR 内更新对应包 `AGENTS.md`（含渲染层关于加载图标与通道即键的规则、主进程目录命名与桥接说明等），遵循文档同步纪律。

### `implement-spec` 交付与授权边界

- **PR 模式**：`spec/upstream-sync-v1-16-4` 从最新 `origin/main` 切出，首个提交为规格快照，立即推送并打开指向 `main` 的 Draft Spec PR（正文含目标、快照链接、7 张工单勾选清单与全部 Issue 关闭关键词；子工单在整个 run 期间保持 open，随 Spec PR 合入统一关闭）。
- **Ticket PR 规则**：标题末尾带 `（#<工单号>）`，目标为规格分支；本地验证通过后直接以非 Draft（Ready）状态创建。
- **自动流转范围**：merger 子代理串行处理 Ticket PR，仅等待 `typecheck / lint / test` 三项基础门禁通过（OCR 异步运行不阻塞合入），用 `pnpm pr-review merge`（或遵循本仓契约的合并命令）squash 合入规格分支、快进本地规格分支、更新 Spec PR 看板并推进下一波就绪工单。
- **收口规则（遵循 ADR-0017，覆盖技能 `PR-MODE.md` 的旧条款）**：全部工单合入后跑本地 `code-review` 并原样评论到 Spec PR；对已完成异步评审的工单发现做代码级二次核验；已核实问题统一由单个修复子代理通过一个 Closing PR（分支 `closing/upstream-sync-v1-16-4`，目标为规格分支）落地，只等基础门禁、不递归等待其 OCR；执行一次 `pnpm pr-review review-status --spec-branch spec/upstream-sync-v1-16-4` 并维护 `<!-- ocr-spec-rollup -->` 评论。Ready gate 严格按本地契约：所有已合入 Ticket PR 均为 `finished with full coverage` 才执行 `gh pr ready`（Closing PR 不计入 Ready gate，但合并主干前仍需按 ADR-0017 单次核实其已完成 OCR 或抛弃未完成/失败项）；不满足 Ready gate 则保持 Draft 并在正文逐条披露状态。合并前若 Closing PR OCR 已跑完须先核实，未完成或失败直接抛弃、不建遗留 Issue。
- **硬停止线**：任何子代理与编排者均不得自动合并 Spec PR 到 `main`、不得执行发版、不得向上游外部仓库提 PR。若 Ticket PR 基础门禁反复修复仍失败或中途异常，停下向用户汇报。
- **子工单标签**：7 张子工单在下一步 `/to-tickets` 创建时打 `ready-for-agent` 标签（本 Spec Issue 同样打 `ready-for-agent`）。

## Testing Decisions / 测试决策

### 测试入口（seam）

优先使用既有最高层测试入口，不为本次同步新增平行测试体系，控制在以下 5 个既有 seam：

1. **全仓静态与构建前门禁入口**：`pnpm typecheck`、`pnpm lint`、`pnpm test`、`pnpm verify:prebuild`。这是验证 TS 7、ESM 边界、结构上移与桥接类型正确性的主入口。特别注意：根 `pnpm test` 排除了 `packages/pr-review`，因此凡涉及 `pr-review` 改动（尤其 T2）必须单独执行 `pnpm test:pr-review` 并通过；依赖与打包结构改动后执行 `pnpm build` 验证主/预加载 CJS 与渲染产物完整性（涉及发版配置时用 `pnpm build:unpack` 抽查）。
2. **`pr-review` CLI 外部行为入口（内存 VCS 适配器 + 子命令函数/CLI 输出）**：沿用现有 `InMemoryVcsAdapter` 与命令层单测模式，断言 `merge` 的门禁集合不含 `docs`、能拦截 `CONFLICTING`、Closing PR OCR 单次提醒与防漏推行为；断言 `verify-run` 显式 `--run` 不访问分支/git 远端；断言 `review-status` 文本与 `--json` 报告都含 `ticketTotals` 汇总（或直接对导出的汇总纯函数做边界单测：`elapsedMs` 为空/负值、无 metrics 产物时省略 totals），以及对产物索引分页响应断言早停与过滤 `.expired`、对 `REQUESTED` 断言映射为 pending。只测外部可观察行为，不测私有内部函数。
3. **渲染层与预加载 IPC 契约入口**：复用现有 `ipc-call-options` 等测试套件对 `callIpc` / `useIpc` / `useManualRequest` / `subscribeIpc` 的 mock `window.api` 测试方式，迁移断言为通道常量作为方法键被调用、入参与 `IpcCallOptions` 尾参正确剥离、推送订阅释放语义不变；预加载桥接表测试断言按 invoke/sticky/event 生成的成员与 `ElectronApi` 键一致、请求原样转发至追踪调用层。类型层由 `typecheck` 对全业务域调用点做强约束。
4. **updater 服务、语言与窗口参数入口**：复用现有 updater service 单测（保持本地已同步的 changelog 解析、tag 重试、外链白名单断言）、语言模式单测（扩展首帧 URL query 解析与语言包同步/异步激活断言）、主进程窗口参数单测（断言构造窗口 URL/file query 时携带解析后的语言与主题参数）。更新窗口语言包内联后需跑 `pnpm i18n:extract` 与 `pnpm i18n:check`（英文补译齐全，不破坏 Lingui 检查）。
5. **真实 Electron 窗口 E2E 入口（仅 Windows）**：通过统一的 E2E 配置入口运行 `pnpm test:e2e`，在 Windows 环境覆盖现有全部 spec。T7 目录迁移必须前后核对收集到的用例数一致；T5 扩展或适配更新窗口首帧语言相关 E2E（本地纸感结构下验证英文偏好不闪中文、卡片与主窗口既有断言不回归）。

### 好测试的标准与先验参考

- 只断言外部契约与行为（类型可编译、桥接转发通道正确、状态/报告字段、真实窗口首帧文本与几何），不断言文件物理位置、内部 import 路径或私有辅助函数名，避免在 T3 结构搬迁时反复改写测试。
- 先验参考：`packages/pr-review/tests/unit/` 下的内存 VCS 与命令参数测试、`packages/renderer/tests/unit/ipc-call-options.test.ts` 与 `language-mode.test.ts`、`packages/main/tests/unit/` 下的 updater 与窗口测试、`e2e/` 下现有 updater 与视觉契约用例。

## Out of Scope / 范围外事项

- 引入 `@app/docs`（Vocs 文档站）、文档站页面/截图/Firebase 或 GitHub Pages 部署、Vocs 补丁、文档站 CI job 与文档站 README 模板化内容。
- 引入 `@app/ipc-devtools`（DevTools IPC 调试扩展）及其主进程 module、preload 包装、随安装包分发、默认全形态加载逻辑或包内文件改名。
- 合并上游未进入 `main` 的 PR #177（tab view transition），或处理上游 #138 之前更早已确认同步的历史版本区间（早于 `v1.15.4`）。
- 删除或迁移根 `docs/` 目录、把 PR 流程唯一真源改到 `.github/CICD.md`、改动 ADR-0008 文档权威链。
- 将 E2E 运行器从 `windows-latest` 改回 Linux、删除 CI 中 `@app/capture-service` 构建前置步骤，或把 `'docs'` 加入任何合入门禁集合。
- 将本地加载图标以外的全局主题改为暗色/跟随系统主题（不引入上游 `useTheme`/`resolvedTheme` 切换链），或重做纸感 updater 的信息架构（不加回上游 `Skeleton` 占位与 `compact` 按钮分支）。
- 向外部上游仓库提交反哺 PR（本地无上游缺失的独有功能需要回灌）。
- 未经用户显式指令合并 Spec PR 到 `main`、修改远端分支保护规则或执行任何发版操作。

## Further Notes / 补充说明

- **执行起点与 worktree**：规格分支必须从最新拉取的 `origin/main` 切出，不要从当前临时工作区分支 `t3/d34a625b` 切出（该分支仅用于本次调研对话，工作区当前无未提交代码改动）。按 `implement-spec` 约定，规格分支首个提交包含 `.agents/specs/upstream-sync-v1-16-4/spec.md` 规格快照（此路径为技能固定约定），与 Issue 正文一致。所有 implementer 在独立 worktree 基于最新规格分支开工；Windows 清理 worktree 按 #134 纪律先删目录再 `git worktree prune`。
- **交叉同步背景**：上游在 12 月 22 日晚的 #163 已吸收过 Snapword 当天白天的 PR 工具链与 ADR-0017 规则主体，因此 T2 不是「照搬上游整个目录」，而是只挑上游在吸收后又修出的 7 项通用修复；本地已有的 `unpushedCommits` 防漏推、Closing PR 分组与 ADR-0017 行为必须完整保留并通过原有测试。
- **下一步命令顺序**：本 Spec Issue 创建后，先运行 `/to-tickets`（按上表 7 张工单建立 sub-issue 父子关系、原生 `blocked_by` 依赖与 `ready-for-agent` 标签），随后运行 `/implement-spec`（明确使用 PR 模式，目标规格分支 `spec/upstream-sync-v1-16-4`）。
