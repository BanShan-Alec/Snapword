# 项目贡献与工程规范指南 (Engineering Standards)

本文档只写环境里查不到的判据、原因和坑。能直接查到的以环境为准，例如：

- 有哪些命令 → 根 `package.json` 的 `scripts`（如 `build:win`、`test:e2e`）
- 校验规则是什么 → `.config/`（如 `.config/biome.json`、`.config/commitlint.config.ts`）

全局红线与任务路由见 [AGENTS.md](AGENTS.md)，包级规则入口见对应 `packages/*/AGENTS.md`；专项细则以这些入口明确链接的文档为真源。

---

## 一、代码风格与工具链 (Biome + Vite 8)

校验规则真源：[`.config/biome.json`](.config/biome.json)，提交时自动执行。

- **桶文件**：只做重导出的 `index.ts` 禁止新增（Biome 硬拦截）。组件目录里的 `Xxx/index.tsx` 是组件本体，不算桶文件；确实需要桶时，走评审 + 单条 override 豁免 + 显式命名导出。
- **构建期转换**（需要自己写转译 / 插件时）：只用 Vite 8 / Rolldown / Oxc 原生 API，不引 esbuild / babel。

## 二、提交与 PR

- **Commit**：Conventional Commits，subject 必须含简体中文；规则真源 [`.config/commitlint.config.ts`](.config/commitlint.config.ts)。提交时 pre-commit（lint-staged + Biome）与 commit-msg（commitlint）自动校验，失败即中断。
- **PR**：所有改动经 PR 合入 `main`（squash-only，required checks 任一失败即阻断）。`main` 上每个提交对应一个完整 PR——回滚以功能为单位，CHANGELOG 按 PR 生成。PR 标题就是 release 条目，写成一句用户能看懂的话；一个 PR 只做一件事。
- **门禁与发版**：见 [.github/CICD.md](.github/CICD.md)；PR 操作统一用 `pnpm pr-review <cmd>`（用法见 `.agents/skills/pr-review/SKILL.md`）。

## 三、配置与依赖归属

新加配置文件或依赖时，按顺序判断放哪：

**配置文件**

1. 工具要求固定位置（tsc 要根 `tsconfig.json`、pnpm 要 `pnpm-workspace.yaml`、husky 要 `.husky/`）→ 放它要求的位置。根目录只允许这些固定项：`package.json`、`tsconfig.json`、`pnpm-workspace.yaml`、`pnpm-lock.yaml`、`.npmrc`、`.nvmrc`、`.env` / `.env.example`、`.gitignore`、`.gitattributes`、`.editorconfig`、`.husky/`。其它配置不许放根。
2. 配置有明确归属包 → 跟着代码进包。例：只服务主进程的工具，配置进 `packages/main/`，生成/校验命令收敛为该包的 `scripts`。
3. 服务全仓、不属于任何包的工具 → 配置放 `.config/`，依赖放根 `devDependencies`（Biome、Vitest、Playwright、commitlint、changelogen）。

**依赖**

1. 运行时要从 `node_modules` 加载的 → 该包 `dependencies`（例：`electron-updater`）。
2. 故意打进 bundle、运行时不需要外部加载的纯 JS 库 → 该包 `devDependencies`（例：`electron-log`、`electron-store`、`zod`）。判断依据是「打包后运行时要不要从 `node_modules` 解析」，不是「代码里 import 了没有」。
3. 跨包的工具依赖 → 根 `devDependencies`；根 `dependencies` 只允许 `@app/main`。
4. 版本：多个包共用、或必须保持同版本的框架族（React 全家桶）→ 写进 `pnpm-workspace.yaml` 的 `catalog:`；只有一个包用 → 包内写死。

## 四、pnpm 运行时机制

- pnpm 12 起，非 auth/registry 的设置只从 `pnpm-workspace.yaml` 读（`.npmrc` 只剩 registry）；构建审批、`minimumReleaseAge` 等机制以该文件内联注释为准。
- **electron 镜像**：写在根 `postinstall` 的 `ELECTRON_MIRROR` 里；不要写进 `package.json` 的 `config.electron_mirror`，也不要放 `.npmrc`。

## 五、Node 脚本与构建配置

- 脚本与构建配置统一 ESM（`import` / `export`）：`scripts/*.ts`、`build/*.ts`、各包 `vite.config.ts`。
- 仓库根一律用 `build/lib/repo-paths.ts` 的 `findRepoRoot()` 推导，不要用 `process.cwd()`；环境变量统一用 `build/lib/env.ts` 的 `ensureRepoEnv()`，不要各自调 `loadEnv`。

## 六、文档同步纪律（架构规约与代码同源）

各包 `AGENTS.md` 是包级规则入口，也是包级架构与日常规则的唯一真源；明确链接的专项文档承载限定范围的细则。规则不得「写着 A、做着 B」：

- 新增 / 删除目录、模块、导出、脚本或依赖时，同一 PR 内更新对应包 `AGENTS.md`；
- 包级 `README.md` 只承载高层定位与导航索引，不要复制 `AGENTS.md` 或其指向的专项文档中的规则细节；
- 规范表述与代码现实冲突时，先改文档使其可执行，再评估是否值得改代码；
- **会变事实只写一处**：实际命令以 `package.json` 为准，校验规则以 `.config/` 为准；规范性门禁、平台范围与版本事实只在 CONTRIBUTING、根 / 包级 `AGENTS.md` 或其明确链接的专项文档中维护一次，其它文档只写指针。

## 七、第三方评审（OpenCodeReview）发现的处理纪律

OCR 的发现是**调查线索**，不是变更要求。它不构成门禁（`AI Code Review` 为 `required: false`），也不允许绕过人工判断直接落地。

1. **采纳前必须给证据**：每条要修的发现，先在回复或提交信息里写清 `file:line` 或一段可复现实验。没有证据的「按评审说法修」一律视为未验证。
2. **驳回必须给依据**：要么是代码事实（`file:line`），要么是规格 / 契约原文。**禁止使用自造量级**（例如「亚毫秒窗口，不可能触发」）作为驳回理由——本次就有一条驳回理由是我编的，结论碰巧对，过程不可信。
3. **禁止把未验证的结论作为指令下发给子代理**：把「我 grep 了一个文件就下的结论」写成任务指令，会把错误放大成返工。给子代理的输入必须标注哪些是「已验证（附证据）」、哪些是「推断」。
4. **先看裁决，再看内容**：每轮结束执行 `pnpm pr-review verify-run`。裁决不是 `COMPLETE` 时，看板只代表部分覆盖——不得当成全量背书，也不得据此宣布「某模块没问题」。
5. **驳回要落账**：驳回/采纳都记进 `packages/pr-review/reviews/decisions.json`（`pnpm pr-review pull` 会把旧看板的勾选状态一次性迁入，幂等）。账本用于两件事：下一轮自动折叠已驳回项、按严重度统计**真实采纳率**——后者是校准「哪些级别不值得报」的唯一数据（模型自评 severity 已被证明接近随机）。
6. **不要为了消警偏离规格**：评审建议与规格冲突时，以规格为准并在账本里写明依据，不要塞占位数据或改契约来「消除告警」。

**机检层与主张级去重**：`pnpm pr-review pull` 会自动做两件事——(1) 把「引用的代码在评审提交里根本不存在」的发现直接折叠并记账（这是唯一可被确定性证伪的情形）；(2) 按「主张相似度」折叠换个说法重提的历史驳回项（精确指纹拦不住改写）。

配套的确定性工具：`.config/biome.json` 的 `nursery.noFloatingPromises` / `noMisusedPromises` 负责「未 await / Promise 用错位置」这类机械缺陷，**不要**再把这类问题留给 LLM 评审。`noFloatingPromises` 在 `packages/renderer/**` 下关闭：存量 88 条全部是 antd `message.error()` 的返回值（UI 通知，非业务异步），保留只会淹没真阳性；开启范围是 `main / preload / shared / pr-review / scripts`，当前存量为 3 条真阳性（`translation.controller.ts` 的流式 IIFE、`backup.service.ts` 的事务回调、`scripts/build.ts` 的 `runBuild()`）。

## 八、PR 分层与评审归属

同一个 PR 里塞进两类完全不同的工作，是评审失效的根源。本仓按**评审归属**把 PR 分成两类：

| 类型        | 规模          | 是否跑 AI 评审                        | 要求                                       |
| :---------- | :------------ | :------------------------------------ | :----------------------------------------- |
| **工单 PR** | 约 ≤15 个文件 | ✅ 跑（每次 push 自动、跨轮增量）     | 一个 PR 一件事；这是逐行评审真正发生的地方 |
| **集成 PR** | 常 >40 个文件 | ⛔ 不跑（打 `spec-integration` 标签） | 只承载装配：注册、契约导出、i18n、迁移合并 |

### 为什么不再对大 PR 硬跑评审

评审成本的单位是**待审文件数**，不是行数：OCR 按文件分组派子 agent，每组是一段独立的 agent 循环。实测 17 个文件在 `effort: low` 下需 23 分钟、仍有 4 组超时；103 个文件（`#101`）无论预算多大都会 `partial`。而 `partial` 不会写检查点，于是下一轮又是全量——这是死锁，不是调参能解决的。

文件数分档（`packages/pr-review` 的 `sizeTier`）：

- **≤15**：单轮可跑完，正常评审；
- **16–40**：能跑但大概率截断，`pull` 会提示拆分；
- **>40**：属于集成级，不该由 OCR 逐行评审。

### 实施 spec 时必须每单开 PR

spec 实施时，**每张工单开自己的 PR 合入集成分支**，不要把工单分支在本地直接 merge 进集成分支。`#101` 的教训：7 张工单一个 PR 都没开，58 个提交全部直接进了集成分支，最终只有一个 103 文件的集成 PR —— 而那是唯一一次评审机会，且它每天在 `partial`。

### 怎么声明 PR 类型

- **文件数 > 40 自动判定**为集成级：CI 跳过 OCR 并打一条 warning（不依赖人的纪律）。
- 标签 `spec-integration`：**提前**声明（哪怕还没长到 40 个文件），同样跳过 OCR。开集成 PR 时就该打上，晚打等于让大评审白跑一轮。
- 标签 `force-ai-review`：反向覆盖——即使超阈值也要评（"我知道它大，但这次就要看"）。
- 建议用 `pnpm pr-review create --label spec-integration` 在创建时一并打上，而不是事后补：事后补的那段时间它已经在跑了。

集成 PR 不跑 AI 评审之后，它成为唯一的守门人，因此 CI 会跑**来源校验**：

```bash
pnpm pr-review verify-provenance --base origin/main   # 默认只告警；--strict 才阻断
```

它检查集成 PR 的每个非合并提交是否能追溯到一个**已合并的 PR**。追溯不到，说明有改动完全绕过了评审。

**通过判据**：`suspicious = 0`。当前 CI 只告警不阻断（`--strict` 才非 0 退出），因为"通过路径"还没有被验证过一次——`#101` 那 58 个提交反查全部只关联 `#101` 自己，那是工单 PR 从未存在的历史债，不是失败。先跑一个完整 spec 周期确认 `suspicious = 0` 能稳定出现，再讨论升成阻断。

### 体量约束的两条防跑偏口径

数字写在 `packages/pr-review` 的 `SIZE_OK_MAX_FILES`（15）/ `SIZE_SKIP_ABOVE_FILES`（40），文档只是引用——改阈值先改代码。

1. **文件数包含测试与跨包胶水文件**：把测试挪出这个 PR、或把 `index.ts` 不算进去，都是自欺欺人。
2. **垂直切片优先，不为了凑文件数按层横切**：横切出来的"干净"小 PR 会牺牲可验证性。自检问句：**这个 PR 能用一句话说清它做的一件可验证的事吗？不能就拆。**

宽重构（一个概念要动很多文件、又无法垂直切开）走 **expand-contract** 三段：先加新路径并在旧路径委托（expand）、再逐处迁移调用方、最后删旧路径（contract）。每一段都是独立可合、独立可回滚的 PR——这是"大改动"唯一被接受的形状。

### 时间预算的算术（改配置前必看）

`review_task_timeout` 是**单个子任务**的分钟数，`--timeout` 会按 effort 轮数线性缩放：

```
内部预算 = review_task_timeout × 轮数（low=1 / medium=2 / high=3）
```

必须满足 `内部预算 < job 的 timeout-minutes`，否则会撞 job 上限被 cancel——**被 cancel 与 partial 后果相同：都不写检查点，下一轮又是全量**。当前取值：`30 × 1(low) = 30min`，job 90min。

**为什么不用 medium**：实测 medium（2 轮复核）在 11 个文件上耗 18.4M token / 84 分钟，仍只覆盖 10/11；同规模 low 档是 1.58M / 23 分钟。要更严的复核，正解是让 PR 更小（≤15 文件），不是加轮数。
