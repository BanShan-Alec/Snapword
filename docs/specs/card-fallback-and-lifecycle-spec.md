# Snapword 规格说明书：划词失效兜底引导、卡片驻留生命周期与翻译请求去重合并

> **文档状态**：已定稿（先后经 `$brainstorming` 与 `$grill-with-docs` 三轮设计树压测，全部分支闭合确认）  
> **状态**：现行（已实施，2026-12-20 收口；规格 #93 的 #94～#100 七个工单已全部落地，上游回写已完成：`docs/contracts/data-model.md`、`docs/contracts/ipc-contract.md`、`docs/specs/interaction-spec-v2.md`、`docs/specs/PRD.md`、`docs/specs/card-fixed-viewport-spec.md` 与 `GLOSSARY.md`）  
> **适用范围**：`Alt+W` 全局热键取词失败链路、翻译卡片兜底引导态、剪贴板兜底模式配置、翻译卡片窗口驻留/置顶生命周期、跨窗口翻译请求生命周期、三层请求去重/合并/本次运行缓存，以及终止请求的历史追溯  
> **上游依据**：`docs/specs/PRD.md`（§4.2、§5.1.2、IA-07～IA-11、IA-23～IA-25）、`docs/specs/interaction-spec-v2.md`（§3.1～§3.5、§5.5～§5.16）、`docs/specs/card-fixed-viewport-spec.md`、`docs/contracts/ipc-contract.md`、`docs/contracts/data-model.md`、`docs/adr/0008-doc-authority-chain.md`、`docs/adr/0010-editorial-paper-shell-and-command-palette-ia.md`  
> **领域词汇**：遵循 [GLOSSARY.md](../../GLOSSARY.md)（划词、取词、圆点、翻译卡片、固定视口、主窗口、单词模式、句子模式、翻译结果、翻译历史、重译、流式、术语表）

---

## Problem Statement / 问题陈述

当前 `Alt+W` 全局热键取词失败、翻译卡片生命周期与请求调度中，存在五项相互叠加的体验与成本问题：

1. **划词失效后卡片变成死胡同**：当用户在图片、画布、扫描版 PDF 或未暴露 UIA `TextPattern` 的控件中按下 `Alt+W` 时，底层取词服务已区分出 `TextPatternNotSupported`、`EmptySelection`、`PasswordField`、`Timeout` 等具体错误码，但主进程在 `catch` 中将其吞掉并统一收敛为笼统的「未获取到选中文本」，卡片内只剩一句话和一个「关闭」按钮，既未说明原因，也未提供任何可继续完成翻译的出口。
2. **剪贴板与 OCR 缺少合规、低摩擦的兜底工作流**：Snapword 坚持「绝不模拟 `Ctrl+C`、绝不后台常驻监听剪贴板」的隐私红线，但当用户确实遭遇划词失效时，缺乏一条**由用户显式触发**的「剪贴板预览确认 / 自动开译」与未来 OCR 取词承接路径，只能手动切到主窗口粘贴。
3. **失焦 / 点击外部 / 切换应用自动关窗反直觉且打断兜底闭环**：现有 `CardAntiCloseStateMachine` 在普通状态下点击外部空白、点击主窗口、切换应用都会关闭卡片；即便开启旧版「防误关」图钉，切换应用（`Alt+Tab`）依然会强制关窗。用户既无法跨窗口对照阅读，更无法在看到兜底提示后回到原窗口执行 `Ctrl+C`——刚点回原窗口，卡片就被自动杀掉了。
4. **关窗或切换主窗口强行中止进行中的翻译请求**：当前隐藏卡片（`hideCard`）或点击「在主窗口打开（`openInHome`）」会主动中止 `source='card'` 的在途翻译请求，导致主窗口弹出「划词卡片中的翻译请求已中止」的伪错误、白白浪费已经消耗的 Token，且用户在隐藏卡片后无法在翻译历史中静候该条请求自动完成。
5. **重复触发缺乏去重合并与会话复用，终止记录无迹可寻**：虽然旧交互规格写过 300ms 热键去重与 5s 复用，但代码层完全未实现；且 5s 窗口无法覆盖阅读过程中隔几分钟反复回头查同一词/句的常见场景。叠加「关窗不中止」后，在途重复触发甚至会并发跑出多条完全相同的上游 LLM 请求、浪费双倍额度并刷屏历史；而被新翻译取代或手动停止的请求目前也不留痕，导致用户无法在历史里找回半途原文或确认终止原因。

---

## Solution / 解决方案

将「划词失效兜底引导」、「卡片窗口驻留与置顶模型」、「翻译请求生命周期」与「三层去重合并 / 本次运行缓存 / 终止历史追溯」作为一个连贯闭环整体重构：

### 1. Alt+W 取词失败精准诊断与剪贴板 / OCR 兜底引导态

- **明确白名单边界**：应用白名单仅控制划词后是否自动浮现「圆点」；`Alt+W` 全局热键始终尝试在任意前台应用读取 UIA 选区，不受白名单拦截。
- **透传结构化失败原因**：主进程完整保留取词服务返回的 `CaptureErrorCode` 与 `processName`，按四类原因渲染差异化提示：
  - `PasswordField`：**安全硬拦截**——明确提示「密码输入框已跳过，保护隐私」，**严禁读取剪贴板**，不展示剪贴板或 OCR 兜底入口。
  - `TextPatternNotSupported`：提示「当前区域不支持直接取词（常见于图片、画布或特殊控件）」，进入兜底引导态。
  - `EmptySelection`：提示「未检测到选中文字，或目标内容不可选中」，进入兜底引导态。
  - `Timeout` / `ComError` / `NoForegroundWindow` / `ServiceNotReady` 等：提示「取词超时或取词服务暂不可用（可切回原窗口再按热键，或改用下方方案）」，进入兜底引导态。
- **单次按需读取剪贴板 + 双模式配置（不模拟按键、不后台监听）**：
  - 在设置页「取词与圆点」卡片新增「划词失效时剪贴板策略」选项：
    - **预览确认（默认）**：`Alt+W` 失败且非密码框时单次读取剪贴板文本；若包含可用英文文本，在 `440×320` 卡片内展示 1–2 行摘要预览、总字数及唯一栗棕主按钮「翻译剪贴板内容」；若剪贴板为空或非英文，引导用户复制原文后点击「读取剪贴板」或再按一次热键。
    - **自动开译**：`Alt+W` 失败且非密码框，且剪贴板文本满足「非空 + 通过英文占比校验 + 长度 ≤ 2,000 字符（防呆阈值）」时，直接开译并在卡片中展示轻量「剪贴板」来源徽标；若为空、非英文或超过 2,000 字防呆阈值，自动回落到引导态 / 预览确认（避免误把整篇日志或代码盲发消耗 Token）。
- **OCR 入口占位**：在兜底引导态与剪贴板入口并列提供置灰禁用态「截图 OCR 取词」按钮，hover 显示 Tooltip「规划中」，为后续原生截图 OCR 预留稳定心智与布局位。

#### 卡片兜底引导态线框（`440×320` 固定视口 · 纸感版 v3）

```text
┌──────────────────────────────────────────────┐
│ ⠿  翻译                       📌  ⤢   ✕     │  ← 顶栏 38px（📌 = 窗口置顶）
├──────────────────────────────────────────────┤
│                                              │
│  当前区域不支持直接取词                       │  ← 差异化原因主文案
│  图片、画布或特殊控件无法直接读取选区，       │  ← 简明说明（二级墨色）
│  可改用剪贴板或等待 OCR 能力上线。            │
│                                              │
│  ┌────────────────────────────────────────┐  │  ← 剪贴板有可用英文时展示预览盒
│  │ 剪贴板预览 · 48 字                      │  │
│  │ "The quick brown fox jumps over the..."│  │
│  │                      [翻译剪贴板内容]  │  │  ← 唯一栗棕主按钮（#7D553B）
│  └────────────────────────────────────────┘  │
│                                              │
│  [ ⧉ 重新读取剪贴板 ]   [ ⎚ 截图 OCR（置灰）] │  ← 次级按钮；OCR hover 提示「规划中」
│                                              │
└──────────────────────────────────────────────┘
```

> 注：当剪贴板为空或非英文时，预览盒替换为单行引导提示「复制英文原文后，点击「读取剪贴板」或再按一次热键」，主按钮变为「读取剪贴板」。

### 2. 翻译卡片窗口驻留与置顶重构（桌面小窗 + 图钉控置顶）

- **彻底取消自动关闭**：移除点击外部（`outside_click`）、前台应用切换（`foreground_changed`）、主窗口获焦（`home_window_focused`）及窗口失焦（`blur`）触发的自动隐藏逻辑；废除旧版「拖离原位 6 DIP 自动开启防误关（`auto_pin`）」副作用。
- **默认不置顶，唤起时置前一次**：
  - 卡片窗口默认 `alwaysOnTop: false`；每次由圆点或热键打开时以不夺焦方式浮现于当前阅读窗口之上。
  - 用户切去其他应用（或点回原窗口复制）时，卡片自然退居目标窗口之后，**不关闭、不丢内容、不中断请求**。
- **图钉重构为「窗口置顶」开关**：
  - 顶栏图钉按钮语义统一改为「置顶卡片 / 取消置顶」，直接控制 `win.setAlwaysOnTop(pinned)`；开启后卡片跨应用始终保持置顶悬浮，便于多窗口对照阅读。
- **显式关闭路径**：
  - 点击顶栏 `✕` 按钮；
  - 点击顶栏「在主窗口打开」按钮（或双击顶栏非控件区域）；
  - **卡片获得焦点时按下 `Esc`**（若底栏「重译气泡」已展开，`Esc` 优先收起气泡，再次按 `Esc` 才隐藏卡片）。

### 3. 翻译请求生命周期与终止历史追溯

```mermaid
flowchart LR
    Req["发起翻译请求<br/>(主进程请求协调器)"] --> CardHide["关闭 / 隐藏翻译卡片"]
    Req --> OpenHome["点击「在主窗口打开」"]
    Req --> StopBtn["任意窗口点击「停止」"]
    Req --> NewReq["同窗口发起不同内容新翻译"]

    CardHide -->|不中止请求| BgFinish["后台继续完成<br/>落库 completed 历史 + 进本次运行缓存"]
    OpenHome -->|不中止请求| Handoff["携带 requestId + 已输出快照<br/>主窗口无缝续接流式事件"]
    StopBtn -->|一停全停 abort| HistStop["立即中止上游 HTTP 流<br/>落库 aborted 历史（原因：用户手动停止）"]
    NewReq -->|取代旧任务 abort| HistSuper["立即中止旧任务节省额度<br/>落库 aborted 历史（原因：因发起新翻译已终止）"]
```

- **关闭 / 隐藏窗口不中止请求**：无论是关闭（隐藏）翻译卡片还是将主窗口最小化/隐藏至托盘，主进程中的在途翻译请求均继续执行完毕，自动落入 SQLite `translation_history` 并写入本次运行缓存。
- **「在主窗口打开」无缝接管在途请求**：卡片翻译尚未结束时点击「在主窗口打开」，卡片隐藏但不中止请求，而是将当前 `requestId`、已接收的 `streamingText` / `wordResult` / `lookupPhase` 移交主窗口；主进程流式事件同步派发至存活展示窗口（两端按 `requestId` 精准匹配），主窗口无缝续接流式输出，彻底消除「划词卡片中的翻译请求已中止」的伪错误。
- **终止边界与「一停全停」**：
  - **点击「停止」按钮（`user_stopped`）**：采用「一停全停」语义——任意窗口点击「停止」，主进程立即中止该 `requestId` 的上游 HTTP 请求并通知所有附着该请求的窗口同步进入「已停止」态；保留已输出片段。
  - **同窗口发起不同内容新翻译（`superseded`）**：立即中止该窗口上一条未完成请求以节省 Token，再启动新请求（若新触发与上一条命中同一语义指纹，走下文 Single-Flight 合并，不中止）。
  - **应用彻底退出（`app_quit`）**：全量中止在途请求，不强行落库。
- **被终止请求写入翻译历史与回看体验**：
  - `user_stopped` 与 `superseded` 两类终止无论是否已吐出部分内容，均向 SQLite `translation_history` 写入一条 `status = 'aborted'` 的记录，保存原文、语境、已收到的部分译文或本地词典快照，以及明确终止原因（`abort_reason`）。
  - 在侧栏「最近翻译」与 `Ctrl+P` 面板中，已终止条目展示轻量状态标识；点开后在主窗口回填原文、语境、部分内容与终止原因提示条（「因发起新翻译已终止」/「用户手动停止」），并提供「重新翻译」按钮，**不自动发请求**。

### 4. 三层去重合并与本次运行 LRU 缓存

1. **入口层（300ms 热键节流）**：`CardWindowModule.handleHotkey()` 对 300ms 内的连按/长按做节流去重，防止短时间连续触发重复 UIA 探针与窗口刷新。
2. **在途层（主进程跨入口 Single-Flight 合并）**：
   - 主进程以完整语义指纹（`归一化文本 + mode + 语境(单词模式) + 解析后翻译角色 + 实际解析模型(providerId/modelId) + lookupMode + 术语表版本号(句子模式)`）索引全部在途请求，**跨圆点 / `Alt+W` / 剪贴板 / 主窗口翻译页统一共享**。
   - 若新触发命中某条在途请求：不发新 HTTP 请求，直接返回既有 `requestId` 附着；主进程立即向触发窗口回放该请求截至当前已累积的进度快照（已收到的 `localReady` / `decided` / `accumulatedChunks`），再无缝续接后续实时流式事件。
   - 合并命中**不写入重复历史记录**。
3. **完成层（本次运行内存 LRU 缓存）**：
   - 完整成功的翻译结果存入主进程纯内存 LRU 缓存（上限 **200 条**，**整个本次运行期内有效**，应用退出自动清空；不再受旧版 5 秒硬截断限制，彻底覆盖阅读过程中的反复回查）。
   - 命中缓存时静默无感渲染（0ms 立即返回结果，不弹额外缓存提示），且**不写入重复历史记录**。
   - **失败或被终止（`aborted`）的请求绝不写入缓存**。
4. **显式绕过规则（`bypassCache`）**：
   - 用户主动点击「重译」或「重试」时一律携带 `bypassCache: true`，强制绕过在途合并与 LRU 缓存发起新请求；新请求成功后覆盖刷新该语义指纹对应的缓存条目。

---

## User Stories / 用户故事

1. 作为技术读者，当我在扫描版 PDF、图片或不支持 UIA 的控件中按下 `Alt+W` 时，我希望翻译卡片直接告诉我为什么取词失败，并提供剪贴板翻译入口，而不是只给一句「未获取到选中文本」和一个关闭按钮。
2. 作为技术读者，当我的光标停留在密码输入框内误触 `Alt+W` 时，我希望卡片直接拦截并提示跳过密码框，绝对不读取剪贴板或诱导我复制密码。
3. 作为技术读者，当我刚刚手动 `Ctrl+C` 复制了一段无法划词的英文再按 `Alt+W` 时，我希望在默认「预览确认」模式下，卡片展示剪贴板内容前两行摘要，让我确认无隐私泄露风险后点一下即可翻译。
4. 作为高频使用剪贴板兜底的用户，我希望能在设置页将剪贴板兜底切换为「自动开译」模式，这样划词失效且剪贴板有正常长度的英文时直接开始翻译，并在卡片上标明来源为「剪贴板」。
5. 作为开启了「自动开译」的用户，当剪贴板里恰好残留着之前复制的几千字代码或日志时，我希望系统通过长度防呆自动回落到预览确认态，避免误发巨量文本白烧 API 额度。
6. 作为遇到引导态但尚未复制原文的用户，我希望切回原窗口按 `Ctrl+C` 复制时，翻译卡片不会因为失去焦点而突然消失；复制后我可以点「读取剪贴板」或再按一次 `Alt+W` 直接完成翻译。
7. 作为期望未来支持截图识字的用户，我希望在引导态中看到置灰的「截图 OCR 取词」入口并在悬停时得知其处于「规划中」，明确知道产品路线且不会误点报错。
8. 作为多窗口对照阅读的开发者，我希望翻译卡片打开后不会因为点击页面空白或 `Alt+Tab` 切到 IDE 而突然关闭；不需要置顶时它自然退到窗口后面，需要对照时我点一下图钉就能真正跨应用置顶。
9. 作为键盘重度用户，我希望卡片获焦后按 `Esc` 可以直接隐藏卡片；如果底栏的重译气泡开着，第一次按 `Esc` 只收起气泡，不会误关整张卡片。
10. 作为正在翻译长句的读者，当我把卡片关闭（隐藏）或点击「在主窗口打开」继续阅读时，我希望翻译请求不要被强行掐断，后台完成的结果自动进入历史，切主窗口时还能无缝接着流式显示。
11. 作为长文阅读者，当我在同一场阅读中隔了几分钟再次划到同一个词或同一句话（甚至刚在卡片翻完、切主窗口又贴同一段），我希望系统静默秒出缓存结果或在途合并续接，不浪费 API 额度，也不把翻译历史刷满重复条目。
12. 作为对当前译文不满意的读者，当我主动点击「重译」或「重试」时，我希望系统绕过缓存真正重新请求模型，并在成功后用最新结果覆盖缓存。
13. 作为快节奏阅读者，当我划了段落 A 还没译完就立即转去划另一段 B 时，我希望 A 被及时中止以省下额度，同时能在翻译历史里看到一条标明「因发起新翻译已终止」的记录，随时找回原文一键重新翻译。

---

## Implementation Decisions / 实施决策

遵循「契约先行、单向穿透」流水线（`@app/shared` → `@app/preload` → `@app/main` → `@app/renderer`）与 ADR-0008 文档权威链约束：

### 1. 共享契约与配置模型（`@app/shared`）

- **常量（`packages/shared/src/constants/preferences.ts`）**：
  - `CLIPBOARD_FALLBACK_MODES = ['preview', 'auto'] as const`
  - `DEFAULT_CLIPBOARD_FALLBACK_MODE = 'preview'`
  - `CLIPBOARD_AUTO_TRANSLATE_MAX_CHARS = 2000`（自动开译防呆上限单点真源）
  - `CLIPBOARD_PREVIEW_MAX_CHARS = 160`（卡片摘要截断展示上限）
  - `HOTKEY_DEDUPE_WINDOW_MS = 300`（热键连按节流窗口）
  - `TRANSLATION_CACHE_MAX_ITEMS = 200`（本次运行内存 LRU 缓存容量上限）
- **配置 Schema（`packages/shared/src/schemas/config.ts`）**：
  - `configBaseSchema` 与 `configSchema` 新增 `clipboardFallbackMode: z.enum(CLIPBOARD_FALLBACK_MODES).default(DEFAULT_CLIPBOARD_FALLBACK_MODE)`。
  - 旧配置文件缺失该字段时由 Zod `.default()` 静默回填 `'preview'`，无需写迁移脚本。
- **翻译与终止 Schema（`packages/shared/src/schemas/translate.ts` & `packages/shared/src/types/translate.ts`）**：
  - `translationInputSchema` 新增可选字段 `bypassCache?: boolean`（默认 `false`）。
  - `abortTranslationInputSchema` 新增可选字段 `reason?: 'user_stopped' | 'superseded'`（默认 `'user_stopped'`）。
  - `TranslationAbortedEvent`（或扩展错误/停止事件载荷）携带 `{ requestId, reason }`，支持 Q6「一停全停」时广播给所有附着同一 `requestId` 的窗口。
- **历史记录 Schema（`packages/shared/src/schemas/history.ts`）**：
  - 新增枚举：`historyStatusSchema = z.enum(['completed', 'aborted'])`、`historyAbortReasonSchema = z.enum(['user_stopped', 'superseded'])`。
  - `TranslationHistoryItem` 新增字段：`status?: HistoryStatus`（缺省兼容旧数据视作 `'completed'`）、`abortReason?: HistoryAbortReason | null`。
- **IPC 通道（`packages/shared/src/constants/ipc-channels.ts` & `packages/shared/src/types/api.ts`）**：
  - 新增 `CARD_READ_CLIPBOARD: 'card:read-clipboard'`（单次读取剪贴板并返回结构化评估结果）。
  - 新增 `TRANSLATION_EVENT_ABORTED: 'translation:event:aborted'`（用于「一停全停」通知所有附着同一在途请求的窗口同步进入已停止态）。
  - 既有 `CARD_PIN_TOGGLE` 沿用通道名，语义升级为控制窗口置顶（`alwaysOnTop`）。
- **卡片载荷与交接 Schema（`packages/shared/src/types/card.ts` & `packages/shared/src/schemas/card.ts`）**：
  - `CardActionPayload` 扩展：移除 `'auto_pin'` 动作；新增可选字段 `failureCode?: CaptureErrorCode`、`processName?: string`、`inputSource?: 'selection' | 'clipboard'`、`clipboardFallback?: ClipboardFallbackSnapshot`。
  - `cardOpenInHomeInputSchema` 扩展：新增可选字段 `requestId?: string`、`inFlight?: boolean`、`streamingText?: string`、`lookupPhase?: WordLookupPhase`、`inputSource?: 'selection' | 'clipboard'`；废弃 `aborted` 字段。

### 2. 数据库 Schema 与迁移（`@app/main` DB 层 & B-03 回写）

- **`packages/main/src/db/schema.ts`（`translation_history` 表）**：
  - 新增可空/带默认列：
    - `status: text('status', { enum: ['completed', 'aborted'] }).notNull().default('completed')`
    - `abortReason: text('abort_reason', { enum: ['user_stopped', 'superseded'] })`
  - 保留既有 `ck_translation_history_result_json` 约束（已终止但尚未收到任何首包的记录以合法结构化空结果对象入库，例如句子模式 `{ mode: 'sentence', data: { text: '' } }`，单词模式若已收到本地词典则保存本地词典快照，未收到则保存 `{ mode: 'word', data: { word, phonetic_us: '', phonetic_uk: null, context_sense: null, context_snippet: null, senses: [], matched_index: null } }`）。
  - 提供增量 SQLite 迁移（旧库 `ALTER TABLE translation_history ADD COLUMN status ...` 与 `abort_reason ...`），并同 PR 回写 `docs/contracts/data-model.md`。

### 3. 取词错误透传、300ms 节流与剪贴板兜底判定（`@app/main`）

- **结构化取词错误（`packages/main/src/modules/capture-supervisor.module.ts`）**：
  - 引入具名错误类 `CaptureProbeError`（携带 `code: CaptureErrorCode`、`processName?: string`、`retryable?: boolean`）；在 `capture_error` 分支 reject 该结构化实例。
- **剪贴板纯函数评估器（`packages/main/src/modules/window/card-shortcut.ts`）**：
  - 新增纯函数 `evaluateClipboardFallback(rawText: string, mode: ClipboardFallbackMode, minRatio?: number)`：
    - 空文本 → `{ status: 'empty' }`
    - 非英文 → `{ status: 'non_english', charCount }`
    - 超过硬上限（`> 20,000` 字）→ `{ status: 'too_long', charCount }`
    - `mode === 'auto'` 且 `trimmed.length <= CLIPBOARD_AUTO_TRANSLATE_MAX_CHARS` → `{ status: 'auto_translate', text: trimmed, mode: isWord ? 'word' : 'sentence' }`
    - 其他有效英文（含 `mode === 'auto'` 但 `> 2,000` 字）→ `{ status: 'ready_preview', text: trimmed, preview, charCount, autoDowngradedReason: mode === 'auto' ? 'length_limit' : undefined }`
- **`Alt+W` 调度与 300ms 节流（`packages/main/src/modules/window/card-window.module.ts`）**：
  - `handleHotkey()` 入口检查 `Date.now() - this.lastHotkeyAt < HOTKEY_DEDUPE_WINDOW_MS`：命中直接忽略。
  - 捕获 `CaptureProbeError` 后：
    1. 若 `code === 'PasswordField'`：直接 `showCard({ action: 'notice', failureCode: 'PasswordField', notice: '密码输入框已跳过，保护隐私' })`，**绝不调用 `clipboard.readText()`**。
    2. 其他取词失败（含 `selection.text` 为空）：读取 `config.clipboardFallbackMode` 与单次 `clipboard.readText()`，经 `evaluateClipboardFallback(...)` 路由为 `auto_translate` 或兜底引导态。
  - 隐私日志铁律：剪贴板内容严禁打印至日志（仅记录 `status` 与 `charCount`）。
- **新增 Controller（`packages/main/src/controllers/card.controller.ts`）**：
  - 注册 `IPC_CHANNELS.CARD_READ_CLIPBOARD`：单次读取 `clipboard.readText()` 并返回 `evaluateClipboardFallback(raw, 'preview')` 结果。

### 4. 翻译卡片窗口驻留、置顶与 `Esc` 生命周期（`@app/main` + `@app/renderer`）

- **精简窗口状态管理（`packages/main/src/modules/window/card-window.module.ts`；原 `card-anti-close.ts` 状态机已整体删除）**：
  - 删除 `outside_click`、`foreground_changed`、`browser-window-focus (HOME)`、`blur` 引发 `hideCard()` 的全部监听与分发。
  - 删除 `moved` 事件中「拖离原位 6 DIP 自动开启防误关（`auto_pin`）」逻辑，仅保留 `this.lastDraggedPosition = { x, y }`。
  - 创建卡片窗口默认 `alwaysOnTop: false`。
  - `showCard()` 唤起策略：已置顶时保持 `alwaysOnTop: true` 并 `showInactive()`；未置顶时通过瞬态置前抬升（`setAlwaysOnTop(true)` → `showInactive()` → 复位 `setAlwaysOnTop(false)`）确保不夺焦同时浮现于当前前台窗口之上，随后切去其他应用自然退居底层。
  - `setPin(pinned: boolean)`：更新内存态并调用 `win.setAlwaysOnTop(pinned)`。
- **渲染层顶栏与快捷键（`packages/renderer/src/features/card/`）**：
  - `CardHeader`：图钉按钮改为「置顶卡片（切到其他窗口仍保持最前）」/「取消置顶」；当 `inputSource === 'clipboard'` 时在顶栏或原文区渲染轻量中性「剪贴板」徽标；移除废弃的 `autoPinNotice`。
  - `CardFeature` 监听窗口级 `keydown`：`Escape` 且未被子组件消费时调用 `hideCard()`；`CardEditBubble` 消费 `Escape` 收起气泡时阻止冒泡与默认行为。

### 5. 主进程请求协调器（去重合并 / LRU 缓存 / 一停全停 / 终止落库）

核心逻辑收敛在 `@app/main`（可抽离纯协调模块 `translation-coordinator.ts` 供 `translation.controller.ts` 委托，便于无头单测）：

- **语义指纹计算（`buildTranslationDedupeKey`）**：
  - 组成部分：`mode` + 归一化 `text.trim()` + 归一化 `context`（仅 `mode === 'word'` 纳入）+ 解析后 `personaPrompt` + 实际解析后的 `primaryModel (providerId + modelId)` + 实际解析后的 `judgeModel (providerId + modelId)`（仅 `mode === 'word'` 且 `two-phase` 纳入）+ `lookupMode` + 术语表版本号 `glossaryRevision`（仅 `mode === 'sentence'` 纳入，由 `termService` 每次增删改/启停递增内存 revision）。
- **数据结构**：
  - `activeRequests: Map<requestId, ActiveRequestRecord>`：存 `controller`、`dedupeKey`、`inputMeta`、以及进度快照（`accumulatedChunks: string`、`localReady?: TranslationLocalReadyEvent`、`decided?: TranslationDecidedEvent`、`abortReason?: HistoryAbortReason | 'app_quit'`）。
  - `inFlightByKey: Map<dedupeKey, requestId>`：O(1) 查找同指纹在途请求。
  - `completedCache: Map<dedupeKey, TranslationResult>`：基于 JS `Map` 插入顺序维护 **200 条 LRU**（命中时 `delete + set` 刷新活跃度，超上限淘汰最老条目；仅本次运行内存持有，不落盘）。
- **收到 `TRANSLATION_TRANSLATE` 时的决策流程**：
  1. 解析角色、模型目标、查词链路与 `dedupeKey`。
  2. 若 `!input.bypassCache`：
     - **命中 `inFlightByKey`**：取出既有 `existingRequestId`；异步（`queueMicrotask`）向 `event.sender` 回放当前快照（`localReady` → `decided` → `accumulatedChunks`），**直接返回 `{ requestId: existingRequestId }`**，不发起上游 HTTP 请求、完成后由原任务统一落库一次历史。
     - **命中 `completedCache`**：刷新 LRU 顺序，生成本次返回用 `requestId`，异步向 `event.sender` 发送一次 `TRANSLATION_EVENT_FINISH`（静默无感渲染），**不发起上游请求、不写重复历史**。
  3. 未命中或 `input.bypassCache === true`：创建新 `requestId` 与 `AbortController`，登记 `activeRequests`（若 `!bypassCache` 或覆盖最新，则将 `inFlightByKey.set(dedupeKey, requestId)`）；启动上游流式翻译，边收边更新快照并广播给所有存活的 `CARD` / `HOME` 窗口。
  4. **完成时**：从 `activeRequests` / `inFlightByKey` 移除 → 写入 `completedCache`（覆盖旧缓存）→ 写入 `translation_history`（`status: 'completed'`）→ 广播 `TRANSLATION_EVENT_FINISH`。
  5. **收到 `TRANSLATION_ABORT({ requestId, reason })` 时**：
     - 标记 `record.abortReason = reason ?? 'user_stopped'`，立即 `record.controller.abort()`，从 `activeRequests` 与 `inFlightByKey` 移除；
     - 广播 `TRANSLATION_EVENT_ABORTED`（`{ requestId, reason }`）至所有存活窗口，实现 **Q6 一停全停**；
     - 若 `reason === 'user_stopped' || reason === 'superseded'`：将原文、语境、已累积快照与 `status: 'aborted'`、`abortReason` 写入 `translation_history`；**绝不写入 `completedCache`**。
  6. **发生上游错误时**：从 `activeRequests` / `inFlightByKey` 移除，广播 `TRANSLATION_EVENT_ERROR`，**不写入 `completedCache`**。
- **跨窗口接管与窗口触发侧协作（`@app/renderer`）**：
  - `useCardTranslation.ts`：`hideCard()` 与 `openInHome()` 不调用 `translation.abort`；显式发起**不同内容**的新翻译时，若当前卡片存在未完成请求且与新目标不同，先调用 `translation.abort({ requestId, reason: 'superseded' })` 再发起新请求；点击「停止」按钮时调用 `translation.abort({ requestId, reason: 'user_stopped' })`；点击「重译」/「重试」时传 `bypassCache: true`。
  - `useTranslation.ts`（主窗口）：
    - 接管 `card.onOpenInHome` 中 `inFlight: true` 的 `requestId` 时无缝续接后续流式事件；若交接瞬间主进程已完成并落库，按 `history.get(requestId)` 做幂等回填防竞态。
    - 监听 `TRANSLATION_EVENT_ABORTED`：若命中当前 `activeRequestIdRef.current`，立即切换为已停止态（保留已输出片段）。
    - 在历史列表点开 `status === 'aborted'` 条目时：回填原文、语境、已保存的部分内容与终止原因提示条（「因发起新翻译已终止」/「用户手动停止」）+ 「重新翻译」按钮，不自动发请求。

### 6. 渲染层兜底引导态、历史展示与设置页落位（`@app/renderer`，对齐最新 `main` 纸感版 v3）

- **`CardNotice` 升级（`packages/renderer/src/features/card/components/CardNotice/index.tsx`）**：
  - 区分三类呈现形态：① 运行期翻译报错态（贴顶红字标题，保留底栏）；② `PasswordField` 密码框安全拦截态（零剪贴板/OCR 元素）；③ 划词失效兜底引导态（差异化失败原因 + 剪贴板预览/读取入口 + 置灰禁用「截图 OCR 取词」按钮与 `<Tooltip title={t`规划中`} classNames={{ root: 'no-drag' }}>`，禁用按钮外包 `<span>` 确保 hover 触发）。
  - 严格遵守 `packages/renderer/AGENTS.md` §5 路线 A 与 `DESIGN.md` 令牌纪律：图标统一使用 `lucide-react` + `<Icon glyph={...} size="sm|md" />`（禁止引入 `@ant-design/icons`），交互按钮/浮层继续使用 Ant Design `<Button>` / `<Tooltip>`，语义标签复用 `<StatusTag>`，唯一实心栗棕主按钮归属「翻译剪贴板内容 / 读取剪贴板」。
- **翻译历史已终止态共享摘录（`packages/renderer/src/lib/history-preview.ts`）**：
  - 扩展共享纯函数 `formatHistoryPreview`（供侧栏 `RecentTranslations` 与 `Ctrl+P` `HistoryScopeList` 共用）：当 `item.status === 'aborted'` 且无有效部分译文时，回退展示终止原因摘要，避免空白占位；两处列表对 `aborted` 条目渲染轻量状态胶囊。
- **设置页配置落位（`packages/renderer/src/features/settings/components/CaptureDotCard/index.tsx`）**：
  - 在 `PaperCard` + `HairlineRow` 内「全局划词热键」下方新增「划词失效时剪贴板兜底」两张 `<ChoiceCard>`（`预览确认（推荐）` / `自动开译`），并同步更新底部一行 `<Icon glyph={Info} />` 说明文案。

---

## Testing Decisions / 测试决策

遵循最高测试接缝（Highest Possible Seam）原则，围绕外部可见行为与契约边界设计测试：

### 1. 剪贴板兜底评估与配置契约接缝

- **`card-shortcut.test.ts`**：验证 `evaluateClipboardFallback` 覆盖 `empty`、`non_english`、`too_long`（> 20,000 字）、`preview` 模式截断预览、`auto` 模式 ≤ 2,000 字 `auto_translate`、`auto` 模式 > 2,000 字防呆回落 `ready_preview`。
- **`config` Schema 单测**：验证旧配置缺省 `clipboardFallbackMode` 时默认回填 `'preview'`。

### 2. 主进程窗口生命周期与热键节流接缝

- **`CardWindowModule` 单元测试**：
  - 300ms 热键节流：300ms 内连按两次 `handleHotkey()`，第二次被忽略、只探测一次。
  - `PasswordField` 硬拦截：断言绝不调用 `clipboard.readText()`，不携带 `clipboardFallback`。
  - 其他取词错误码（`TextPatternNotSupported` / `EmptySelection` / `Timeout`）按 `clipboardFallbackMode` 路由到预览引导或 `inputSource: 'clipboard'` 自动开译。
  - **取消自动关闭**：`outside_click`、`foreground_changed`、`home_window_focused`、`raw_blur` 均不关闭卡片。
  - **置顶切换**：默认 `alwaysOnTop: false`；`setPin(true/false)` 同步切换 `win.setAlwaysOnTop`；`showCard()` 未置顶时执行瞬态置前抬升并复位。
  - **关窗/切主窗不中止**：`hideCard()` 与 `openInHome()` 都不触发任何中止（旧的 `abortTranslationsBySource('card')` 已随重构删除），在途请求由主进程请求协调器继续到完成。

### 3. 主进程去重合并、LRU 缓存与终止历史接缝

- **请求协调器 / `translation.controller.test.ts`**：
  - **等价键隔离性**：变更 `context`（单词模式）、`personaPrompt`、`modelId`、`lookupMode` 或术语表版本号（句子模式）任一维度，均生成不同键、不误命中缓存。
  - **Single-Flight 在途合并**：同指纹并发触发两次，仅调用一次上游 `translationService.translate`；第二个调用方瞬间收到已累积片段回放并续接后续 chunk，完成后仅写入 1 条历史记录。
  - **一停全停（Q6）**：共享同一在途请求的两个窗口，任一侧调用 `translation.abort({ requestId, reason: 'user_stopped' })`，上游 `AbortSignal` 立即触发，两侧均收到 `TRANSLATION_EVENT_ABORTED`。
  - **本次运行 200 条 LRU 缓存（Q5）**：完成后再次触发同指纹 0ms 命中返回，不调上游、不写重复历史；超出 200 条按 LRU 淘汰最久未命中项。
  - **显式绕过（Q3）**：带 `bypassCache: true` 时强制重新调用上游，成功后覆盖更新缓存；失败与中止请求绝不写入缓存。
  - **终止落库（Q7 / Q9）**：`user_stopped` 与 `superseded` 均向 `translation_history` 写入 `status: 'aborted'` + 对应 `abortReason`（含尚未收到首包与已收到部分译文两种情况）；`app_quit` 不落库。

### 4. 渲染层 UI、跨窗口接管与历史回看接缝

- **`CardNotice` 组件测试**：验证 `PasswordField` 拦截态无剪贴板/OCR 入口；兜底引导态正确呈现差异化原因、剪贴板摘要/读取按钮与禁用态 OCR 按钮（含「规划中」Tooltip）。
- **`CardFeature` 键盘 `Esc` 测试**：重译气泡关闭时按 `Esc` 隐藏卡片；气泡打开时按 `Esc` 仅收起气泡。
- **`useCardTranslation` & `useTranslation` 联调单测**：
  - 卡片请求中点击关闭 / 在主窗口打开：不调用 `translation.abort`；主窗口无缝承接后续 chunk 与 finish（含交接瞬间已落库的 `history.get` 幂等回填测试）。
  - 卡片请求中发起不同内容新翻译：先以 `reason: 'superseded'` 中止上一条再发起新请求。
  - 历史列表点击 `status: 'aborted'` 条目：主窗口回填原文、部分译文与终止原因条，不自动发请求，点击「重新翻译」后以 `bypassCache: true` 发起请求。
- **`CaptureDotCard` 设置页测试**：切换 `clipboardFallbackMode` 正确提交配置更新。

---

## Out of Scope / 范围外事项

1. **真实截图框选与 OCR 识别引擎实现**：本期仅落地置灰占位入口与「规划中」Tooltip；全屏框选截图 UI、Windows 原生 `Windows.Media.Ocr`（WinRT）绑定或多模态 VLM 识图均作为后续独立规格立项。
2. **模拟 `Ctrl+C` 自动兜底与后台剪贴板常驻监听**：继续遵守 PRD §4.2 N-2 / N-3 永久不做红线；所有剪贴板读取均为热键失败或按钮点击触发的单次只读操作。
3. **跨重启持久化翻译结果缓存**：本次运行 200 条 LRU 缓存仅存主进程内存，退出应用即清空；不复用重启前的历史结果作为自动缓存。
4. **卡片置顶状态跨重启持久化**：图钉置顶状态与拖拽位置一致，仅在「本次运行」内记住，重启后恢复默认不置顶。
5. **Rust 原生层白名单改造**：已实证 `packages/capture-service/native/src/lib.rs` 在 `probe_selection` 时传入空 `whitelist`（热键路径本就不受白名单限制），本期无需改动 Rust 代码或重新编译 `.node` 插件。

---

## Further Notes / 补充说明

### 实施阶段同 PR 同步回写清单（遵守 ADR-0008 与根 `AGENTS.md` 红线 #5）

本规格进入代码实现时，须在**同一 PR** 内同步更新以下上游契约与文档，防止规则与实现漂移：

1. [docs/contracts/data-model.md](../contracts/data-model.md)（**B-03 阻塞契约回写**）：补充 `translation_history` 表新增的 `status` 与 `abort_reason` 列定义、约束与迁移说明。
2. [docs/specs/interaction-spec-v2.md](interaction-spec-v2.md)：
   - 修订 §3.2（卡片关闭规则：取消外部点击与切应用自动关闭）、§3.5（补充卡片获焦 `Esc` 关闭）、§5.5（图钉由「防误关」改为「置顶」）、§5.11（细化四类取词失败原因与剪贴板/OCR 引导态）、§5.15（重构驻留与关闭行为表，修订原 IA-07～IA-11 与 IA-25）、§5.16（将「5s 内重复触发复用」升级为「300ms 热键节流 + 在途 Single-Flight 合并 + 本次运行 200 条 LRU 缓存」）。
3. [docs/specs/PRD.md](PRD.md)：
   - 在 §4.1 补充剪贴板兜底引导、配置项与请求去重/终止追溯说明；在 §4.2 澄清 N-1（OCR 入口占位、引擎延后）与 N-3（禁止后台监听，允许热键失败时单次按需读取）；同步更新受影响的 IA 验收条款。
4. [docs/specs/card-fixed-viewport-spec.md](card-fixed-viewport-spec.md)：
   - 更新顶栏图钉语义（防误关 → 窗口置顶）及废除「拖离 6 DIP 自动防误关」条款。
5. [GLOSSARY.md](../../GLOSSARY.md)：
   - 将「防误关」词条替换为「窗口置顶」，并更新「展示会话」中“关窗或切应用中止请求”的旧描述。
6. 包级 `AGENTS.md`（`@app/shared` / `@app/main` / `@app/renderer`）与 i18n 词条（`pnpm i18n:extract` → 补译 `en-US/messages.po` → `pnpm i18n:check`）。
7. [docs/contracts/architecture.md](../contracts/architecture.md) §10.1 卡片窗口模型表：层级改为「默认 `alwaysOnTop: false`，唤起时瞬态置前」、关闭改为「仅 `✕` / 在主窗口打开 / 获焦 `Esc` 三条显式路径，图钉 = 窗口置顶」，同步废除旧「防误关只阻止外部点击」描述。
