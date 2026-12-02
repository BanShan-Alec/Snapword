# Snapword 规格说明书：设置页模型配置、翻译角色（Personas）与备份迁移（Phase A + B）

> **文档状态**：已定稿（已通过多轮设计访谈逐条确认）  
> **状态**：现行（2026-12-02 复核）
> **适用范围**：主进程双层配置存储、`vocab.db` Drizzle Schema、`safeStorage` 凭据管理、主窗口「设置」页与备份迁移闭环  
> **上游依据**：`docs/contracts/data-model.md`、`docs/contracts/architecture.md`、`docs/specs/personas-spec.md`、`docs/specs/two-phase-word-lookup-spec.md`

---

## 1. 目标与分期边界

解决当前「模型参数只能靠环境变量注入」「无语境决策角色写死默认值」「可同步偏好与本地密钥混在 `config.json`」「缺少换机备份迁移」四个缺口：

- **Phase A（持久化底座 + 设置页模型与 Persona 管理）**：
  1. 启用 `vocab.db` 的 `setting` 表承载可同步偏好；`config.json` 仅存设备本地项（含 `autoLaunch`、`hotkey`、`dotShowLogo`、`dotInverted` 等本机偏好），敏感凭据与设备标识经 Electron `safeStorage`（Windows DPAPI）加密隔离存放在独立 `secrets.json`。
  2. 新增 `personas` 表（含 `rev`、`deleted_at`、`origin_device` 同步元数据），默认角色指针存 `setting['persona.defaultId']`。
  3. 设置页提供**主翻译模型**、**语境决策模型**（含独立测试连接）与**翻译角色管理（CRUD + 设为默认）**；遵循 `ADR-0007` 优先级（`环境变量 > 设置页保存值 > 默认值`），无环境变量覆写时保存即刻生效。
- **Phase B（单文件备份与换机迁移）**：
  1. 一键导出全量备份包 JSON（`vocabulary`、`term`、`personas`、`setting`，含同步元数据）。
  2. 支持**选择性包含敏感凭据（API Key + Base URL）**：勾选时强制要求输入迁移口令，仅对凭据区块执行 `scrypt + AES-256-GCM` 加密，**绝不明文导出密钥**。
  3. 导入时先校验并展示预览，提供**「智能合并（默认，复用 `data-model.md` §9.4 LWW 规则）」**与**「完整覆盖」**两种模式；导入前自动备份当前 `vocab.db` 与 `config.json`，单事务失败自动回滚。
- **Phase C（云盘目录自动多端同步，后续演进）**：本规格与数据库 schema 严格对齐 `data-model.md` §9，待后续独立里程碑直接复用 LWW 合并引擎。

---

## 2. 双层存储契约与存量迁移

### 2.1 `vocab.db`（可同步、可迁移）

| 存储位置      | 键 / 列                                                                                                                                         | 说明                                                                                                                   |
| :------------ | :---------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------- |
| `setting` 表  | `ui.theme`、`ui.language`、`lookup.mode`、`api.model`、`api.temperature`、`api.timeoutMs`、`judge.provider`、`judge.model`、`persona.defaultId` | 仅在用户显式修改时落行（或启动一次性迁移），每键携带 `updated_at` / `rev` / `origin_device`                            |
| `personas` 表 | `id` (PK), `name` (≤12), `prompt` (≤300), `is_system`, `sort_order`, `created_at`, `updated_at`, `rev`, `deleted_at`, `origin_device`           | 初始化内置不可删角色 `sys-default`（「通用技术」）；默认角色由 `setting['persona.defaultId']` 指向，避免合并双默认冲突 |

### 2.2 `config.json` 与 `secrets.json`（设备本地与敏感凭据）

- 设备本地项（`config.json`）：`minimizeToTray`、`closeBehaviorConfirmed`、`autoCheckUpdate`、`autoLaunch`、`hotkey`、`dotShowLogo`、`dotInverted`、`apiBaseUrl`、`judgeBaseUrl`、`serverCounter`。
- 敏感凭据与机密元数据（`secrets.json`）：`deviceId`（每机自动生成 UUIDv4）、`settingMigrated`、`apiKeyEncrypted`（base64 DPAPI 密文）、`judgeKeyEncrypted`（base64 DPAPI 密文）。
- **安全铁律**：
  - `safeStorage.isEncryptionAvailable() === false` 时，拒绝把明文 Key 落盘，返回明确错误提示用户改用环境变量。
  - `config:get` 永远不向渲染进程返回明文或密文 Key，仅返回脱敏状态 `apiKeyStatus` / `judgeKeyStatus`（`{ configured, masked, source: 'saved' | 'env' | 'unset' }`）。
- **启动一次性迁移**：应用启动初始化数据库后，若 `config.json` 含旧版 `theme` / `language` / `wordLookupMode` 且 `setting` 表尚无对应键，自动一次性迁入 `setting` 表。

---

## 3. 模型配置优先级与连接测试

- **生效优先级（ADR-0007）**：`process.env` 环境变量（`SNAPWORD_*` / `OPENAI_API_KEY`，调试覆写）> 设置页保存值 > 代码内置默认值。
- **双槽位结构**：
  - **主翻译模型（OpenAI 兼容）**：`Base URL`、`API Key`（脱敏回显 + 留空保持原值 + 清除按钮）、`Model`、`Temperature`（0–2）、`Timeout`（ms）。测试连接发 `POST /chat/completions`（`content: "ping"`, `max_tokens: 1`, `stream: false`, 10s 超时）。
  - **语境决策模型**：`provider` 可选 `typesafe`（独立 `Base URL` / `API Key` / `Model`，测试连接 `GET /v1/models`）或 `openai`（复用主翻译模型）。
- **实时生效**：`TranslationService` 每次请求通过配置提供器读取最新有效快照与默认 Persona，无需重启应用。

---

## 4. 备份与迁移包格式（`schemaVersion: 1`）

```json
{
  "schemaVersion": 1,
  "exportedAt": "2026-11-26T01:00:00.000Z",
  "deviceId": "uuid-v4",
  "vocabulary": [],
  "terms": [],
  "personas": [],
  "settings": [],
  "encryptedCredentials": {
    "kdf": "scrypt",
    "cipher": "aes-256-gcm",
    "salt": "<base64>",
    "iv": "<base64>",
    "tag": "<base64>",
    "ciphertext": "<base64>"
  }
}
```

- `encryptedCredentials` 为可选字段；未勾选「包含凭据」时省略。
- 导入支持：
  - 校验预览（返回生词数、术语数、角色数、设置项数及 `hasEncryptedCredentials`）；
  - 模式选择：`merge`（默认，按 `(updatedAt, rev, originDevice)` LWW 合并）或 `overwrite`（清空替换）；
  - 含加密凭据时可填口令解密并重加密落盘本机 `safeStorage`，或勾选跳过凭据仅导入业务数据；
  - 导入前自动备份 `vocab.db` + `config.json` 为 `.bak-<timestamp>`，事务失败自动回滚。
