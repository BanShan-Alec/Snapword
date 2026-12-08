# ADR-0007 — 翻译凭据的存储与配置来源

- 状态：Accepted（2026-12-01；由 [ADR-0011](0011-provider-pool-and-zero-tuning-model-config.md) 演进：凭据从双槽扩展为多服务商 `providerKeysEncrypted` 映射，模型配置单归口 `config.json` 不进 `vocab.db`，且备份包彻底移除加密凭据/迁移口令导出）
- 关联：issue #25 / #35；术语见 `GLOSSARY.md`（翻译引擎 / 翻译接口 / 模型名 / API Key）

## 背景（Context）

issue #35 要求设置页提供「翻译接口」分组（含连通测试）。`GLOSSARY.md` 已把「翻译接口 / 模型名 / API Key」定义为**用户配置**，但当前实现里它们只从环境变量（`SNAPWORD_API_KEY / SNAPWORD_API_BASE_URL / SNAPWORD_API_MODEL`）在 `TranslationService` 构造时读取一次，界面不可编辑、也不持久化。环境变量的定位是**仅调试用**。

API Key 是机密：不能明文落盘、不应回传渲染进程。

## 决策（Decision）

1. **非机密配置**（`apiBaseUrl`、`apiModel`、`judgeProvider`、`judgeBaseUrl`、`judgeModel` 等）作为普通设置存进 `userData/config.json`（其中可同步偏好同时双向同步至 `vocab.db` `setting` 表，默认空串表示“走环境变量或内置默认”）。
2. **API Key 与设备机密**走 **Electron `safeStorage`**（Windows 下即 **DPAPI**，按当前 OS 用户加密）并隔离存储在独立的 `userData/secrets.json`（`SecretStorageService`）：
   - 主进程通过 `safeStorage.encryptString(plain)`（Electron 46 升级前迁移异步接口）将主翻译模型与阶段 2 决策模型密钥分别存为 `apiKeyEncrypted` / `judgeKeyEncrypted`；
   - **明文与密文均永不回传渲染进程**；渲染层仅经 `AppConfig.apiKeyStatus` / `judgeKeyStatus` 感知脱敏状态 `{ configured, masked, source: 'saved' | 'env' | 'unset' }`，主进程通过 `config:update` 的单向写入字段 `apiKey` / `judgeApiKey` 接收更新并对其日志严格脱敏。
   - `safeStorage` 不可用（非 Windows 或未就绪）时拒绝持久化并抛出 `SECURE_STORAGE_UNAVAILABLE`，绝不退化明文。
3. **优先级**：`环境变量（SNAPWORD_* / OPENAI_API_KEY，若设置）> 用户配置（设置页加密保存）> 内置默认`。
4. **生效时机**：`TranslationService` 通过 `resolveRuntimeConfig()` 在**每次请求时按次解析生效凭据**（避免并发刷新竞态），保存配置后无需重启即生效。
5. **连通测试**：经 `config:test-connection`（`target: 'primary' | 'judge'`）分别检测 OpenAI 兼容端点（`max_tokens=1, stream=false`）或 TypeSafe AI（`GET /v1/models`），返回 `ok / 延迟 / 错误`，**不写入会话历史**；支持携带未保存表单草稿先测后存。
6. **重置语义**：设置页「恢复默认值」一并清空 `secrets.json` 中已保存的 API Key（保留 `deviceId` 与 `settingMigrated`）；表单亦提供「清除已存密钥」。

## 后果（Consequences）

- 与主流桌面应用一致（VS Code 1.80 起 SecretStorage 由 keytar 改为 Electron safeStorage；Element 桌面端亦用 `safeStorage.encryptString(...).toString('base64')`）。
- 安全边界：`safeStorage` 防“其他 OS 用户 / 离线拷盘”，但**同一用户进程仍可解密**——对本地翻译 Key 可接受，UI 如实说明；不夸大。
- `config.json` 与 `secrets.json` 职责隔离：渲染进程不接触任何密钥密文，且 `BackupService` 可基于 `SecretStorageService` 配合迁移口令（`scrypt + AES-256-GCM`）安全导出/导入凭据。
- 涉及文件：`@app/shared` 配置 schema（`apiKeyStatus` / `judgeKeyStatus` / `testConnectionInputSchema`）、主进程 `SecretStorageService` / `ConfigService` / `TranslationService`、`config:test-connection` 通道、preload、`ElectronApi`、设置页 `ModelConfigCard` 与 i18n。
- 不做：不改变翻译引擎提示词协议；`dotShowLogo` / `dotInverted` / `hotkey` / `autoLaunch` 仅存本地 `config.json`，不进入 `vocab.db` 跨端同步。
