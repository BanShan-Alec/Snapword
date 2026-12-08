# ADR-0011：服务商池 + 场景指派模型配置、内置协议适配器与零高级调参

- 状态：已接受
- 日期：2026-12-08
- 取代与演进：
  - 局部取代 [ADR-0002](0002-temperature-default-zero.md) 中「允许用户在设置页修改 temperature」条款（保留「temperature 固定 0」核心结论并收紧为不可配置）
  - 演进 [ADR-0007](0007-translation-credentials-storage.md)（从主/决策双槽固定凭据演进为多服务商 `providerKeysEncrypted` 映射；取消模型配置向 `vocab.db` 的双写；取消备份包中的 `scrypt + AES-256-GCM` 加密凭据导出）
- 相关：`GLOSSARY.md`、`docs/contracts/prompt-contract.md`、`docs/contracts/data-model.md`、`docs/specs/settings-models-backup-spec.md`、`docs/specs/PRD.md`、`packages/renderer/docs/prototypes/Snapword-Prototype.html`

## 背景（Context）

现有模型配置方案（[settings-models-backup-spec.md](../specs/settings-models-backup-spec.md) 旧版）在日常使用与架构维护上暴露出四类结构性痛点：

1. **缺乏服务商复用层与隐式厂商兜底**：主翻译模型与语境决策模型各自独立填表，且代码隐式兜底硬编码的 `token.sensenova.cn/v1` / `sensenova-6.8-flash-lite`。用户切换中转站或同一服务商下的不同模型时，需要反复覆写整套 URL / Key / Model。
2. **语境决策模型锁定 TypeSafe**：`judgeProvider` 仅支持 `typesafe`（专有 `/v1/systemone` 协议，且为默认项）与 `openai`（仅能硬复用主翻译模型），无法把语境决策自由指派给 OpenRouter / Google Gemini / OpenAI / DeepSeek / Ollama 等任意通用轻量小模型。
3. **暴露了违背翻译工具定位的高级调参**：设置页直接暴露采样温度（`apiTemperature`），且原型与 ADR-0002 存在默认值漂移；而主流翻译工具应追求低心智负担与确定性，温度、推理强度、超时等技术参数不应留给用户自行调校。
4. **存储与备份迁移过度设计**：模型非机密字段在 `config.json` 与 `vocab.db` `setting` 表双写，且备份包额外维护了一套带迁移口令的 `scrypt + AES-256-GCM` 加密凭据导出/导入流程；对照主流 Agent 与桌面工具（OpenCode、Cursor、Raycast、Cherry Studio）的实践，API Key 本属可随时重生成凭据，为极低频换机背负复杂的加解密交互与历史迁移层得不偿失。

## 决策（Decision）

### 1. 两层解耦模型配置架构（服务商池 + 场景指派）

将模型配置解耦为两层，取消硬编码默认服务商兜底（全新安装未配置时，本地离线词典仍 0ms 可用，远端翻译明确引导至设置页添加服务商）：

- **第一层：模型服务商池（Providers）**
  - 用户可管理 1~N 个服务商条目，每个条目包含 `id`、`name`、`protocol`、`baseUrl`、`models: string[]`（不含密钥明文）。
  - 提供主流预设模板（点选即带入默认 Base URL 与常用推荐模型，填 Key 即可用）：`OpenAI`、`OpenRouter`、`Google Gemini`、`DeepSeek`、`Ollama（本地，Key 可留空）`、`TypeSafe AI（System One）` 以及任意数量的 `自定义（OpenAI 兼容）`。
  - 支持点击「拉取模型」（调用上游 `GET /models` 或 `GET /v1/models`）检索勾选，并支持直接手输任意模型 ID；每个服务商提供「测试连接」。
- **第二层：场景模型指派（Slot Assignment）**
  - **主翻译模型（`primaryModel: { providerId, modelId } | null`）**：仅列出已配置且具备 `translate` 能力的服务商模型；负责句子翻译、传统纯大模型查词（`word-v1`）及本地词典未命中回退。
  - **语境决策模型（`judgeModel: { providerId, modelId } | null`）**：`null` 表示**跟随主翻译模型（默认）**；也可自由指派任意已配置且具备 `judge` 能力的模型（含任意通用轻量小模型与 TypeSafe System One）。
  - 场景指派改选即生效；`Ctrl+P >` 命令面板同步提供「切换主翻译模型」快捷指令（修改全局默认）。
  - 翻译浮卡（`440×320`）顶栏与底栏保持极简不常驻模型切换器，但在底栏按需弹出的**「重译气泡」**内并排提供「角色」与「模型」下拉选择（列出所有已配置且支持翻译的模型），允许用户在重译时临时换模型（**仅对本次重译生效，不改全局默认主翻译模型**）。

### 2. 内置协议适配器（Protocol Adapters）

将「协议适配器」与「服务商预设」解耦，本期内置 2 个协议适配器，并在数据结构上预留 `protocol` 扩展位供未来按需接入原生 Anthropic 等协议：

| 协议标识             | 端点规范                                                   | 支持能力                 | 覆盖场景                                                                                                                                                                        |
| :------------------- | :--------------------------------------------------------- | :----------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `openai-compatible`  | `POST {baseUrl}/chat/completions` + `GET {baseUrl}/models` | `['translate', 'judge']` | OpenAI、OpenRouter、Google Gemini（官方兼容端点 `https://generativelanguage.googleapis.com/v1beta/openai`）、DeepSeek、Ollama、硅基流动及任意兼容中转站；决策走 `word-judge-v1` |
| `typesafe-systemone` | `POST {baseUrl}/v1/systemone` + `GET {baseUrl}/v1/models`  | `['judge']`              | TypeSafe AI 极速语境决策模型；仅出现在语境决策模型下拉中，主翻译模型下拉自动过滤                                                                                                |

### 3. 零用户侧高级调参（全部收口至请求层内置）

从设置页 UI、IPC Schema 与持久化用户配置中**彻底移除**采样温度（`apiTemperature`）、推理强度（`reasoning_effort` / thinking）、超时（`apiTimeoutMs`）、`max_tokens` 等所有模型调参项，由主进程请求层按场景固定最优参数并做静默兼容降级：

- `temperature` 统一锁定为 **`0`**（单词、句子、语境决策、测试连接全部恒为 `0`，不可配置）；
- 超时统一固定：主翻译请求 **`30s`**、语境决策与测试连接 **`10s`**；
- 思考链自动抑制：请求层默认尝试关闭或压低思考链（如 `thinking: { type: 'disabled' }` / `reasoning_effort`），若上游返回 HTTP 400 不支持参数错误，则本次运行记住该端点不支持并自动去掉该字段静默重试，不打扰用户。

### 4. 极简本地存储与备份瘦身

- **服务商与场景指派单归口本地 `config.json`**：`providers`、`primaryModel`、`judgeModel` 仅持久化在设备本地 `config.json`，**不再双写 `vocab.db` 的 `setting` 表**（从 `setting` 白名单移出 `api.model`、`api.temperature`、`api.timeoutMs`、`judge.provider`、`judge.model`）。
- **本机 API Key 继续走轻量 `secrets.json`（Electron `safeStorage` DPAPI）**：将 `secrets.json` 密文结构从双槽 `apiKeyEncrypted` / `judgeKeyEncrypted` 演进为 `providerKeysEncrypted: Record<string, string>`（按 `providerId` 索引）；继续严守「明文与密文永不回传渲染进程，渲染层仅读取每个服务商的脱敏 `apiKeyStatus`；`safeStorage` 不可用时拒绝明文落盘」。
- **彻底移除备份包中的「加密凭据导出/迁移口令」**：JSON 备份快照仅覆盖业务数据（`vocabulary`、`terms`、`personas`）与非敏感同步偏好（`settings`），**绝不包含任何 API Key、加密凭据区块或迁移口令流程**；换机导入后在设置页重新填写 Key 即可。
- **不背历史迁移兼容层**：切换为新配置结构后，由 Zod Schema 静默忽略旧版平铺字段（`apiBaseUrl` / `apiModel` / `apiTemperature` / `apiTimeoutMs` / `judgeProvider` / `judgeBaseUrl` / `judgeModel`），不维护专门的 v1→v2 迁移分支。
- **保留环境变量调试覆写**：保留 `SNAPWORD_API_*` / `SNAPWORD_JUDGE_*`（及 `OPENAI_API_KEY`）作为最高优先级开发者临时调试覆写。

## 后果（Consequences）

- **用户体验**：配置心智对齐主流 Agent / AI 桌面客户端，同一服务商（如 OpenRouter / Google / OpenAI / 中转站）填一次 Key 即可同时供主翻译与轻量决策复用；无温度/推理强度等干扰控件，备份导入也告别口令弹窗。
- **工程复杂度大幅下降**：删除 `BackupService` 的 `scrypt + AES-256-GCM` 口令加解密与导入解锁路径、删除 `ConfigService` 中 5 个模型字段的 SQLite `setting` 表双写、删除旧版平铺迁移包袱。
- **契约与规格同步回写（ADR-0008）**：本 ADR 落盘时同步回写 `docs/contracts/prompt-contract.md`、`docs/contracts/data-model.md`、`docs/specs/settings-models-backup-spec.md`、`docs/specs/PRD.md`、`GLOSSARY.md`、`docs/README.md` 与 `packages/renderer/docs/prototypes/Snapword-Prototype.html`；代码实施按后续独立 PR 推进。

## 备选方案（Alternatives Considered）

- **保留「主模型 + 决策模型」双独立表单**：无法在多服务商/中转站间便捷切换，同服务商拆主/副模型需重复填写 Base URL 与 Key，已否决。
- **彻底移除 TypeSafe System One 协议**：虽可少维护一个适配器，但会损失极速分类决策场景的专用通道，已改为作为内置协议适配器保留并按 `capabilities: ['judge']` 隔离。
- **连 `secrets.json` 也移除、明文存 `config.json`**：虽少一个文件，但会增加用户分享配置/同步目录时误泄 API Key 的风险，且现有 `SecretStorageService` 极轻量（零外部依赖、对 UI 透明），保留收益大于成本。
- **保留备份包 `scrypt + AES-256-GCM` 加密凭据导出**：为极低频换机省去几秒复制 Key 的动作，却长期背负口令 UI、加解密测试与版本兼容成本，已否决。
