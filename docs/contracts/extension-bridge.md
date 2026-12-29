# Snapword 浏览器扩展桥接契约 v1.0（B-13）

> 本文件是浏览器扩展（`@app/extension`）与 Snapword 主进程之间**唯一**的跨进程契约。扩展不得直连任何模型端点，主进程不得感知页面 DOM——两侧都以本文件为边界。
> 上游决策：[ADR-0014](../adr/0014-extension-and-page-translation.md)。翻译行为本身不在本契约内，见 [`prompt-contract.md`](prompt-contract.md)（B-04）。

---

## 1. 范围与原则

**在范围内**：扩展 → 桌面端的一次翻译请求/流式响应、取消、历史记账、版本协商、错误映射。

**不在范围内**：提示词模板与模型参数（B-04）、缓存表结构（B-03）、页面扫描与 DOM 策略（`packages/extension/AGENTS.md`）、扩展 UI。

五条不变量：

1. **密钥不出主进程**：任何消息体内不得出现 API Key、Base URL 或模型凭据；扩展无法表达"用哪个服务商"。
2. **请求层唯一**：扩展只递交纯文本；提示词、占位符保护、术语表注入、协议适配器、超时与重试由主进程按 B-04 执行。
3. **主进程不感知 DOM**：消息中不出现选择器、节点路径、视口信息；`url` / `title` 仅用于历史记账。
4. **扩展侧编排**：切块、聚合、并发、退避、懒加载、额度计数全部在扩展侧，主进程不排队、不重试转发以外的语义。
5. **只有登记的扩展能连**：身份由 Native Messaging 的 `allowed_origins` 与扩展固定 ID 共同保证，不另建应用层鉴权。

**类型与校验单一事实源**：所有消息的 Zod schema 与推导类型定义在 `packages/shared/src/schemas/extension-bridge.ts`（`EXTENSION_BRIDGE_PROTOCOL_VERSION` 同处），主进程与扩展共用同一份；两侧不得各自声明一份消息类型。

---

## 2. 拓扑

```text
扩展 service worker
   │  ① chrome.runtime.connectNative("com.snapword.bridge")
   ▼
snapword-bridge（薄二进制，无状态、无凭据、无监听端口）
   │  ② 命名管道 \\.\pipe\snapword-ext-<userSid>（Windows）
   │     Unix domain socket（macOS，路径须 ≤104 字节）
   ▼
Snapword 主进程（Electron，唯一持有密钥与请求层）
```

- 桥接进程**不得**是 Electron：主进程持有 `requestSingleInstanceLock`，第二个实例会立即退出且无法应答 stdio。
- 桥接进程只做三件事：分帧读 stdin → 原样转发到本机 IPC → 把响应写回 stdout。**不做**任何文本处理、缓存、限流或策略判断。
- 主进程未运行时，桥接进程必须立即返回 `BRIDGE_APP_NOT_RUNNING`，不得自行拉起 Electron。
- **扩展侧手动唤起（[ADR-0018](../adr/0018-custom-protocol-and-deep-link-security.md)）**：扩展检测到 `app-not-running` 或 `host-not-registered` 时，仅允许用户在 popup 中显式点击「启动 Snapword」后发起 `snapword://open`；严禁快捷键（如 `Alt+T`）或后台逻辑自动弹协议。薄桥接二进制严禁自行拉起 Electron 的不变量保持不变。

---

## 3. 发现与注册

| 项                | 值                                                                                                                                                                            |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| host 名           | `com.snapword.bridge`                                                                                                                                                         |
| manifest 文件名   | `com.snapword.bridge.json`                                                                                                                                                    |
| `type`            | `"stdio"`                                                                                                                                                                     |
| `path`            | 桥接二进制**绝对路径**：Windows 为 `%LOCALAPPDATA%\Snapword\bin\snapword-bridge.exe`；macOS 指向 `.app` 包内。**不得**指向应用安装目录（`portable` 分发每次运行目录可能不同） |
| `allowed_origins` | `["chrome-extension://<固定扩展ID>/"]`                                                                                                                                        |

**注册位置（per-user，无需管理员）**

- Windows：`HKCU\Software\Google\Chrome\NativeMessagingHosts\com.snapword.bridge`（默认值 = manifest 绝对路径）；若支持 Edge 则另写 `HKCU\Software\Microsoft\Edge\NativeMessagingHosts\...`，两键可共用同一份 manifest。
- macOS：`~/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.snapword.bridge.json`。

**注册时机**：应用每次启动**幂等重写**（先比对内容，一致则不写盘/不写注册表）。不依赖安装器，理由见 ADR-0014 §2。

**扩展 ID 固定**：`manifest.json` 必须带 `key` 字段；否则加载已解压扩展时 ID 漂移，`allowed_origins` 每次都要改。

**注册缺失时的表现**：`chrome.runtime.connectNative` 抛出错误（host not found）。扩展必须把它映射为面向用户的一条文案（引导用户在扩展弹窗中点击「启动 Snapword」，或手动安装并启动桌面端完成注册后重试），不得静默失败。

---

## 4. 封帧与传输约束

- **帧格式**：4 字节**小端**无符号长度前缀 + UTF-8 JSON 正文（Native Messaging 原生格式；桥接进程与主进程之间沿用同一格式，避免二次翻译）。
- **单条上限**：闸门取 Chromium 侧限制（主机→扩展约 1 MB）。按 1,500 字符/段计算，单条消息实际 3 KB 量级，**不得**为了省消息数而合并多段（见 §9）。
- **禁止**在 stdout 输出任何非帧内容。桥接进程的诊断输出**一律写 stderr**；`console.log` 会直接破坏协议。
- 编码：JSON 必须 UTF-8；禁止 BOM；禁止在正文内嵌换行转义以外的控制字符（`\u0000` 等）。

---

## 5. 版本协商

连接建立后**第一件事**必须是 `bridge.hello`。主进程在收到 hello 之前拒绝处理任何其他消息。

```json
// 扩展 → 主进程
{ "type": "bridge.hello", "protocol": "1.0", "extensionVersion": "0.1.0" }
```

```json
// 主进程 → 扩展
{ "type": "bridge.welcome", "protocol": "1.0", "appVersion": "1.0.0", "capabilities": ["translate", "history"] }
```

- `protocol` 为 `major.minor`。**major 不同 = 不兼容**：主进程回 `bridge.welcome` 后附带 `compatible: false` 并关闭连接；扩展显示「扩展与 Snapword 版本不兼容，请更新其一」。
- **minor 不同 = 兼容**：双方只使用交集字段；新增字段必须可选且可忽略。
- `capabilities` 用于灰度：扩展必须检查所需能力是否存在，缺失时降级而不是报错。
- 版本协商**不**依赖应用版本号，只依赖 `protocol`。

---

## 6. 消息目录

| type                | 方向          | 语义                                 |
| ------------------- | ------------- | ------------------------------------ |
| `bridge.hello`      | 扩展 → 主进程 | 握手与协议版本                       |
| `bridge.welcome`    | 主进程 → 扩展 | 握手应答 + 能力清单                  |
| `translate.segment` | 扩展 → 主进程 | 请求翻译一段文本                     |
| `translate.chunk`   | 主进程 → 扩展 | 流式增量                             |
| `translate.done`    | 主进程 → 扩展 | 单段完成（含缓存命中标记）           |
| `translate.error`   | 主进程 → 扩展 | 单段失败                             |
| `translate.abort`   | 扩展 → 主进程 | 取消单段（真中断）                   |
| `history.record`    | 扩展 → 主进程 | 记一条网页翻译历史（含合并窗口语义） |

---

## 7. 消息定义

### 7.1 `translate.segment`

```json
{
  "type": "translate.segment",
  "requestId": "01J8Z0K3M4N5P6Q7R8S9T0",
  "text": "The quick brown fox jumps over the lazy dog.",
  "options": {
    "personaId": null,
    "modelOverride": null
  }
}
```

| 字段                    | 必填 | 约束                                                                      |
| ----------------------- | ---- | ------------------------------------------------------------------------- |
| `requestId`             | 是   | 扩展生成的唯一 ID（ULID/UUID），单连接内不可复用                          |
| `text`                  | 是   | 1–1,500 字符（**单段上限**，见 B-04 §9）；超出整条拒绝 `VALIDATION_ERROR` |
| `options.personaId`     | 否   | 缺省用当前默认角色；扩展不传角色提示词，只传 ID                           |
| `options.modelOverride` | 否   | 与 `translationInputSchema.modelOverride` 同形；仅供调试，正式路径不传    |

**不传 `context`**：网页翻译没有"所在句"，B-04 §3.4 的 `context` 条件不成立，一律空串。

### 7.2 `translate.chunk`

```json
{ "type": "translate.chunk", "requestId": "01J8...", "seq": 3, "delta": "敏捷的棕色" }
```

- `seq` 从 0 单调递增，**按 `seq` 拼接**；乱序或跳号即视为协议错误并中止该段。
- `delta` 是**未还原占位符**的原始增量；占位符还原在主进程完成（B-04 §6），扩展不得自行处理 `<b0></b0>`。

### 7.3 `translate.done`

```json
{
  "type": "translate.done",
  "requestId": "01J8...",
  "text": "敏捷的棕色狐狸跳过懒狗。",
  "fromCache": false,
  "usage": { "estimated": true, "promptChars": 44, "outputChars": 12 }
}
```

| 字段              | 说明                                                                                      |
| ----------------- | ----------------------------------------------------------------------------------------- |
| `text`            | 最终完整译文（占位符已还原、已按 B-04 §8 校验）                                           |
| `fromCache`       | **命中译文缓存时为 `true`**，此时未产生上游请求与费用                                     |
| `usage.estimated` | 恒为 `true`：当前不发送 `stream_options.include_usage`，token 一律按 `ceil(chars/4)` 估算 |

`fromCache` 是费用可见性的唯一数据来源（ADR-0014 §6）；扩展必须按段累计，不得只统计"是否全部命中"。

**缓存只在本消息发出前写入**：中断（`abort`）或失败（`translate.error`）时主进程**不得**缓存已收到的部分译文（ADR-0014 §7）。

### 7.4 `translate.error`

```json
{
  "type": "translate.error",
  "requestId": "01J8...",
  "code": "TRANSLATION_RATE_LIMITED",
  "message": "上游限流",
  "retryable": true
}
```

- `code` 取自 `packages/shared/src/constants/error-codes.ts` 的 `ErrorCode`，**不新增第二套错误码体系**；仅在桥接层新增三个（见 §11）。
- `retryable` 表示**扩展侧**是否应重试；主进程已按 B-04 §7 做过一次自动重试。

### 7.5 `translate.abort`

```json
{ "type": "translate.abort", "requestId": "01J8..." }
```

- 主进程必须用 `AbortController` **真中断**上游请求（不是丢弃结果），并回一条 `translate.error`，`code = "TRANSLATION_ABORTED"`。
- 未知 `requestId` 静默忽略（不报错），避免取消与完成竞态产生噪声。
- 扩展在收到触顶护栏（20,000 字符 / 15 段）或用户关闭翻译时，必须：先 `abort` 全部在途请求，再丢弃未发出的队列。**不得**只清队列不管在途——那会让用户为看不到的结果付费。

### 7.6 `history.record`

```json
{
  "type": "history.record",
  "recordId": "01J8Z0K3M4N5P6Q7R8S9T0",
  "url": "https://example.com/article",
  "title": "Example Article",
  "chars": 8342,
  "segments": 6,
  "estimatedTokens": 2086,
  "cacheHits": 2,
  "status": "partial",
  "triggerCount": 2
}
```

| 字段                 | 约束                                                             |
| -------------------- | ---------------------------------------------------------------- |
| `url` / `title`      | 仅记账用；`title` 截断 200 字符                                  |
| `recordId`           | 扩展生成的稳定记录 ID；同一轮触发的多次提交必须沿用              |
| `chars` / `segments` | 本次**实际入队**的字符数与段数（不含被缓存跳过的块）             |
| `estimatedTokens`    | `ceil(chars/4)`，扩展侧计算                                      |
| `cacheHits`          | 命中缓存的段数（`fromCache: true` 的计数）                       |
| `status`             | `'running' \| 'ok' \| 'partial' \| 'aborted' \| 'limit-reached'` |
| `triggerCount`       | 合并窗口内的累计触发次数（首次为 1）                             |

**upsert 语义**（ADR-0014 §8）：

1. **触发时**先发一条 `status: 'running'`，由扩展生成 `recordId`（同一轮触发的后续提交必须沿用同一 `recordId`）。
2. **收尾时**用同一 `recordId` 再发一条，`status` 改为终态并带上累计值。
3. 主进程按 `recordId` 做 upsert；若 `recordId` 不存在且 `url` 在 **30 分钟窗口**内已有记录，则并入该记录并累加 `chars` / `segments` / `estimatedTokens` / `cacheHits`、`triggerCount` +1。

窗口判定以主进程时间为准，扩展不参与。**不做 running 记录的超时清理**：一条长期停在 `running` 的记录本身就是这次翻译没跑完的诚实反映。

**不存原文与译文**：历史落入独立表 `page_translation_history`（见 B-03 §4.6c），只存索引与消耗字段并在桌面端既有历史视图只读展示；重新翻译走译文缓存（B-03 §4.6b）。

---

## 8. 流式与顺序

- 同一 `requestId` 的 `chunk` 必须按 `seq` 递增；不同 `requestId` 之间**不保证**任何顺序，扩展必须按段落索引自行拼装（禁止先到先排）。
- `translate.done` 必须是该 `requestId` 的最后一条消息；收到 `done` 或 `error` 后，该 ID 立即作废。
- 单段从 `segment` 到 `done` 的**软上限 30 秒**（B-04 §2）；超时由主进程发 `TRANSLATION_TIMEOUT`，扩展不得自行计时判定失败（避免双超时打架）。
- **连接握手允许扩展侧计时**：`bridge.hello` → `bridge.welcome` 阶段由扩展侧计时（默认 10 秒），超时即判定连接失败并给出引导文案（`BRIDGE_APP_NOT_RUNNING`，不重试）；单段翻译（`translate.segment` → `translate.done`）仍不得由扩展侧计时（见上一条）。

---

## 9. 并发与限流

- 扩展侧并发上限 **3**（与 B-04 §9 一致），同一时刻在途 `translate.segment` 不得超过 3。
- 主进程对超过 **8** 条并发在途请求的连接回 `BRIDGE_BUSY`（这是防呆，不是限流策略）；扩展必须退避 500 ms 后重试该段。
- **主进程不排队**：不会把第 4 条请求挂在内部等待，直接处理或拒绝。排队是扩展的职责。

---

## 10. 取消语义

| 场景                     | 扩展动作                                       | 主进程动作                           |
| ------------------------ | ---------------------------------------------- | ------------------------------------ |
| 用户点「停止」           | `abort` 全部在途 → 清空未发队列                | 中断上游、回 `TRANSLATION_ABORTED`   |
| 触达 20,000 字符 / 15 段 | 停止入队 → `abort` 在途 → 页面内提示可再次触发 | 同上                                 |
| 用户关闭整页翻译         | `abort` 在途 → 删除已插入译文节点              | 同上                                 |
| 标签页关闭 / SW 被回收   | 连接断开即可                                   | 检测到断开后中断该连接的所有在途请求 |

最后一行是硬要求：**连接断开必须等价于全部 abort**，否则 SW 被回收后请求仍在跑，用户付费却看不到结果。

---

## 11. 错误码

复用 `ErrorCode`（`packages/shared/src/constants/error-codes.ts`），桥接层**仅**新增三个：

| 新增码                     | 触发条件                  | 扩展侧处理                                                      |
| -------------------------- | ------------------------- | --------------------------------------------------------------- |
| `BRIDGE_APP_NOT_RUNNING`   | 主进程未运行 / 管道不存在 | 提示在扩展弹窗点击「启动 Snapword」或手动启动后重试，不自动重试 |
| `BRIDGE_PROTOCOL_MISMATCH` | `protocol` major 不一致   | 提示版本不兼容，不重试                                          |
| `BRIDGE_BUSY`              | 单连接在途 > 8            | 退避 500 ms 后重试                                              |

**扩展侧 `launching` 冷启动等待态（不新增协议错误码）**：当用户在 popup 显式点击「启动 Snapword」触发 `snapword://open` 后，扩展内部连接状态（`BridgeStatus`）可进入独立的 `launching` 态（与既有 8 态并列，不修改 `B-13` 错误码体系）。后台在 30 秒总窗口内以 1.5 秒间隔幂等发起新桥接连接探测（单次握手仍沿用 10 秒超时保护）；等待期间屏蔽中间态 `app-not-running` / `host-not-registered` 避免矛盾闪现；连上后转为 `connected` 且**绝不自动发起**当前标签页翻译；30 秒耗尽仍未连上则退出 `launching` 并提示用户确认已安装、在系统弹窗中允许打开或手动启动后重试。

其余一律透传既有翻译错误码（`TRANSLATION_AUTH_FAILED` / `TRANSLATION_RATE_LIMITED` / `TRANSLATION_UPSTREAM_ERROR` / `TRANSLATION_NETWORK_ERROR` / `TRANSLATION_TIMEOUT` / `TRANSLATION_EMPTY` / `TRANSLATION_ABORTED` 等），**禁止**在扩展内改写成自定义文案分类（文案映射留在扩展 i18n 层，不改变 `code`）。

---

## 12. 安全边界

| 边界       | 保证方式                                                                                    |
| ---------- | ------------------------------------------------------------------------------------------- |
| 谁能连     | `allowed_origins` 限定固定扩展 ID；管道 ACL 限当前用户 SID                                  |
| 网络暴露   | **无**：不监听端口、不出环回、不走 HTTP                                                     |
| 密钥       | 消息体内禁止出现；扩展无字段可表达                                                          |
| 消息体信任 | 主进程必须按 Zod 校验每条入站消息，非法即回 `VALIDATION_ERROR` 并**不断开**连接（保持可用） |
| 页面数据   | 只传 `text`（≤1,500 字符）与 `url`/`title`；不传 DOM、cookie、storage                       |

---

## 13. 兼容策略

- `protocol` 只随**破坏性**变更升 major；新增可选字段升 minor。
- 新增消息类型必须先进入 `capabilities`，旧扩展不认识即不使用。
- 扩展与桌面端**独立发版**：任何一侧都不得假设对方是最新版；旧扩展 + 新桌面端必须能跑（新字段可忽略），新扩展 + 旧桌面端必须能优雅降级（能力缺失 → 功能关闭 + 一条说明，而不是报错）。
- 协议版本与 `appVersion` / `extensionVersion` 解耦，禁止用应用版本号做兼容判断。

---

## 14. 明确不做

- 不做应用层鉴权令牌（NM 的身份约束已足够；再加一层只是本地明文令牌）。
- 不做服务端下发配置 / 远端规则表（ADR-0014 备选方案 D）。
- 不传原文之外的用户数据；不做埋点与使用统计（PRD `N-12` 永不做）。
- 不支持 Firefox（`allowed_extensions` 是另一套 manifest；若将来需要，另立 minor 版本并新增 manifest 变体）。
- 不做跨设备同步（B-03 §9 未实现；缓存与历史都不进同步）。

---

## 15. 未确认项

- **macOS 侧 UDS 路径**：`sun_path` 限长约 104 字节，`~/Library/Application Support/` 前缀已占大半，具体落点需在实现时用短路径验证。
- **Chromium 单条消息上限**：本文按"主机→扩展约 1 MB"的官方口径设计，未在 1.1.20 扩展上做压力验证；当前 3 KB/段的量级下不构成约束。
- **Edge 是否回退读取 Chrome 的注册表键**：不能依赖，实现时两个键都写。
- ~~**主进程现有翻译队列是否与桥接并发相容**~~（2026-12-12 已核实）：`translation.service` 无队列/信号量，`translate()` 为普通 async 方法，并发由调用方控制 → 「并发 3」成立；`translation.controller` 已有按 `requestId` 索引的 `AbortController` 注册表，`abort` 可直接复用。
