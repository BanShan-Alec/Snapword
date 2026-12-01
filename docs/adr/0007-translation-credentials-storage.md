# ADR-0007 — 翻译凭据的存储与配置来源

- 状态：Accepted（2026-12-01）
- 关联：issue #25 / #35；术语见 `GLOSSARY.md`（翻译引擎 / 翻译接口 / 模型名 / API Key）

## 背景（Context）

issue #35 要求设置页提供「翻译接口」分组（含连通测试）。`GLOSSARY.md` 已把「翻译接口 / 模型名 / API Key」定义为**用户配置**，但当前实现里它们只从环境变量（`SNAPWORD_API_KEY / SNAPWORD_API_BASE_URL / SNAPWORD_API_MODEL`）在 `TranslationService` 构造时读取一次，界面不可编辑、也不持久化。环境变量的定位是**仅调试用**。

API Key 是机密：不能明文落盘、不应回传渲染进程。

## 决策（Decision）

1. **非机密配置**（`apiBaseUrl`、`apiModel`）作为普通设置存进现有 `electron-store` 的 `userData/config.json`（`AppConfig` 新增字段，默认空串表示“走内置默认”）。
2. **API Key** 走 **Electron `safeStorage`**（Windows 下即 **DPAPI**，按当前 OS 用户加密）：
   - 用户在主进程 `safeStorage.encryptStringAsync(plain)` 得到密文，`base64` 后存进 `AppConfig.apiKeyCipher`；
   - **明文永不落盘、永不回传渲染进程**；渲染层只知道“是否已配置”（`apiKeyCipher` 非空）。
   - 使用 `safeStorage` 加解密（Electron 45 下同步 `encryptString/decryptString` 仍可用；升级到 Electron 46 前迁移到异步 `encryptStringAsync/decryptStringAsync`）。
   - `safeStorage` 不可用（非 Windows 或未就绪）时拒绝持久化并提示，不退化明文。
3. **优先级**：`环境变量（若设置，用于调试）> 用户配置 > 内置默认`。
4. **生效时机**：`TranslationService` 在**每次请求时解析生效凭据**（env ?? config ?? default），而非构造时定死；保存配置后无需重启即生效。
5. **连通测试**：复用现有翻译管线发一条极短样本（如英文词 `test`），返回 `ok / 延迟 / 错误`，**不写入会话历史**；可用表单当前值（未保存）先测后存。
6. **重置语义**：设置页「恢复默认值」一并清空 API Key；另提供「清除 Key」。

## 后果（Consequences）

- 与主流桌面应用一致（VS Code 1.80 起 SecretStorage 由 keytar 改为 Electron safeStorage；Element 桌面端亦用 `safeStorage.encryptString(...).toString('base64')`）。
- 安全边界：`safeStorage` 防“其他 OS 用户 / 离线拷盘”，但**同一用户进程仍可解密**——对本地翻译 Key 可接受，UI 需如实说明；不夸大。
- `config.json` 含密文字段（`apiKeyCipher`），渲染进程可见但无法解密；仅用于“已配置”判断。
- 需改：`@app/shared` 配置 schema、主进程新增 secret 服务与配置/翻译服务凭据解析、新增 `config:set-api-key`/`config:clear-api-key`/`translation:test-connection` 通道、preload、`ElectronApi`、设置页「翻译接口」分组与 i18n。
- 不做：不改变翻译引擎的请求/提示词逻辑与数据模型；不改采集管线。
