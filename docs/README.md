# Snapword 文档体系与工程方法论指南

> 本文档是 `docs/` 目录的总索引，系统阐明 Snapword 项目的**软件开发玩法（工程方法论）**、**文档分层与代号分类依据**以及**研发阅读导航**。

---

## 一、软件工程玩法：契约先行与分层演进

Snapword 是一个高频交互、高可靠性要求的 Windows 桌面工具（纯 Windows UI Automation 取词，不写剪贴板、零服务端）。在研发实践中，本项目彻底摒弃「边写边想、文档滞后于代码」的散装模式，严格遵照**契约驱动（Contract-First）**与**分层推进**的软件工程方法：

```mermaid
flowchart TD
    subgraph S1 ["阶段一: 需求与交互收敛"]
        PRD["需求基线 (docs/specs/PRD.md)<br/>44条现行FR / 明确不支持边界"] --> Spec["交互细则 (docs/specs/interaction-spec-v2.md)<br/>三窗口状态机 / 逐帧时序 / 像素级坐标"]
    end

    subgraph S2 ["阶段二: 阻塞契约锁定 - B01~B04"]
        Spec --> B01["B-01 架构契约 (docs/contracts/architecture.md)<br/>进程拓扑 / utilityProcess 隔离"]
        B01 --> B02["B-02 取词服务协议 (docs/contracts/ipc-contract.md)<br/>utilityProcess 消息 / DIP 坐标 / 错误码"]
        B01 --> B03["B-03 数据契约 (docs/contracts/data-model.md)<br/>Drizzle Schema / 软删除与撤销"]
        B01 --> B04["B-04 提示词契约 (docs/contracts/prompt-contract.md)<br/>词句双Prompt / JSON Schema 约束"]
    end

    subgraph S3 ["阶段三: 原型验证与工程底座"]
        D1["D-1/Q-6 UIA 技术验证<br/>30/30 通过 / P95 16.2ms"] --> Base["工程底座与纸感外壳就绪<br/>Clean Monorepo / 纸感版 v3 单主题 / 安全Fuses"]
    end

    subgraph S4 ["阶段四: 业务主链路落地"]
        B02 & B03 & B04 & Base ==> Code["主链路编码与装配<br/>取词 Addon → Capture 服务 → DB 接线 → 翻译管线 → 三窗口交互"]
    end

    subgraph S5 ["阶段五: 验收与发版闭环"]
        Code --> IA["IA-01 ~ IA-44 连续唯一验收矩阵<br/>Given-When-Then 全量跑通"]
    end

    style B01 fill:#fce8e6,stroke:#c5221f
    style B02 fill:#fce8e6,stroke:#c5221f
    style B03 fill:#fce8e6,stroke:#c5221f
    style B04 fill:#fce8e6,stroke:#c5221f
    style Code fill:#fef7e0,stroke:#b06000,stroke-width:2px
```

### 核心研发守则

1. **门槛纪律：契约没完成，不写业务代码**：
   - 契约文档（B-01～B-04，以及网页翻译的 B-13）直接决定了界面的数据结构（例如 `context_snippet` 字段的有无，直接反向决定前端卡片语境块的设计）。没有确定契约前编写业务代码属于无效返工。
2. **单一事实源（Single Source of Truth）**，四层单向链（详见 [ADR-0008](adr/0008-doc-authority-chain.md)）：
   - **ADR** 记「为什么」；**contracts**（B-01～B-04、B-13）是代码的硬约束与事实真源；**specs** 消费 contracts，只描述行为与验收；**本索引**不写任何事实。
   - 几何常量、通道目录、表结构以代码为真源（`window-geometry.ts`、`ipc-channels.ts`、`db/schema.ts`），契约只写不变量与指针。
   - **回写规则**：规格若改变契约已冻结的事实（字段、表结构、通道、尺寸/数值、提示词文本），必须同 PR 回写对应 contract；只在规格里改视为未完成。
3. **文档与代码同 PR 同步**：
   - 严禁「代码已变、文档依然写着旧方案」。修改模块、契约或路由时，同一 PR 内必须同步更新对应的规格与包级 `AGENTS.md`。

---

## 二、文档分类依据与代号速查体系

在项目追踪看板（[progress-checklist.md](progress-checklist.md)）与日常开发中，高频使用了一套严格的字母前缀体系。其分类依据如下：

### 1. P 类：Phase（研发推进阶段）

项目从 0 到 1 的线性生命周期里程碑（Phase 0 ~ Phase 6）：

> **单一事实源原则**：各阶段的实时完成度百分比与当前开工状态统一以 [progress-checklist.md](progress-checklist.md) §1 为唯一真源维护，避免事实多处同步漂移。

| 阶段         | 全称           | 核心目标与交付物                                                               | 进入下一阶段的判据                             |
| :----------- | :------------- | :----------------------------------------------------------------------------- | :--------------------------------------------- |
| **P0**       | **需求定义**   | 确定产品定位、44 条现行 FR 功能需求、明确 17.2 节不支持项                      | PRD 现行需求通过 Given-When-Then 验收审查      |
| **P1 / P1b** | **交互规格**   | 确定三窗口逐帧交互时序、生词本/历史/设置次级页面（IA-01~44）                   | 三窗口状态机与像素级坐标算法定稿               |
| **P2**       | **契约锁定**   | 编写并冻结架构、IPC、数据库 Schema、提示词 4 份核心硬契约（网页翻译另增 B-13） | B-01～B-04、B-13 阻塞契约完备且通过技术审查    |
| **P3**       | **技术验证**   | 自动化验证 UIA 选区取词可行性（D-1 30/30、Q-6 93.3%）                          | 核心取词路径成功率 ≥ 90% 且单次 ≤ 50ms         |
| **P4**       | **工程底座**   | 干净 temp5 基座、纸感版 v3 单浅色令牌链、Electron Fuses、E2E/CI 门禁           | 工程骨架与门禁全绿，窗口底色与视觉回归基线通过 |
| **P5**       | **主链路开发** | 取词 Addon → Capture 守护 → DB 接线 → 翻译 → 三窗口 → 收藏                     | 主链路全通（选中 → 圆点 → 卡片 → 收藏）        |
| **P6**       | **打包发布**   | 生成 Windows NSIS 安装包、Portable 便携版与发版 Checklist                      | CI 构建成功并产出带校验码的分发包              |

---

### 2. B 类：Baseline & Blocker（契约与质量基线文档）

B 类文档代表研发团队的**交付基线与质量屏障**：

- **B-01 ~ B-04（核心阻塞契约 Blocking Contracts）**：代码实现的硬约束，直接物理收敛在 `docs/contracts/` 目录下。
- **B-13 浏览器扩展桥接契约**：网页翻译立项（ADR-0014）后新增的第二条跨进程契约；编号跳过 `B-05~B-12`，因为那一段已预留给质量与发布物料。
- **B-05 ~ B-12（质量与发布配套物料）**：测试用例集、错误码表、评测集、隐私与发布说明。

```text
B-01 技术架构契约  ──> docs/contracts/architecture.md    (进程拓扑 / 崩溃恢复)
B-02 取词服务协议    ──> docs/contracts/ipc-contract.md    (utilityProcess 消息 / DIP 坐标)
B-03 数据库 Schema   ──> docs/contracts/data-model.md     (Drizzle ORM / 软删除撤销)
B-04 提示词契约      ──> docs/contracts/prompt-contract.md (词句双 Prompt / 占位符保护)
B-13 扩展桥接契约    ──> docs/contracts/extension-bridge.md (NM 消息 / 流式分帧 / 取消语义)
B-14 PR 工作流契约   ──> docs/contracts/pr-workflow.md    (分支命名 / 评审归属 / CI 分层 / 门禁)
B-05~B-08 质量规格  ──> 测试用例集 / 错误码表 / 50条评测集 / 构建说明
B-09~B-12 发布合规  ──> PRIVACY.md / FAQ / CHANGELOG.md / Issue 模板
```

---

### 3. C 类：Cavity & Gap（规格空洞与细节填补）

在需求到契约落地期间，专门针对模糊地带识别出的 8 项**规格真空（Cavity）**。全部已完成推导并合流关闭：

- `C-01`：生词本页面交互（列表、空态、批量、导出二次确认）➔ _已合入 `interaction-spec-v2.md`_
- `C-02`：「最近」历史入口形式（翻译页前 5 条历史）➔ _已合入 `interaction-spec-v2.md`_
- `C-03`：诊断页规范（8 项系统检查与操作）➔ _已合入 `interaction-spec-v2.md`_
- `C-04`：术语表管理规则（表格导入导出与校验）➔ _已合入 `interaction-spec-v2.md`_
- `C-05`：视觉设计规范（燕子编辑部 · 纸感版 v3 浅色单主题令牌表 + 定版可交互原型 `Snapword-Prototype.html`）➔ _已落地 `packages/renderer/docs/DESIGN.md` 与 `packages/renderer/docs/prototypes/`，方向与 IA 决策见 `docs/adr/0010-editorial-paper-shell-and-command-palette-ia.md`（取代 `ADR-0009`）_
- `C-06`：i18n 国际化布局规则（40 字符超宽门禁）➔ _已合入 `interaction-spec-v2.md`_
- `C-07`：代理与网络链路（跟随系统网络栈，统一 net.fetch）➔ _已落地 `architecture.md`_
- `C-08`：深色主题策略（浅/深/跟随系统）➔ _已合入 `interaction-spec-v2.md`；2026-12-02 起暗色模式转入 `PRD.md` §2.5 Backlog（ADR-0009 / ADR-0010），本期仅浅色单主题、无主题切换入口_

---

### 4. 其他核心代号速查

| 代号                  | 全称                             | 作用与示例                                                                                                 |
| :-------------------- | :------------------------------- | :--------------------------------------------------------------------------------------------------------- |
| **A-**                | **Agreements / Action items**    | 顶层架构与业务决策项（如 `A-01` 补齐 `context_snippet` 字段、`A-03` 生词本唯一键）                         |
| **D-**                | **Deliverables / Discovery**     | 前期阶段性交付物（`D-01`～`D-16`）与自动化探针 Demo（`D-1` UIA 可行性实测）                                |
| **FR-**               | **Functional Requirement**       | [docs/specs/PRD.md](specs/PRD.md) 中的功能需求清单（`FR-01` ~ `FR-53`）                                    |
| **IA-**               | **Interaction Acceptance**       | MVP 阶段连续唯一的 44 条交互验收准则（`IA-01` ~ `IA-44`，Given-When-Then）                                 |
| **RD / RC / RM / RX** | **Requirement Window-Specific**  | 按三窗口划分的界面交互细则：`RD-` (Dot 圆点)、`RC-` (Card 卡片)、`RM-` (Main 主窗口)、`RX-` (Cross 跨窗口) |
| **ADR**               | **Architecture Decision Record** | 固化且不可逆的技术架构决策存档（见 `docs/adr/`）                                                           |

---

## 三、`docs/` 目录物理结构与文件索引

当前 `docs/` 目录已全面完成物理子目录结构重构，形成**规格（specs）、契约（contracts）、决策（adr）、预研（research）**四维一体的文件拓扑：

```text
docs/
├── README.md                          # [本文件] 文档体系、工程玩法与分类总索引
├── progress-checklist.md              # [开发看板] P0~P6 进度度量、技术欠账与待办总表
│
├── specs/                             # 需求、交互与功能规格 (What & How it behaves)
│   ├── PRD.md                         # 产品需求文档 v3.2 (功能需求、边界、验收大纲)
│   ├── interaction-spec-v2.md         # 交互规格细则 v2.3 (三窗口状态机、逐帧时序、坐标算法)
│   ├── personas-spec.md               # 自定义翻译角色的配置与卡片重译展示
│   ├── two-phase-word-lookup-spec.md  # 两阶段单词查词 (本地词典召回 + 大模型语境决策)
│   ├── settings-models-backup-spec.md # 设置页模型服务商池（含内置端侧引擎）与场景指派、翻译角色与纯业务备份
│   └── card-fixed-viewport-spec.md    # 翻译卡片 440×320 固定视口与原生无边框
│
├── contracts/                         # 核心技术契约 (Single Source of Truth for Code)
│   ├── architecture.md                # B-01 技术架构契约 (进程拓扑、双 utilityProcess、崩溃恢复与目录布局)
│   ├── ipc-contract.md                # B-02 取词服务协议 (主进程 ↔ 取词 utilityProcess 的消息与坐标系)
│   ├── data-model.md                  # B-03 数据库契约 (Drizzle ORM、软删除/撤销、迁移约定)
│   ├── prompt-contract.md             # B-04 提示词契约 (词/句双 Prompt 模板、JSON Schema 约束)
│   └── extension-bridge.md            # B-13 浏览器扩展桥接契约 (NM 封帧、流式分帧、取消语义、版本协商)
│
├── adr/                               # 架构决策记录 (Architecture Decision Records)
│   ├── 0001-placeholder-token-format.md            # 占位符 Token 采用 Unicode 私有区 (PUA)
│   ├── 0002-temperature-default-zero.md            # 翻译请求默认锁定 temperature=0
│   ├── 0003-use-drizzle-orm.md                     # 数据库访问改用 Drizzle ORM + node:sqlite
│   ├── 0004-sentry-production-optin.md             # Sentry 仅在生产构建中按 DSN 显式启用
│   ├── 0005-preload-sticky-action-replay.md        # 卡片启动动作采用 Preload 粘性事件重放
│   ├── 0006-card-fixed-viewport-native-frameless.md # 卡片改为固定视口 + 原生无边框
│   ├── 0007-translation-credentials-storage.md     # 凭据存 secrets.json (safeStorage)
│   ├── 0008-doc-authority-chain.md                 # 文档权威链：规格改契约必须回写
│   ├── 0009-monochrome-editorial-and-three-tab-ia.md # [已取代] 旧版浅色单主题与 3 Tab / 420px 抽屉 IA
│   ├── 0010-editorial-paper-shell-and-command-palette-ia.md # 燕子编辑部纸感视觉、统一外壳侧栏与 Ctrl+P 命令面板 IA
│   ├── 0011-native-addon-workspace-package.md # [部分取代] 原生取词插件升级为独立 workspace 包（包边界见 0012）
│   ├── 0012-capture-service-package.md # 取词守护进程下沉，收敛为 @app/capture-service 一包一产物
│   ├── 0013-provider-pool-and-zero-tuning-model-config.md # 服务商池 + 场景指派模型配置、内置协议适配器与零高级调参
│   ├── 0014-extension-and-page-translation.md # 网页翻译由独立浏览器扩展交付，主进程保留唯一模型请求层
│   ├── 0015-pr-review-attribution-and-closeout.md # 按规格分支命名决定评审归属，收口只走 Closing PR
│   ├── 0016-async-review-followup-issue.md # [已取代] 异步评审未完与合入后发现落入耐久 GitHub Issue（见 0017）
│   ├── 0017-drop-async-review-followup-issue.md # 废除异步评审遗留 Issue，改为合并前一次性核实（未完或失败即抛弃）
│   ├── 0018-custom-protocol-and-deep-link-security.md # snapword:// 自定义协议注册、路由与深链安全边界
│   ├── 0019-local-llm-utility-process-runtime.md # 端侧推理独立包 @app/local-llm-service、node-llama-cpp 裁剪与 runAsNode 取舍
│   └── 0020-channel-keyed-electron-api.md # ElectronApi 采用通道即键扁平契约与 defineIpcBridge 桥接工厂
│
├── tasks/                             # [交接任务卡] 原型 → 代码的六道门与完成判据
│   └── 0010-visual-ia-handoff.md # 视觉与 IA 交接任务卡（门 0–5）
│
├── research/                          # 技术探针与预研数据 (Spikes & Feasibility Reports)
│   ├── uia-validation-2026-11.md          # Windows UIA 自动化选区取词验证报告 (30/30)
│   ├── immersive-translate-interaction-2026-11.md # 本机沉浸式翻译 1.34.4 交互实测剖析
│   ├── youdao-lingdong-translation-2026-12.md # 本机有道灵动翻译 1.1.20 划词圆点与整页翻译剖析
│   └── local-llm-runtime-isolation-2026-12.md # Electron 端侧大模型运行时与进程隔离一手调研快照
│
└── agents/                            # 代理协作规则 (Issue 映射与标签体系)
    ├── domain.md                      # 领域文档导读指引
    ├── issue-tracker.md               # GitHub Issue 跟踪与协作规范
    └── triage-labels.md               # 任务分类与分流标签映射表
```

> **Electron IPC 通道**（渲染进程 ↔ 主进程）不在 `contracts/` 内：B-02 只覆盖主进程 ↔ 取词 utilityProcess。通道目录与入参类型的唯一真源是 `packages/shared/src/constants/ipc-channels.ts` 与 `packages/shared/src/types/api.ts`。

---

## 四、新人与协作者最佳阅读路线

进入仓库工作或接手模块时，推荐遵循以下顺序阅读：

```mermaid
flowchart LR
    Step1["1. 根 AGENTS.md<br/>全局红线与任务路由"] --> Step2["2. GLOSSARY.md<br/>统一领域术语"]
    Step2 --> Step3["3. 本 README.md<br/>理解工程玩法"]
    Step3 --> Step4["4. docs/specs/PRD.md<br/>理清功能边界"]
    Step4 --> Step5["5. 5 份核心契约<br/>docs/contracts/*.md"]
    Step5 --> Step6["6. 包级 AGENTS.md<br/>进入对应包开工"]
```

1. **第 1 步**：通读根目录 [AGENTS.md](../AGENTS.md)，建立工程全局红线（零桶文件、依赖所有权原则、代码与文档同步纪律）。
2. **第 2 步**：查阅根目录 [GLOSSARY.md](../GLOSSARY.md)，校准项目专有词汇（划词/取词、三窗口模型、语境义等），杜绝术语漂移。
3. **第 3 步**：查阅 [docs/specs/PRD.md](specs/PRD.md) 第 17.2 节，牢记产品**明确不支持**的边界（暂不做跨域 iframe / 全屏应用 / canvas / 管理员权限窗口）。
4. **第 4 步**：根据所要实现的任务，精读 `docs/contracts/` 下对应的契约文件（编写 IPC 读 `ipc-contract.md`，编写 DB 读 `data-model.md`）。
5. **第 5 步**：进入 `packages/<target>/AGENTS.md` 开展对应包的开发与测试。
