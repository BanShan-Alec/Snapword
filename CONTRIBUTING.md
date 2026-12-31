# 项目贡献与工程规范指南 (Engineering Standards)

本文档只写环境里查不到的判据、原因和坑。能直接查到的以环境为准，例如：

- 有哪些命令 → 根 `package.json` 的 `scripts`（如 `build:win`、`test:e2e`）
- 校验规则是什么 → 根 `biome.json` / `commitlint.config.ts`

全局红线与任务路由见 [AGENTS.md](AGENTS.md)，包级规则入口见对应 `packages/*/AGENTS.md`；专项细则以这些入口明确链接的文档为真源。

---

## 一、代码风格与工具链 (Biome + Vite 8)

校验规则真源：[`biome.json`](biome.json)，提交时自动执行。

- **桶文件**：只做重导出的 `index.ts` 禁止新增（Biome 硬拦截）。组件目录里的 `Xxx/index.tsx` 是组件本体，不算桶文件；确实需要桶时，走评审 + 单条 override 豁免 + 显式命名导出。
- **构建期转换**（需要自己写转译 / 插件时）：只用 Vite 8 / Rolldown / Oxc 原生 API，不引 esbuild / babel。

## 二、提交与 PR

- **Commit**：Conventional Commits，subject 必须含简体中文；规则真源 [`commitlint.config.ts`](commitlint.config.ts)。提交时 pre-commit（lint-staged + Biome）与 commit-msg（commitlint）自动校验，失败即中断。
- **PR**：所有改动经 PR 合入 `main`（squash-only，required checks 任一失败即阻断）。`main` 上每个提交对应一个完整 PR——回滚以功能为单位，CHANGELOG 按 PR 生成。PR 标题就是 release 条目，写成一句用户能看懂的话；一个 PR 只做一件事。
- **门禁与发版**：见 [.github/CICD.md](.github/CICD.md)；常规 PR CRUD 使用原生 `gh` CLI，合入护栏与 OCR 裁决使用 `pnpm pr-review <merge|review-status|verify-run>`（配方见 `.agents/skills/pr-review/SKILL.md`）。

## 三、配置与依赖归属

新加配置文件或依赖时，按顺序判断放哪：

**配置文件**

1. 工具要求固定位置或跨包编排工具配置 → 放根目录。根目录只允许这些固定项与跨包编排配置：`package.json`、`tsconfig.json`、`pnpm-workspace.yaml`、`pnpm-lock.yaml`、`biome.json`、`vitest.config.ts`、`commitlint.config.ts`、`changelog.config.ts`、`.npmrc`、`.nvmrc`、`.env` / `.env.example`、`.gitignore`、`.gitattributes`、`.editorconfig`、`.husky/`。其它配置不许放根；新增跨包编排配置须同步登记进本清单，工具依赖放根 `devDependencies`（Biome、Vitest、commitlint、changelogen）。
2. 配置有明确归属包或目录 → 跟着代码进包/目录。例：只服务主进程的工具，配置进 `packages/main/`；Playwright 配置归入 `e2e/playwright.config.ts`（用例在 `e2e/tests/`、夹具在 `e2e/helpers/`、产物统一收进被忽略的 `e2e/artifacts/`），生成/校验命令收敛为该包或根 `scripts` 转发。

**依赖**

1. 运行时要从 `node_modules` 加载的 → 该包 `dependencies`（例：`electron-updater`）。
2. 故意打进 bundle、运行时不需要外部加载的纯 JS 库 → 该包 `devDependencies`（例：`electron-log`、`electron-store`、`zod`）。判断依据是「打包后运行时要不要从 `node_modules` 解析」，不是「代码里 import 了没有」。
3. 跨包的工具依赖 → 根 `devDependencies`；根 `dependencies` 只允许 `@app/main`。
4. 版本：多个包共用、或必须保持同版本的框架族（React 全家桶）→ 写进 `pnpm-workspace.yaml` 的 `catalog:`；只有一个包用 → 包内写死。

## 四、pnpm 运行时机制

- pnpm 12 起，非 auth/registry 的设置只从 `pnpm-workspace.yaml` 读（`.npmrc` 只剩 registry）；构建审批、`minimumReleaseAge` 等机制以该文件内联注释为准。
- **electron 镜像**：写在根 `postinstall` 的 `ELECTRON_MIRROR` 里；不要写进 `package.json` 的 `config.electron_mirror`，也不要放 `.npmrc`。

## 五、Node 脚本与构建配置

- 根 `package.json` 声明 `"type": "module"`（`main` / `preload` 不声明以豁免并保持 `dist/index.cjs` CJS 产物）。脚本与构建配置统一 ESM（`import` / `export`）：`scripts/*.ts`、`build/*.ts`、`vitest.config.ts`、`commitlint.config.ts`、`changelog.config.ts`、`e2e/playwright.config.ts` 及各包 `vite.config.ts`；目录路径统一用 `import.meta.dirname`，不用裸 `__dirname`（`main` / `preload` 豁免域除外）。
- 仓库根一律用 `build/lib/repo-paths.ts` 的 `REPO_ROOT` 常量推导，不要用 `process.cwd()`；环境变量统一用 `build/lib/env.ts` 的 `ensureRepoEnv()`，不要各自调 `loadEnv`。
- `packages/tsconfig/base.json` 全局开启 `verbatimModuleSyntax`：仅作类型的导入必须写 `import type`（否则 TS 7 下 `pnpm typecheck` 报错）。

## 六、文档同步纪律（架构规约与代码同源）

各包 `AGENTS.md` 是包级规则入口，也是包级架构与日常规则的唯一真源；明确链接的专项文档承载限定范围的细则。同步义务与冲突处置（同一 PR 更新 `AGENTS.md`、规则冲突先改文档使其可执行）见 [AGENTS.md](AGENTS.md) 红线 5。

- 包级 `README.md` 只承载高层定位与导航索引，不要复制 `AGENTS.md` 或其指向的专项文档中的规则细节；
- **会变事实只写一处**：实际命令以 `package.json` 为准，校验规则以根 `biome.json` 等配置文件为准；规范性门禁、平台范围与版本事实只在 CONTRIBUTING、根 / 包级 `AGENTS.md` 或其明确链接的专项文档中维护一次，其它文档只写指针。

## 七、第三方评审（OpenCodeReview）发现的处理纪律

OCR 的发现是**调查线索**，不是变更要求。它不构成合并门禁（`AI Code Review` 非必需检查），也不允许绕过人工判断直接落地。PR 流程、评审归属与状态查看见 [docs/contracts/pr-workflow.md](docs/contracts/pr-workflow.md)。

1. **采纳前必须给证据**：每条要修的发现，先在回复或提交信息里写清 `file:line` 或一段可复现实验。没有证据的「按评审说法修」一律视为未验证。
2. **驳回必须给依据**：要么是代码事实（`file:line`），要么是规格 / 契约原文。**禁止使用自造量级**（例如「亚毫秒窗口，不可能触发」）作为驳回理由。
3. **禁止把未验证的结论作为指令下发给子代理**：给子代理的输入必须标注哪些是「已验证（附证据）」、哪些是「推断」。
4. **先看覆盖裁决，再看内容**：CI 的 `pnpm pr-review verify-run` 会裁决单次 OCR 是否完整覆盖；裁决不是全量覆盖时，不得据此宣布「某模块没问题」，也不得把部分覆盖当成全量背书。
5. **不要为了消警偏离规格**：评审建议与规格冲突时，以规格为准，不要塞占位数据或改契约来「消除告警」。

配套的确定性工具：`biome.json` 的 `nursery.noFloatingPromises` / `noMisusedPromises` 负责「未 await / Promise 用错位置」这类机械缺陷，**不要**再把这类问题留给 LLM 评审。`noFloatingPromises` 在 `packages/renderer/**` 下关闭：存量 88 条全部是 antd `message.error()` 的返回值（UI 通知，非业务异步）；开启范围是 `main / preload / shared / pr-review / scripts`，当前存量为 3 条真阳性。

## 八、PR 分层与评审归属

完整的交付结构、分支命名、CI 分层、门禁与收口规则见 [docs/contracts/pr-workflow.md](docs/contracts/pr-workflow.md)。要点：

- **Ticket PR**（目标为规格分支）是逐行评审发生的地方；**Spec PR**（`spec/*` 分支 → 默认分支）永不做逐行评审，只作为 Draft 进度看板与交付汇总；**Closing PR**（`closing/<slug>` → 规格分支）是收口修复进入规格分支的唯一非工单路径；**单 PR** 直接面向默认分支，本地 `code-review` 与四项必需门禁是准入门槛，远端 OCR 仅作信息性评审。Closing PR 与单 PR 均在合并前做一次非阻塞检查：若异步 OCR 已完成则二次核实其评论发现（有真问题先修），若未跑完或失败则直接抛弃，不再创建遗留 Issue（见契约 §2 与 [ADR-0017](docs/adr/0017-drop-async-review-followup-issue.md)）。
- Spec PR 身份跳过只看 `spec/*` → 默认分支；此外 Draft PR 跳过自动 OCR 触发并在转 Ready 时补跑（唯一真源见 [docs/contracts/pr-workflow.md](docs/contracts/pr-workflow.md) §2）；不使用标签或文件数跳过，`>40` 文件自动跳过已取消。
- 不再做提交来源校验（`verify-provenance` 已删除）。
- 收口评审状态用 `pnpm pr-review review-status --spec-branch <branch>` 单次查询，不轮询、不等待。

### 体量约束的两条防跑偏口径

文件数只作拆分提示，阈值真源是 [docs/contracts/pr-workflow.md](docs/contracts/pr-workflow.md) 中的 `SIZE_OK_MAX_FILES`（15）。

1. **文件数包含测试与跨包胶水文件**：把测试挪出这个 PR、或把 `index.ts` 不算进去，都是自欺欺人。
2. **垂直切片优先，不为了凑文件数按层横切**：横切出来的"干净"小 PR 会牺牲可验证性。自检问句：**这个 PR 能用一句话说清它做的一件可验证的事吗？不能就拆。**

宽重构（一个概念要动很多文件、又无法垂直切开）走 **expand-contract** 三段：先加新路径并在旧路径委托（expand）、再逐处迁移调用方、最后删旧路径（contract）。每一段都是独立可合、独立可回滚的 PR——这是"大改动"唯一被接受的形状。

### OCR 时间预算的算术（改配置前必看）

`review_task_timeout` 是**单个子任务**的分钟数，`--timeout` 会按 effort 轮数线性缩放：

```
内部预算 = review_task_timeout × 轮数（low=1 / medium=2 / high=3）
```

必须满足 `内部预算 < job 的 timeout-minutes`，否则会撞 job 上限被 cancel——**被 cancel 与 partial 后果相同：都不写检查点，下一轮又是全量**。当前取值：`30 × 1(low) = 30min`，job 90min。

**为什么不用 medium**：实测 medium（2 轮复核）在 11 个文件上耗 18.4M token / 84 分钟，仍只覆盖 10/11；同规模 low 档是 1.58M / 23 分钟。要更严的复核，正解是让 PR 更小（≤15 文件），不是加轮数。

## 九、分支、工作树与归档

本仓库是**全量 squash 合并**，这一条决定了所有清理判据：

- **合并即删**（本地与远端）：squash 之后原提交不再位于 `main` 的祖先链上，因此 `git branch --no-merged main` 会把已合并分支列出来，不能作为判据；`gh pr list --head <本地分支名>` 同样不可靠（PR 的 head 分支名可能与本地分支名不同，例如 `fix/ocr-review-hardening` 的 PR head 是 `chore/ocr-hardening-pr`）。可靠判据只有两条：`git diff origin/main <branch>` 为空，或「merge-base→分支」的 `--shortstat` 与 `main` 上对应 squash 提交的 `--shortstat` 逐位一致。
- **`main` 工作区必须干净**：未完成的工作一律进分支，不要以未提交状态挂在 `main` 上——它会挡住 `git pull --ff-only`，也会让「哪些改动还在飞」无法从引用里看出。
- **归档统一 `attic/` 前缀，且只在本地**：标签指向的提交可以随时 `git branch <名> attic/<名>` 复活。不要推远端——推上去会让每个 `git fetch --tags` 的人（含 CI）都看到一堆非版本标签，「正式发布了哪些版本」随之模糊。
- **工作树只用于并行长任务**，合并后立即清理；`git worktree list` 里长期挂着条目等同于孤儿分支。
- **Windows 删工作树的坑**：`git worktree remove` 遇到 `node_modules` 长路径会以 `failed to delete: Filename too long` 失败，而它此时**已经注销了元数据**，只留下一个无主目录。可靠做法是先 `node -e "fs.rmSync(path,{recursive:true,force:true})"`（Node 会加 `\\?\` 前缀绕开 MAX_PATH）再 `git worktree prune`。
- **清理后用 `git gc`，不要加 `--prune=now`**：默认行为保留 reflog，它是唯一「不需要任何操作就自动存在」的回滚网；换来的体积收益不值得。
