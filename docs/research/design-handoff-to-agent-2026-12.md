# 原型定稿 → 编码 Agent 的交接流水线调研

> **快照说明**：本文是 2026-12-03 的联网调研记录，正文保留当日来源的原文主张与访问时的文档状态。外部文档（尤其 Figma、Playwright、Storybook 的页面结构）会继续演进，引用处附 URL 与访问日期；与后续决策冲突时，以 `docs/adr/` 与 `docs/contracts/` 为准。
>
> 调研日期：2026-12-03
> 调研范围：官方文档 / 规范 / 源码仓库（Figma Developer Docs、W3C DTCG、Style Dictionary、Tailwind CSS、Anthropic、OpenAI、Google ADK 与 Jules、GitHub Spec Kit、Kiro、Microsoft Playwright、Storybook/Chromatic）
> 仓内对照基线：`docs/adr/0008`、`docs/adr/0009`、`packages/renderer/docs/DESIGN.md`、`packages/renderer/docs/prototypes/`、`docs/contracts/data-model.md`、`docs/specs/PRD.md` v3.1
> 方法：`curl` 抓取一手页面/PDF 原文并本地比对；未取到或自相矛盾的来源一律标注「未采信」。本文**不代表任何代码已改动**。

---

## 结论（一页内可读完）

1. **交接物不是「一张定稿图」，是三件套**：机器可读的设计事实（令牌 / 几何 / 组件映射）、切成可独立验收的任务单、每条任务一个能跑出 pass/fail 的命令。Figma 官方在 MCP 文档里自己否掉了「一键设计转成品代码」的想象：MCP 只给 agent「结构化的设计上下文」，成品代码由 agent 写，且质量取决于上下文、模型与提示词的清晰度（[R1][R2]）。
2. **令牌必须先落到代码里的单一真源，再谈页面**。DTCG 的 2025.10 版格式模块是当前唯一跨工具的设计令牌交换规范（Final Community Group Report，**不是** W3C Standard）；Style Dictionary 与 Tailwind v4 `@theme` 都把令牌当成「生成工具类/平台产物的输入」而非「文档里的表格」（[R7][R8][R9]）。本仓已有更硬的同类约束：ADR-0008 §3 规定机械事实以代码为真源，`scripts/verify-prebuild.ts` 已对 `text-[Npx]`、`--ant-*` 越界、白名单外 hex 硬失败。
3. **每个阶段都要以机器判据收尾**。Anthropic、OpenAI、Google 三家官方指南给出的是同一条建议的三种说法：给 agent 一个能跑出 pass/fail 的检查，它才能自己收敛；没有检查，「看起来做完了」就是它唯一依据（[R11][R12][R13]）。
4. **视觉验收只能靠截图回归，不能靠「让 agent 自己看像不像」**。Playwright 官方 `toHaveScreenshot` 提供参考图生成、像素阈值、`--update-snapshots` 与 `screenshot.css` 过滤动态元素；并明确警告基线必须与运行环境一致（官方原文列出的影响因素包括 host OS、version、settings、hardware、headless mode 等）（[R17]）。Storybook/Chromatic 官方则把「CI 里必过 UI Tests 检查」写成防回归的推荐做法（[R19][R20]）。
5. **反面证据集中在三类**：①让 agent 猜设计（大选区、纯截图、无组件映射）——Figma 官方专门写了「Avoid selecting large, heavy frames」；②一次性大改（整页/整壳重写）——OpenAI 官方指南明确推荐 incremental approach；③没有可运行反馈回路——Anthropic 官方把这点列为 agent 停在「看起来完成」的根因（[R6][R12][R11]）。
6. **本仓的最大风险不是技术，是信号自相矛盾**：`packages/renderer/docs/prototypes/README.md:3`、`packages/renderer/docs/DESIGN.md:93`、`docs/adr/0009-monochrome-editorial-and-three-tab-ia.md:18` 三处都写着「原型草案 v0、未定版、定版前不作为实现依据」。若定稿了却不回写这三处状态，agent 读到的是「别拿它当依据」，与用户「已定稿」的口头指令直接冲突。**阶段 0 必须是状态回写，而不是让 agent 开始写页面。**
7. **推荐顺序**：状态冻结（0）→ 令牌与颜色链路（1）→ 几何/数据契约（2）→ IA 骨架与 e2e 选择器同步（3）→ 逐画布页面（4）→ 截图基线冻结（5）。跨阶段合并会把翻车点叠成不可定位的失败。
8. **本仓还缺 6 件治理件**：ADR 记录「设计令牌是否算机械事实」、原型↔DESIGN 一致性检查脚本、`verify:prebuild` 覆盖 `.css`、截图基线目录与 CI 环境策略、Agent 任务单模板、C-05 从「一行备注」拆成「带判据的 5 条子项」（见第四节）。

---

## 一、一手来源的共识

### 1.1 「机器可读的设计信息」不等于截图

Figma 的 MCP 服务器文档把定位写得很克制，逐句引用（原文，非转述）：

- 定位：「The Figma MCP server brings Figma into your AI workflow. It gives AI agents the design context they need to generate code from your Figma files, and lets agents write native Figma content back to the canvas.」（[R1]）
- 否认一键交付：「The MCP server isn't a one-click way to turn designs into finished code. It connects Figma to your MCP client and gives your agent structured design information to work from.」（[R2]）
- 责任划分：MCP 侧只做「Gets structured design context from the Figma layers you choose, including frames, components, layout, and variables」；agent 侧「Writes the final code, adapting the layout, reusing components, and following your prompts and codebase」，并且「Only knows your design system conventions if you share them through Code Connect, variables, rules, or your prompts」（[R2]）。
- 结果归因：「Produces results that depend on the quality of the context, the model, and how clear your prompt is」（[R2]）。

对「设计事实应当以什么形态交给 agent」，官方给出的四条具体作业（[R3]）：

1. 把重复元素做成组件，让 agent「复用同一份代码」；
2. 用 **variables** 描述 spacing、color、corner radius、typography，理由是「so your agent can reference your tokens instead of hardcoded values」；
3. 图层与组件命名要有语义，替掉 `Frame1268` / `Group5`；
4. 用 auto layout，官方理由是「avoids absolute positioning, which usually leads to cleaner, more predictable code」。

另有两条与「规则文件」直接相关：`Add custom rules and instructions` 建议把「老手会口头交代的潜规则」写成项目级规则——用哪些布局组件、文件放哪、怎么命名、什么绝对不能硬编码；并且 MCP 自带 `create_design_system_rules` 提示词，能按代码库草拟规则文件（[R5]）。

> **本仓映射**：Snapword 没有 Figma，等价物是 `packages/renderer/docs/DESIGN.md`（事实表）、`packages/renderer/src/styles/`（令牌实现）、`packages/renderer/src/components/ui/`（可复用件：`AppCard` / `CardTitle` / `CodeHighlight` / `EllipsisText` / `StatusTag`）、`AGENTS.md`（项目级规则）。也就是说，本仓的「机器可读性」下限是「agent 能 grep 到的常量、类名、组件路径」，上限是「agent 能 import 的令牌对象」；而现状停在「DESIGN.md 的 Markdown 表格 + antd cssVar 运行时链路」，两者之间没有可编程接口。

### 1.2 令牌即代码：DTCG、Style Dictionary、Tailwind v4 的官方口径

**W3C DTCG 格式模块**（Design Tokens Format Module 2025.10，Final Community Group Report，2025-10-28）是该领域目前唯一的跨工具格式规范。原文关键事实（[R7]）：

- 状态自我限定：「This specification was published by the Design Tokens Community Group. It is not a W3C Standard nor is it on the W3C Standards Track.」——采信为「事实上的交换格式」，不作为合规强制。
- 动机：「Maintaining a “single source of truth” for design tokens and automatically keeping design and development tools in sync with it」；并指出各工具导出的令牌格式「are all tool-specific」，导致团队必须自建 glue 代码。
- 语法要点：DTCG 用 `$value` / `$type` / `$description`（与 Style Dictionary 旧格式的 `value` / `type` / `comment` 不同）。

**Style Dictionary** 官方文档（[R8]）：

- 「Design tokens are the platform-agnostic way to define design decisions, and are the main input for Style Dictionary.」
- 兼容性：「Currently, Style Dictionary is forward-compatible with the Design Token Community Group spec」；v4 两种格式都能读，但「pick one though as they cannot be combined inside a single Style Dictionary instance」。

**Tailwind CSS v4** 官方文档把令牌直接等同为工具类 API（[R9]）：

- 「Using utility classes as an API for your design tokens.」
- `@theme` 指令的语义：「Theme variables aren't just CSS variables — they also instruct Tailwind to create new utility classes that you can use in your HTML.」
- 约束：`@theme` 变量「are also required to be defined top-level and not nested under other selectors or media queries」；不需要对应工具类的普通变量应放在 `:root` 而非 `@theme`。

> **本仓映射（关键差异）**：本仓当前的颜色链路是 `paseo-antd-themes` 的 `ThemeConfig` → antd `cssVar: { key: 'css-var-app' }` 生成 `--ant-*` → `packages/renderer/src/styles/index.css:23-41` 映射为 `--color-*` → `@theme inline` 暴露为 Tailwind 类。这条链路上**没有任何一个 agent 可直接读取的令牌表**：`packages/renderer/src/styles/design-tokens.ts` 现在只有 22 行，职责是切 `data-theme` 与挂 `css-var-app` 类，不含任何色值；色值全部藏在第三方包 `paseo-antd-themes@^0.2.2` 的 `claudeLightTheme` / `paseoDarkTheme` 里。DESIGN.md §3.3 的 Chestnut 五阶（`#F7F1EB` / `#E7DAB6` / `#7D553B` / `#724933` / `#663E2B`）在代码里 **一次都没出现过**（全仓 `packages/renderer/src` 搜 `7D553B` 为 0 命中）。

### 1.3 Agent 工程指南：明确验收标准 + 可执行反馈回路 + 小步推进

**Anthropic — Building effective agents**（[R10]，工程博客原文）：

- 「When building applications with LLMs, we recommend finding the simplest solution possible, and only increasing complexity when needed.」
- 对框架的批评：「they often create extra layers of abstraction that can obscure the underlying prompts and responses, making them harder to debug. They can also make it tempting to add complexity when a simpler setup would suffice.」
- 提示链（prompt chaining）的适用条件：「ideal for situations where the task can be easily and cleanly decomposed into fixed subtasks」，代价是延迟换取准确率。

**Anthropic — Claude Code best practices**（[R11]，官方文档，2026-12-03 抓取）：

- 核心论断：「Claude stops when the work looks done. If it has nothing to run that tells it whether the work actually _is_ done, “looks done” is all it has to go on. In practice that makes you the test suite, and every mistake sits there until you happen to notice it.」
- 可接受检查的形式（官方列举，注意第五项）：「A test file / A build's exit code / A linter / A script that diffs output against a fixture / **A browser screenshot next to the mockup**」。
- 一句话级建议：「If your repo already has one of these, the single most useful line in your `CLAUDE.md` is the command that runs it.」
- 证据要求：「Whichever option you use, ask Claude for _evidence_: the command it ran and its output, or the screenshot.」
- 按规格而不是按「找 bug」评审：官方示例提示词为 `use a subagent to review the rate limiter diff against SPEC.md, check every requirement is implemented and the listed edge cases have tests, report gaps that affect correctness and skip style`，并警告「A reviewer that's asked to find problems will always find _something_.」
- 提示词具体化的对照表：「fix the login bug」→「users report login fails after the session times out. look at token refresh in src/auth/, write a failing test that reproduces it, then fix it」；「add a calendar widget」→「follow the pattern in HotDogWidget.php … no new libraries」。
- 交接式前置动作：「If you already have the thing Claude needs, hand it over instead of describing it: A file（`@` 路径）/ An image（贴设计截图）/ Command output」。

**OpenAI — A practical guide to building agents**（[R12]，PDF 原文，本地 `pdftotext` 提取）：

- 「Providing smaller, clearer steps from dense resources helps minimize ambiguity and helps the model better follow instructions.」
- 「While it's tempting to immediately build a fully autonomous agent with complex architecture, customers typically achieve greater success with an incremental approach.」
- 「A single agent can handle many tasks by incrementally adding tools, keeping complexity manageable and simplifying evaluation and maintenance.」
- 评估先行的顺序：「Set up evals to establish a performance baseline」→「Focus on meeting your accuracy target with the best models available」→「Optimize for cost and latency by replacing larger models with smaller ones where possible」。

**Google — Agent Development Kit（ADK）评估文档**（[R14]）：

- 「Before automating agent evaluations, define clear objectives and success criteria」；随后三项：「Define Success: What constitutes a successful outcome for your agent?」「Identify Critical Tasks」「Choose Relevant Metrics」。
- 评估维度不止结果：「Evaluate Trajectory and Tool Use」（步骤、工具选择、路径效率）与「Evaluate the Final Response」；「The trajectory is just a list of steps the agent took before it returned to the user.」

> **三家的共同点**：验收标准必须是**写在交接物里的、可判定的**东西；评估要覆盖「过程」而不只是「终稿」；复杂度按需递增，不要一步到位。

### 1.4 规格 → 任务分解 → 逐任务验收（spec-driven / contract-first）

**GitHub Spec Kit**（[R15]）把 SDD 做成 agent 可执行的命令序列，原文流程为 `constitution` → `specify` → `plan` → `tasks` → `implement` → `converge`，并明确两点操作纪律：

- 「Run these skills in your agent's chat, not your terminal, one at a time, reviewing each result before continuing.」
- 「Repeat implement and converge until convergence reports `Converged`.」

其产物形态是「结构化过程 + 可复用模板 + documented outcomes」，并把 bug 修复做成独立入口（assess → fix → 记录验证），说明官方把「诊断」与「实现」视为不同流程而非同一提示词里混做。

**AWS Kiro specs**（[R16]）给的是同一思路的另一种文件切分：

- 「Every spec generates three key files」：`requirements.md`（用户故事 + 验收标准）/ `design.md`（架构与序列图）/ `tasks.md`（「discrete, trackable tasks」，可在任务面板标记 in-progress / completed）。
- 任务粒度的官方措辞：「Generate discrete, executable implementation tasks in `tasks.md`」「Trackable tasks with clear outcomes」「Run tasks individually or all at once」。

**Google Jules**（[R18]）从产品侧印证「先计划再写码」：

- 「Once you start a task in Jules, it generates a plan before writing any code. This lets you know the direction Jules will take while it works on the task. From here, you can also iterate with Jules on the plan before any code is written.」
- 并且 Jules 官方读仓库根的 `AGENTS.md`：「Jules now automatically looks for a file named AGENTS.md in the root of your repository … Jules uses this file to better understand your code and generate more relevant plans and completions.」

> **本仓映射**：本仓已有 `AGENTS.md`（全局 + 包级）与 `docs/agents/`，这层「给 agent 的常驻规则」与 Jules/Spec Kit 的机制对得上；缺的是**按画布切分的 `tasks.md` 等价物**——现在只有 `docs/progress-checklist.md:176` 的 C-05 一行备注，把「单主题换肤 + 3 Tab + 420px 抽屉 + 440×320 + translation_history 落库」压成一句话，没有任何一条带判据。

### 1.5 视觉验收的机械手段：截图回归 = 门禁

**Playwright — Visual comparisons**（[R17]）：

- 机制：「Playwright Test includes the ability to produce and visually compare screenshots using `await expect(page).toHaveScreenshot()`. On first execution, Playwright test will generate reference screenshots. Subsequent runs will compare against the reference.」
- 基线生成时官方会做稳定性处理：「This method took a bunch of screenshots until two consecutive screenshots matched, and saved the last screenshot to file system.」
- **环境约束（最容易被忽略的一条）**：「Browser rendering can vary based on the host OS, version, settings, hardware, power source (battery vs. power adapter), headless mode, and other factors. For consistent screenshots, run tests in the same environment where the baseline screenshots were generated.」
- 基线按「浏览器名 + 平台」分文件（`example-test-1-chromium-darwin.png`），跨项目时用 project 名替代。
- 更新与容差：`--update-snapshots`；`maxDiffPixels` 与 `threshold`（内部用 `pixelmatch`）；`screenshot.css` 可注入样式「to filter out dynamic or volatile elements, hence improving the screenshot determinism」。
- 官方另提示：截图会捕获当前 hover 态，需先把鼠标移开。

**Playwright Test Agents**（[R21]）：官方产品化的三段循环 —— `planner`（探索应用，产出 Markdown 测试计划）、`generator`（把计划转成 Playwright 测试文件）、`healer`（跑测试并自动修复失败）。这说明「先计划、再生成、失败自愈」已经是官方认可的 agent 工作形态。

**Storybook / Chromatic**（[R19][R20]）：

- Storybook：「compare those snapshots to baselines — last known “good” snapshots」，并且「When you enable visual testing, every story is automatically turned into a test.」
- Chromatic 的 PR 门禁：「your pull/merge requests will be badged with a UI Tests check … **Make the check required in your Git provider to prevent accidental UI bugs from being merged.**」
- Chromatic 面向 AI 的主张三句：「Tests inject feedback - errors, warnings, and logs - into an agent's internal loop without humans needing to intervene.」「Agents self-heal deterministic issues, iterating with tests until they pass.」「Conformance depends on context. Agents need to understand how components behave and how they're meant to be used.」

### 1.6 一条容易被跳过的共识：设计侧要为「可被消费」而整理

Figma 官方在同一份文档里给了两条**反面**作业规范（见第二节），其正面版本是：小选区、结构化上下文、明确的组件映射（Code Connect）、明确的变量。换算到本仓，就是「画布 → 组件 → 令牌」三者的对应关系必须显式，不能靠 agent 从 HTML 里反推。

---

## 二、反模式与证据

### 2.1 只给截图 / 只给大选区，让 agent 猜设计

- Figma 官方：「Large selections can slow down the tools, cause errors, or return incomplete results when there's too much context for your agent to process.」推荐「Generate code for smaller sections or individual components, like a card, header, or sidebar」，并在结果不对时回到三件事：「how your Figma file is structured, how your prompt is written, and what context your agent is getting.」（[R6]）
- Figma 官方：agent「Only knows your design system conventions if you share them through Code Connect, variables, rules, or your prompts.」（[R2]）
- Figma 官方：当你要变量却拿到代码，原因是「Your agent chooses which tool to use based on your prompt, and sometimes it chooses the wrong one」——即模糊的请求会被 agent 用最省事的方式满足（[R4]）。

**本仓含义**：`packages/renderer/docs/prototypes/01–06` 是独立 `1280×800` 静态页、Tailwind CDN、无构建、**大量硬编码 hex**（实测各页 hex 字面量：01=90、02=143、03=200、04=145、05=130、06=123，合计 831 处；`7D553B` 出现 53 次）。把这 6 个 HTML 直接丢给 agent 让它「照着重写」，等于让它从 831 个色值里猜哪几个是令牌、哪几个是一次性装饰。

### 2.2 一次性重写整页 / 整壳

- OpenAI 官方：「While it's tempting to immediately build a fully autonomous agent with complex architecture, customers typically achieve greater success with an incremental approach.」（[R12]）
- Anthropic 官方：「we recommend finding the simplest solution possible, and only increasing complexity when needed.」（[R10]）
- Spec Kit 官方把「一次一个、逐个复核」写成了操作纪律：「Run these skills in your agent's chat … one at a time, reviewing each result before continuing.」（[R15]）
- Jules 官方把「先出 plan 再写码」做成了流程，并允许在写码前迭代 plan（[R18]）。

**本仓含义**：本次转向同时动 5 个维度（单主题、3 Tab、420px 抽屉、440×320 浮卡、历史落库），其中 3 个跨包（renderer / shared / main）。任何「一次 PR 全改完」的交接，都会让 `pnpm typecheck` 的失败无法归因到具体维度。

### 2.3 没有可运行反馈回路

- Anthropic 官方原话见 §1.3：「In practice that makes you the test suite, and every mistake sits there until you happen to notice it.」（[R11]）
- Google ADK 官方把「定义成功标准」放在自动化评估之前，隐含的前提就是「没有标准的自动化只是噪声」（[R14]）。

**本仓含义**：本仓已有 `pnpm typecheck` / `lint` / `test` / `verify:prebuild` / `test:e2e` / `i18n:check` 六条命令，但**没有任何一条能回答「页面长得对不对」**。`.config/playwright.config.ts:22` 现在是 `screenshot: 'only-on-failure'`（失败时留证据），不是基线比对——即视觉维度目前完全没有判据。

### 2.4 截图基线跨环境生成

- Playwright 官方：「For consistent screenshots, run tests in the same environment where the baseline screenshots were generated.」，并把影响因素列到「power source (battery vs. power adapter)」这种粒度（[R17]）。

**本仓含义**：Windows 桌面 Electron 应用的字体渲染与 DPI 缩放差异比浏览器更明显。若基线在某台 125% 缩放的机器上生成、CI 在 100% 上跑，会得到稳定但无意义的「红」——团队随后会关掉这个门禁。

### 2.5 让审查者「去找问题」

- Anthropic 官方：「Don't drop the `skip style` part of that prompt. A reviewer that's asked to find problems will always find _something_. If you fix every finding, you end up with extra abstraction layers and tests for cases that can't happen.」（[R11]）

**本仓含义**：本仓的 `pnpm pr-review` 流程若用「找 bug」式提示词审视觉改动，会产生大量风格层重构建议，与 DESIGN.md §1「五条工程纪律」的克制取向相反。视觉阶段的评审提示词应写成「对照 DESIGN.md §4.x 与本画布原型，报告影响正确性的偏差，跳过风格偏好」。

### 2.6 把 agent 当一次性生成器

- Chromatic 官方：「Run the same prompt 100 times and you'll get 100 different UIs. These effects compound when AI is embedded into a frontend workflow.」（[R20]）
- 官方给出的对策是「测量」而非「再加提示词」：跟踪 UI context coverage、success rate、time to prompt completion、token usage。

**本仓含义**：同一画布反复重生成会稳定地产生不同实现。应当固定「一次画布 = 一次交接 = 一份基线」，而不是让 agent 自由重画。

### 2.7 规格与代码双真源（仓内证据，非外部来源）

`docs/adr/0008-doc-authority-chain.md` 的背景段自己记录过这类事故：「P5/P6 期间新增的四份功能规格 … 改变了契约已冻结的事实，却只写进规格：B-04 缺 `word-judge-v1` 提示词、B-03 缺 `personas` 表、PRD 卡片几何仍是 420px」。ADR-0008 的决策 3 因此规定：几何常量、通道目录、表结构分别以 `packages/shared/src/constants/window-geometry.ts`、`packages/shared/src/constants/ipc-channels.ts`、`packages/main/src/db/schema.ts` 为准。

本次转向正处在这条规则的边缘：`docs/adr/0009` 已把 `CARD_WINDOW_WIDTH/HEIGHT` 指向 `packages/shared/src/constants/window-geometry.ts:41,43`，但代码里仍是 `400` / `280`；`docs/contracts/data-model.md:426` 的 `translation_history` 表在 `packages/main/src/db/schema.ts` 里不存在（该文件只有 `vocabulary`(:13)、`term`(:76)、`setting`(:120)、`personas`(:136) 四张表）。**规格已写、代码未实现**是当前唯一合法的中间态，但它的合法性依赖「代码未写前就不断言已实现」——所以交接的第一步是让 agent 知道「这些是目标态」，而不是让它以为「文档写错了」。

---

## 三、给 Snapword 的分阶段交接流水线

设计原则（来自上文证据）：**一次只跨一个维度；每阶段一个可跑命令收尾；产物落在仓库里而不是对话里。**

### 阶段 0 — 冻结与登记（人工，1 个 PR）

| 项       | 内容                                                                                                                                                                                                                                                            |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 输入物   | `docs/adr/0009-monochrome-editorial-and-three-tab-ia.md:18`（原型「草案、未定版」表述）、`packages/renderer/docs/prototypes/README.md:3`（同）、`packages/renderer/docs/DESIGN.md:93`（同）、`docs/progress-checklist.md:176`（C-05 一行备注）                  |
| 产物     | ①三处状态写为「定版 v1（2026-12-03）」；②新建 `docs/tasks/0009-visual-ia-handoff.md`，把 C-05 拆成 5 条带判据的任务（令牌 / 几何 / IA / 画布 / 历史落库）；③每条任务写明「输入物路径 + 完成判据 + 不做清单（指向 PRD §2.5）」                                   |
| 完成判据 | 可机器验证的部分：`grep -r "未定版" packages/renderer/docs docs/adr` 无命中；5 条任务每条都含至少一个 `pnpm` 命令或脚本路径                                                                                                                                     |
| 翻车点   | 只改 README 不改 ADR/DESIGN → agent 读到三份互相矛盾的文档后倾向于「保守不动」或「局部乱改」。另外 ADR-0009 把「页面细节迭代」与「五项方向变更」分开：定版属状态变更，不需要新 ADR，但**必须**在同一 PR 回写，否则违反 AGENTS.md 红线 5（文档与代码同 PR 同步） |

### 阶段 1 — 令牌与颜色链路（renderer 单包）

| 项       | 内容                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 输入物   | `packages/renderer/docs/DESIGN.md` §2（十二个设计系统表）、§3.1（中性/表面四色）、§3.2（文字三档 + 实测对比度）、§3.3（Chestnut 五阶）；`packages/renderer/src/styles/index.css:23-41`（`--color-*` 映射表）；`packages/renderer/src/styles/tokens.css:9`（`--window-bg: #f0ede2` 旧奶油底）、`:32`（深色分支）；`packages/renderer/src/styles/antd-theme.ts:2`（`claudeLightTheme, paseoDarkTheme` 双槽）；`scripts/verify-prebuild.ts:12`（hex 白名单只放行 `styles/design-tokens.ts`）                                                                                                                                                   |
| 产物     | ①一张 agent 可读的令牌表（DTCG 形状：`$value`/`$type`/`$description`）；②`--color-*` 语义名与 DESIGN.md §3 逐行对齐，Chestnut 五阶全部有变量；③删除深色分支与主题切换；④`--window-bg` 改为 `#FFFFFF` 与 DESIGN.md §1 第 5 条对齐                                                                                                                                                                                                                                                                                                                                                                                                            |
| 完成判据 | `pnpm typecheck` + `pnpm lint` + `pnpm test` + `pnpm verify:prebuild` 全绿；`grep -rn "paseo" packages/renderer/src` 为空；`node scripts/contrast-check.mjs`（C-05 已记载该脚本口径，需先确认文件是否存在，不存在则本阶段补建）输出无 <4.5:1 的正文组合                                                                                                                                                                                                                                                                                                                                                                                     |
| 翻车点   | ①`paseo-antd-themes` 只有 `claudeLightTheme` / `paseoDarkTheme`，没有 Chestnut；agent 极易去改 `node_modules` 或 `extendTheme` 覆盖第三方语义 → 应明确「本阶段允许脱离 paseo，自建 `ThemeConfig`」。②在 `.tsx` 里写 `#7D553B` 会被 `verify-prebuild` 硬拦（该脚本扫 `text-[Npx]`、`var(--ant-*)`、白名单外 hex）；色值必须落在 `design-tokens.ts`（白名单）或 CSS 里。③**门禁盲区**：该脚本的 `listSourceFiles` 只收 `.ts`/`.tsx`，`.css` 里的 hex 完全不检查 → 令牌若只落在 CSS，等于绕过门禁（见第四节治理件 3）。④新增语义变量必须同时登记 `index.css` 与 `@theme inline`，否则 Tailwind 类不存在但 `typecheck` 不报错，运行时静默丢样式 |

示意（DTCG 形状的令牌表，**示意而非最终设计**）：

```json
{
  "color": {
    "$type": "color",
    "bg": {
      "container": { "$value": "#FFFFFF", "$description": "主画布 / 刊物舞台" },
      "primary": {
        "$value": "#FAFAFA",
        "$description": "次级表面 / 边栏与底栏"
      },
      "sunken": { "$value": "#F5F2EE", "$description": "凹槽 / 代码胶囊底" }
    },
    "brand": {
      "100": { "$value": "#F7F1EB" },
      "200": { "$value": "#E7DAB6" },
      "500": { "$value": "#7D553B", "$description": "唯一品牌强调色" },
      "600": { "$value": "#724933" },
      "700": { "$value": "#663E2B" }
    }
  }
}
```

### 阶段 2 — 几何与数据契约（shared + main）

| 项       | 内容                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 输入物   | `docs/adr/0009` 决策 3、4；`packages/shared/src/constants/window-geometry.ts:41,43`（现值 400/280）；`docs/contracts/data-model.md:426-441`（§4.6a 字段字典 + 500 条 FIFO 不变量 + 备份隔离）；`packages/main/src/db/schema.ts`（无该表）；`packages/main/src/services/history.service.ts:11,14`（`maxItems = 20` 内存数组）；`packages/main/drizzle/`（已有两个迁移目录，命名形如 `20261114140345_rapid_katie_power`）                                                                                                               |
| 产物     | ①`CARD_WINDOW_WIDTH = 440` / `CARD_WINDOW_HEIGHT = 320`；②`translation_history` 表 + Drizzle 迁移；③`history.service.ts` 由内存数组改为 SQLite 读写，写入同事务 FIFO 淘汰；④`packages/shared/src/schemas/history.ts` 若字段有变则同步                                                                                                                                                                                                                                                                                                 |
| 完成判据 | `pnpm test`（含依赖常量的断言，`window-geometry.ts:5` 注释已声明 `e2e/window-state.spec.ts` 会自动跟随）；`pnpm verify:prebuild`；迁移可重复生成（`drizzle-kit generate` 而非手写 SQL）                                                                                                                                                                                                                                                                                                                                               |
| 翻车点   | ①`window-geometry.ts` 是单一数值真源，改它会连带 `e2e/window-state.spec.ts`——这是设计意图，不是回归。②ADR-0008 §2 要求「规格改契约必须回写」：本阶段是反向的（契约已写、代码补齐），落地后必须让 data-model 的「以 Drizzle 迁移为准」指针**继续**指向代码，不要反过来把 DDL 抄回 Markdown。③`history.service.ts` 有 `broadcast(IPC_CHANNELS.HISTORY_EVENT_CHANGED, …)` 推送语义，改成 DB 后若忘记在事务提交后广播，renderer 抽屉会静默不刷新。④异常必须走 `.agents/rules/logging-specification.md`，不要在 catch 里写裸 `console.log` |

### 阶段 3 — IA 骨架（renderer，改动面最大的一个 PR）

| 项       | 内容                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 输入物   | `packages/renderer/docs/DESIGN.md` §4.1（主窗口 1280×800、顶栏 48px、3 Tab、激活下划线 2px）、§2（z-index 30/40/50）；`packages/renderer/src/components/layout/Header/index.tsx:19`（`NAV_TARGETS`）、`:80`（`data-testid="nav-history"`）、`:122`（antd `Segmented`）；`packages/renderer/src/components/layout/CommandPalette/`；`packages/renderer/src/stores/useAppStore.ts`                                                                                                                                                                                        |
| 产物     | ①顶栏改为 3 个文本 Tab（自绘下划线，弃用 `Segmented`）；②移除独立「历史」路由，新增右侧 `420px` 抽屉（`Ctrl+H`），层级按 §2 的 40/50；③`Ctrl+K` 指令集删除「切换主题」                                                                                                                                                                                                                                                                                                                                                                                                  |
| 完成判据 | `pnpm test`（store/路由单测）；`pnpm test:e2e` 必须绿——注意 `e2e/first-screen.spec.ts:76`、`e2e/titlebar.spec.ts:47`、`e2e/updater.spec.ts:30` 三处依赖 `[data-testid="nav-settings"]`；`pnpm i18n:extract` + `pnpm i18n:check`                                                                                                                                                                                                                                                                                                                                         |
| 翻车点   | ①`Segmented` 换成自绘 tab 后，测试选择器命中的 DOM 结构变了（antd `Segmented` 的 label 是包裹元素），三处 e2e 可能从「点击不到」变成「点击到了但没切换」——**先跑 e2e 再调样式**。②删除「历史」一级导航后，`messages.po` 里的历史页词条会变成孤儿，必须 `i18n:extract --clean` 后重查（源语言 `zh-CN`，Source-as-Key：中文文案本身就是 key，删文案等于删 key，手工保留会导致 `i18n:check` 报缺译）。③抽屉 z-index 自造 `9999` 会绕过 DESIGN.md §2 的层级登记制度。④新增/改名的 `data-testid` 会静默影响 e2e，改动前先 `grep -rn "data-testid" e2e packages/renderer/src` |

### 阶段 4 — 逐页落地（renderer，一页 1 个 PR）

> **勘误（2026-12-06，原型定版后）**：原稿假定存在 6 张单画布 `prototypes/0N-*.html`，这些文件已在定版时删除；现行产物是单一可交互原型 `Snapword-Prototype.html`（7630 行）。因此切分依据改为 **`DESIGN.md` 的 §4.x 小节**，不是「画布」。归档的 `design-spec.md` / `direction-approved.md` / `directions.md` 已移入 `prototypes/_archive/`，本报告的阶段 4 输入物不得再引用它们。

| 项       | 内容                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 输入物   | 每个 PR 只给三样：`packages/renderer/docs/DESIGN.md` §4.x 对应小节 + `packages/renderer/docs/prototypes/Snapword-Prototype.html` 中对应区块（只读参考，禁拷 class/hex，见 DESIGN.md §3.6）+ `packages/renderer/src/components/ui/` 现有件清单（`AppCard` / `CardTitle` / `CodeHighlight` / `EllipsisText` / `StatusTag`）；外加 `docs/specs/interaction-spec-v2.md` v2.2 中该页的 RD/RC/RM 条目                                                                                                                                                                                                                                                                                                                                                                                  |
| 产物     | 一个画布对应的页面/组件改造；新增组件先复用 `components/ui`，不足再新建                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 完成判据 | `pnpm lint`（Biome 禁桶文件 `noBarrelFile`、`noReExportAll`） + `pnpm verify:prebuild` + `pnpm i18n:check` + 该页单测                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 翻车点   | ①**禁桶文件**：每个画布会新增若干组件，`components/Xxx/index.tsx`（一组件一文件夹的本体实现）是允许的，但别为了「好 import」新增 `components/xxx/index.ts` 重导出层。②**i18n Source-as-Key**：原型里的中文示例文案是「视觉样本」，不是词条来源（`packages/renderer/docs/prototypes/README.md` 纪律已写明）；直接把原型文案粘进 lingui 的 `t` 宏模板字符串会引入大量一次性文本。③**hex 泄漏**：原型 831 处 hex 里绝大多数是一次性装饰，必须映射到 §3 的令牌；`verify-prebuild` 会拦 `.tsx` 里的 hex，但拦不住「新增一个未登记的语义类」。④浮卡 440×320 的可用高度按 DESIGN.md §4.2 预算，不要把原型里 `1280×800` 的间距直接搬进 440 宽的卡片。⑤组件内部状态（loading/empty/error）在原型里可能是静态截帧，需按 §7「空态 / 加载 / 错误」recipes 补齐，否则视觉验收过了但真实路径崩 |

示意（一次画布交接的任务单，**示意而非最终模板**）：

```markdown
## 任务：04 生词本 Master-Detail（38/62）

输入：DESIGN.md §4.1 + §7；prototypes/04-vocabulary.html；components/ui 现有清单
不做：音标/朗读（PRD §2.5）、CSV 导出（PRD §2.5）、暗色模式（PRD §2.5）
判据：pnpm lint && pnpm typecheck && pnpm i18n:check && pnpm test
证据：上述命令输出 + 截图 e2e/screenshots/vocabulary-1280x800.png
允许触碰：packages/renderer/src/features/vocabulary/**、components/ui/**（仅新增）
```

### 阶段 5 — 截图验收基线（e2e）

| 项       | 内容                                                                                                                                                                                                                                                                                                                                                                                |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 输入物   | `e2e/helpers/electron.ts`（`launchElectronApp`）、`e2e/helpers/fixture.ts`（worker 级单实例 Electron）、`.config/playwright.config.ts`（`testDir: e2e`、`workers: 1`、`screenshot: 'only-on-failure'`）、`packages/shared/src/constants/window-geometry.ts`（窗口尺寸常量）                                                                                                         |
| 产物     | 每画布一个 `e2e/canvas-0N.spec.ts`，内含 `await expect(page).toHaveScreenshot('canvas-0N.png')`；基线图片入库到 Playwright 默认目录 `e2e/canvas-0N.spec.ts-snapshots/`                                                                                                                                                                                                              |
| 完成判据 | `pnpm test:e2e` 在**固定环境**（同一 Windows 版本、同一缩放比例、同一 Electron 版本、同一 headless 设置）绿；`--update-snapshots` 只在人工比对原型后执行，并单独提交基线 PR                                                                                                                                                                                                         |
| 翻车点   | ①跨环境生成基线 → 稳定的假失败（§2.4）。②动画（DESIGN.md §5 四拍微动效）会让截图抖动，需 `screenshot.css` 关动画或对区域做 mask。③截图会捕获 hover 态，取图前需 `mouse.move(0,0)`。④`workers: 1` 是既有约束（Electron 显示/进程锁），不要为提高截图覆盖率改成并行。⑤`toHaveScreenshot` 默认容差在字体渲染不同的机器上可能直接失败，先跑一次生成基线再定 `maxDiffPixels`/`threshold` |

示意（Playwright 配置片段，**示意**）：

```ts
// .config/playwright.config.ts 追加（示意）
expect: {
  timeout: 10_000,
  toHaveScreenshot: { maxDiffPixels: 0, threshold: 0.2, animations: 'disabled' },
},
```

---

## 四、本仓还需补的最小治理件

1. **ADR-0010「设计令牌是否属于机械事实」**。ADR-0008 §3 枚举了三类机械事实（几何常量、通道目录、表结构），**没有**设计令牌。本次单主题改造后，令牌表会成为新的第四类真源；不写 ADR，下一轮视觉调整必然重演「规格里抄一份 hex、代码里存一份 hex」的漂移。要点：令牌表放哪个文件、是否保留 antd `cssVar` 链路、Chestnut 五阶与 `--color-*` 的命名映射、`@theme inline` 是否继续作为 Tailwind 出口。
2. **原型 ↔ DESIGN ↔ 令牌 一致性检查脚本**（例如 `scripts/check-design-drift.mjs`，示意）。现在三处各存一份事实：6 个 HTML 里 831 处 hex、DESIGN.md §3 的表格、`design-tokens.ts` 的令牌表。脚本做三向比对：原型出现的 hex 集合必须 ⊆ DESIGN.md §3 声明的集合；DESIGN.md §3 声明的每个角色必须在令牌表里存在；令牌表里每个 `$value` 必须能 grep 到对应 `--color-*`。任一不成立则失败。这比「让 agent 自己比对」可靠得多。
3. **`verify:prebuild` 覆盖 `.css`**。`scripts/verify-prebuild.ts` 的 `listSourceFiles` 只收 `.ts`/`.tsx`，hex 门禁对 `index.css` / `tokens.css` 无效；而单主题改造的主要动作恰好在这两个文件里。补上 `.css`；`.html` 原型应显式排除（原型本来就有硬编码 hex）。
4. **截图基线的目录与 CI 环境策略**。基线放 `e2e/*-snapshots/`（Playwright 默认，无需改配置），但必须在文档里写死「生成环境」（OS 版本 / 缩放 / Electron 版本 / headless 与否），并把 `pnpm test:e2e` 纳入 AGENTS.md §5 的门禁矩阵（当前「PR 提交前全量门禁」不含它）。
5. **Agent 任务单模板**（例如 `docs/templates/agent-task.md`，示意）。必备六字段：目标 / 输入物（路径 + 小节号）/ 不做清单（指向 PRD §2.5 与 ADR）/ 完成判据（命令 + 期望）/ 证据要求（贴命令输出或截图）/ 允许触碰的路径范围。依据是 §1.3 三家官方指南的共同点，以及 §2.5「让审查者找问题」的教训。
6. **C-05 拆行**。`docs/progress-checklist.md:176` 现在是一句备注承载 5 项工作，任何人（人或 agent）都无法判断「完成到几成」。拆成 5 行带判据的子项后，`docs/tasks/0009-*.md` 就可以直接由它派生，而不需要重读设计文档。

关于「截图基线放哪」的取舍（供决策，本文不拍板）：入库基线（`e2e/*-snapshots/`）换来可见的视觉变更记录，代价是二进制文件随 PR 增长；不入库则每次 CI 首跑都生成新基线，「比对」形同虚设。Playwright 官方把「saved the last screenshot to file system … ready to be added to the repository」写成默认工作流，倾向入库（[R17]）。

---

## 参考文献

访问日期均为 2026-12-03（`curl` 抓取原文，PDF 经 `pdftotext` 提取；URL 均当次返回 200）。

| 编号 | 标题                                                                                       | URL                                                                                           | 支撑的结论                                                                                                       |
| ---- | ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| R1   | Figma MCP Server — Introduction（Developer Docs）                                          | https://developers.figma.com/docs/figma-mcp-server/                                           | MCP 给 agent「structured design information」而非成品代码；官方定位与能力边界                                    |
| R2   | Figma — What does the MCP server do, and what does my agent do?                            | https://developers.figma.com/docs/figma-mcp-server/mcp-vs-agent/                              | 「isn't a one-click way to turn designs into finished code」；责任划分与结果归因                                 |
| R3   | Figma — Structure your Figma file for better code                                          | https://developers.figma.com/docs/figma-mcp-server/structure-figma-file/                      | 组件 / variables / 语义命名 / auto layout 四条可消费性要求（token 优于硬编码值）                                 |
| R4   | Figma — I asked for variables, but got code instead. What happened?                        | https://developers.figma.com/docs/figma-mcp-server/variables-vs-code/                         | 模糊请求会被 agent 用最省事路径满足；提示需指明要变量                                                            |
| R5   | Figma — Add custom rules and instructions                                                  | https://developers.figma.com/docs/figma-mcp-server/add-custom-rules/                          | 项目级规则文件承载「不可硬编码」等潜规则；`create_design_system_rules` 提示词                                    |
| R6   | Figma — Avoid selecting large, heavy frames                                                | https://developers.figma.com/docs/figma-mcp-server/avoid-large-frames/                        | 大选区导致错/慢/不完整；应逐组件小步生成（反模式 2.1、2.2）                                                      |
| R7   | W3C DTCG — Design Tokens Format Module 2025.10（Final Community Group Report, 2025-10-28） | https://www.designtokens.org/TR/2025.10/format/                                               | 令牌「single source of truth」与跨工具交换格式；`$value`/`$type`/`$description`；规范状态自限定                  |
| R8   | Style Dictionary — Design Tokens                                                           | https://styledictionary.com/info/tokens/                                                      | 令牌是工具输入、平台无关；与 DTCG 前向兼容且两种格式不可混用                                                     |
| R9   | Tailwind CSS v4 — Theme variables                                                          | https://tailwindcss.com/docs/theme                                                            | 「utility classes as an API for your design tokens」；`@theme` 必须顶层、且会生成工具类                          |
| R10  | Anthropic — Building effective agents                                                      | https://www.anthropic.com/engineering/building-effective-agents                               | 最简方案优先、按需增复杂度；框架抽象会掩盖 prompt 与响应（反模式 2.2）                                           |
| R11  | Anthropic — Best practices for Claude Code                                                 | https://code.claude.com/docs/en/best-practices/                                               | 「给 agent 一个能跑出 pass/fail 的检查」；截图作为 check 的一种；按 SPEC 评审并 skip style；证据要求             |
| R12  | OpenAI — A practical guide to building agents（PDF）                                       | https://cdn.openai.com/business-guides-and-resources/a-practical-guide-to-building-agents.pdf | incremental approach；拆小步骤降低歧义；evals 建立基线（反模式 2.2、§1.3）                                       |
| R13  | Google — Agent Development Kit（ADK）docs 入口                                             | https://google.github.io/adk-docs/                                                            | Google 官方 agent 工程文档体系，指向评估/轨迹评估章节                                                            |
| R14  | Google — Why evaluate agents（ADK）                                                        | https://google.github.io/adk-docs/evaluate/                                                   | 自动化评估前先定义成功标准；轨迹与终稿双维度评估                                                                 |
| R15  | GitHub Spec Kit                                                                            | https://github.github.io/spec-kit/                                                            | constitution→specify→plan→tasks→implement→converge；「一次一个、逐个复核」纪律                                   |
| R16  | Kiro — Specs                                                                               | https://kiro.dev/docs/specs/                                                                  | `requirements.md` / `design.md` / `tasks.md` 三件套；discrete、trackable、可单跑的任务粒度                       |
| R17  | Microsoft Playwright — Visual comparisons                                                  | https://playwright.dev/docs/test-snapshots                                                    | `toHaveScreenshot` 基线机制、`--update-snapshots`、`maxDiffPixels`/`threshold`、`screenshot.css`、同环境生成基线 |
| R18  | Google Jules — Reviewing plans & giving feedback                                           | https://jules.google/docs/review-plan/                                                        | 先出 plan 再写码、可在写码前迭代 plan（另见同站 Getting Started 页对 `AGENTS.md` 的自动读取）                    |
| R19  | Storybook — Visual testing                                                                 | https://storybook.js.org/docs/writing-tests/visual-testing                                    | 与「last known good」基线比对；每个 story 自动成测；PR 上 UI Tests 检查应设为必需                                |
| R20  | Chromatic — Frontend workflow for AI                                                       | https://www.chromatic.com/frontend-workflow-for-ai                                            | 测试作为 agent 的护栏与内部反馈；agent 自愈确定性问题；同提示词多次生成结果不稳定                                |
| R21  | Microsoft Playwright — Test Agents                                                         | https://playwright.dev/docs/test-agents                                                       | planner / generator / healer 三段循环：先计划、再生成、失败自愈                                                  |

**未取到 / 未采信**：

- Figma Dev Mode 独立页面未逐页抓取；Dev Mode 的定位以 R1/R2 中 MCP 文档的表述为准（同一站点、同一能力域），不另引二手描述。
- Chromatic「UI Review」「a11y budget」等子文档未逐篇核对，本文只引用 R20 中与 agent 工作流直接相关的段落。
- 各类二手博客、聚合站、模型厂商营销页一律未采信；本文所有外部主张均可在上表 URL 原文中逐字核对。
