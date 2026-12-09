# Snapword 规格说明书：设置页模型配置（服务商池 + 场景指派）、翻译角色与业务备份

> **文档状态**：已定稿（已通过多轮设计访谈逐条确认，见 `ADR-0013`）  
> **状态**：现行（2026-12-08 修订，对齐 `ADR-0013`）  
> **适用范围**：主进程极简本地配置存储、`safeStorage` 多服务商凭据映射、内置协议适配器、主窗口「设置」页（模型与接口 / 翻译角色 / 业务备份）与 `Ctrl+P` 快捷切模型  
> **上游依据**：`docs/adr/0013-provider-pool-and-zero-tuning-model-config.md`、`docs/contracts/data-model.md`（v2.3）、`docs/contracts/prompt-contract.md`（v1.3）、`docs/specs/personas-spec.md`、`docs/specs/two-phase-word-lookup-spec.md`

---

## 1. 目标与边界

对齐主流 Agent / AI 桌面客户端的模型配置习惯，同时坚守翻译软件的简洁高效定位：

- **Phase A（服务商池 + 场景模型指派 + 零高级调参 + 翻译角色管理）**：
  1. 模型配置采用**「服务商池 + 场景指派」两层解耦**：用户维护 1~N 个服务商（内置主流预设 + 自定义兼容），填一次 API Key 即可为**主翻译模型**与**阶段 2 语境决策模型**分别指派任意符合能力的模型（默认决策跟随主模型）。
  2. 通过内置协议适配器支持通用 OpenAI 兼容模型（OpenAI / OpenRouter / Google Gemini 官方兼容端点 / DeepSeek / Ollama / 自定义兼容）与 TypeSafe AI（System One 专有极速决策协议），解除决策模型对单一厂商的锁定。
  3. **彻底移除用户侧高级调参**（采样温度、推理强度、超时时间、`max_tokens` 均不暴露给用户），由请求层内置最佳实践（温度恒 `0`、固定超时、思考链自动抑制与静默降级）。
  4. **极简存储归口**：模型服务商与指派单归口设备本地 `config.json`（不双写 `vocab.db`）；本机 API Key 走轻量 `secrets.json`（Windows DPAPI 按 `providerId` 映射加密，绝不回传明文/密文）；不做旧版平铺字段的历史迁移兼容层。
  5. `personas` 表承载自定义翻译角色（CRUD + 设为默认），默认角色指针存 `setting['persona.defaultId']`。
- **Phase B（纯业务数据单文件备份与迁移）**：
  1. 一键导出单文件 JSON 快照，仅包含业务数据与非敏感偏好（`vocabulary`、`terms`、`personas`、`settings`）。
  2. **绝不包含 API Key、服务商凭据或迁移口令加密流程**；换机导入快照后，在设置页重新填写对应服务商的 API Key 即可。
  3. 导入前校验并展示统计预览，提供**「智能合并（默认，复用 `data-model.md` §9.4 LWW 规则）」**与**「完整覆盖」**两种模式；导入前自动备份当前 `vocab.db`，单事务失败自动回滚。
- **Phase C（云盘目录自动多端同步，后续演进）**：数据库业务表与 `setting` 表继续保持 LWW 同步元数据，模型服务商与凭据永不参与跨端同步。

---

## 2. 存储归口契约

### 2.1 `vocab.db`（可同步、可备份的业务数据与非敏感偏好）

| 存储位置      | 键 / 列                                                                                                                               | 说明                                                                                                                   |
| :------------ | :------------------------------------------------------------------------------------------------------------------------------------ | :--------------------------------------------------------------------------------------------------------------------- |
| `setting` 表  | `ui.theme`、`ui.language`、`lookup.mode`、`persona.defaultId`                                                                         | 仅存非敏感通用偏好；不再存储任何 `api.*` 或 `judge.*` 模型配置项，每键携带 `updated_at` / `rev` / `origin_device`      |
| `personas` 表 | `id` (PK), `name` (≤12), `prompt` (≤300), `is_system`, `sort_order`, `created_at`, `updated_at`, `rev`, `deleted_at`, `origin_device` | 初始化内置不可删角色 `sys-default`（「通用技术」）；默认角色由 `setting['persona.defaultId']` 指向，避免合并双默认冲突 |

### 2.2 `config.json` 与 `secrets.json`（仅本机存储，不入库、不进备份）

- **设备本地配置（`config.json`）**：
  - 常规本机项：`minimizeToTray`、`closeBehaviorConfirmed`、`autoCheckUpdate`、`autoLaunch`、`hotkey`、`dotShowLogo`、`dotInverted`、`serverCounter`；
  - 模型服务商池：`providers: Array<{ id: string; name: string; protocol: 'openai-compatible' | 'typesafe-systemone'; baseUrl: string; models: string[] }>`；
  - 场景模型指派：`primaryModel: { providerId: string; modelId: string } | null`、`judgeModel: { providerId: string; modelId: string } | null`（`null` 表示跟随主翻译模型）。
  - 旧版平铺字段（`apiBaseUrl` / `apiModel` / `apiTemperature` / `apiTimeoutMs` / `judgeProvider` / `judgeBaseUrl` / `judgeModel`）由 Zod Schema 静默忽略，不维护历史迁移代码。
- **本机敏感凭据（`secrets.json`）**：
  - `deviceId`（每机自动生成 UUIDv4）、`settingMigrated`、`providerKeysEncrypted: Record<string, string>`（键为 `providerId`，值为 base64 DPAPI 密文）。
- **安全铁律**：
  - `safeStorage.isEncryptionAvailable() === false` 时，拒绝将明文 Key 落盘，返回明确错误提示改用环境变量。
  - `config:get` 永远不向渲染进程返回明文或密文 Key，仅为每个服务商返回脱敏状态 `apiKeyStatus`（`{ configured, masked, source: 'saved' | 'env' | 'unset' }`）。
  - **零硬编码厂商兜底**：移除旧版 `token.sensenova.cn/v1` / `sensenova-6.8-flash-lite` 默认值；全新安装未配置服务商时，本地词典仍 0ms 离线可用，触发远端翻译时明确引导至设置页添加服务商。

---

## 3. 服务商池、内置协议适配器与交互规范

### 3.1 内置协议适配器与主流预设

| 协议适配器           | 端点规范                                                    | 能力标签                 | 内置服务商预设（选即填入默认 Base URL 与常用推荐模型）                                                                                                                                                                                                                                                                                                  |
| :------------------- | :---------------------------------------------------------- | :----------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `openai-compatible`  | `POST {baseUrl}/chat/completions`<br>`GET {baseUrl}/models` | `['translate', 'judge']` | **OpenAI**（`https://api.openai.com/v1`）<br>**OpenRouter**（`https://openrouter.ai/api/v1`）<br>**Google Gemini**（`https://generativelanguage.googleapis.com/v1beta/openai`）<br>**DeepSeek**（`https://api.deepseek.com/v1`）<br>**Ollama（本地，API Key 可留空）**（`http://127.0.0.1:11434/v1`）<br>**自定义（OpenAI 兼容）**（用户自填 Base URL） |
| `typesafe-systemone` | `POST {baseUrl}/v1/systemone`<br>`GET {baseUrl}/v1/models`  | `['judge']`              | **TypeSafe AI（System One）**（`https://api.typesafe.ai`，默认推荐 `jev-latest`）                                                                                                                                                                                                                                                                       |

- 数据模型预留 `protocol` 字段以便未来按需扩展原生协议（如 Anthropic Messages）；本期仅实现以上 2 个适配器。
- 具备 `['judge']` 单一能力的服务商不会出现在「主翻译模型」下拉选项中，避免误选。

### 3.2 设置页交互与 `Ctrl+P` 快捷切换

- **设置页「模型与接口」上下两段式布局**：
  1. **顶部「当前模型指派」卡片**（仅两行下拉，改选即生效，无保存按钮）：
     - **主翻译模型**：按服务商分组列出所有已配好且具备 `translate` 能力的模型；
     - **语境决策模型**：第一项固定为 **「跟随主翻译模型（默认）」**，其余列出所有已配好且具备 `judge` 能力的模型（含通用轻量小模型与 TypeSafe System One）。
  2. **下方「模型服务商」管理区**：
     - 服务商列表展示状态标签（已配置 / 本地免密钥 / 环境变量覆写 / 未填密钥），点击 `+ 添加服务商` 可选预设或新建自定义兼容服务商；
     - 单个服务商配置仅暴露 4 项：**名称**、**Base URL**、**API Key**（DPAPI 加密保存，带清除密钥按钮，Ollama 可空）、**模型列表**（支持点「拉取模型」调上游 `/models` 搜索勾选 + 直接手输模型 ID 添加），附带「测试连接」按钮。
- **`Ctrl+P >` 命令面板快捷切换**：提供「切换主翻译模型」快捷指令，可在已配置模型间一键切换全局默认主翻译模型。
- **翻译浮卡重译气泡按需切模型**：`440×320` 翻译浮卡顶栏与底栏保持极简不常驻模型切换器；点击底栏「重译」弹出的重译气泡内，与「角色」下拉并排提供「模型」下拉（按服务商列出所有已配置且具备 `translate` 能力的模型，默认指向当前主翻译模型），切换后**仅对本次重译生效，不改全局默认**。

### 3.3 零高级调参与配置优先级

- **生效优先级**：开发者调试环境变量（`SNAPWORD_API_*` / `OPENAI_API_KEY` / `SNAPWORD_JUDGE_*`）> 设置页服务商与场景指派 > 未配置。
- **零用户侧调参**：UI 与用户配置彻底移除 `temperature`、`reasoning_effort` / thinking、`timeoutMs`、`max_tokens`；请求层恒定锁定 `temperature=0`、主翻译超时 `30s`、决策与测试连接超时 `10s`，并自动尝试关闭思考链且在 HTTP 400 不支持时静默降级（详见 `docs/contracts/prompt-contract.md` v1.3）。
- **实时生效**：`TranslationService` 每次请求按次解析当前指派的服务商与最新凭据，修改配置后无需重启应用。

---

## 4. 业务备份与迁移包格式（`schemaVersion: 1`）

```json
{
  "schemaVersion": 1,
  "exportedAt": "2026-12-08T01:00:00.000Z",
  "deviceId": "uuid-v4",
  "vocabulary": [],
  "terms": [],
  "personas": [],
  "settings": []
}
```

- **不含任何模型凭据与迁移口令**：快照文件严格仅含生词本、术语表、翻译角色与非敏感偏好设置；导出与导入流程均不询问或处理 API Key 与加密口令。
- **导入能力**：
  - 校验预览（返回生词数、术语数、角色数、设置项数）；
  - 模式选择：`merge`（默认，按 `(updatedAt, rev, originDevice)` LWW 合并）或 `overwrite`（清空替换）；
  - 导入前自动备份当前 `vocab.db` 为 `.bak-<timestamp>`，事务失败自动回滚。
