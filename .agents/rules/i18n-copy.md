# 国际化文案与英译规范 (i18n Copy Specification)

新增、修改 UI 中文源文案或补译 `packages/renderer/src/locales/en-US/messages.po` 时，必须先阅读并遵守本规范。本文独立于任何外部文档站存放，是 Snapword 全仓 UI 中文源文案与英译的执行规范。

核心原则：**Useful / Concise / Human / Clear**（有用、短、像人话、说得清）。桌面端按钮、导航与卡片标题多为窄槽位，英文通常比中文长 1.5–2.5 倍，因此 **Concise 是硬约束**。

## 1. 核心规则（R1–R11）

| #   | 规则                       | 判定方法                                                                                                             |
| --- | -------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| R1  | 短语优先                   | 按钮/标签 ≤3 词，卡片标题 ≤5 词，说明句 ≤12 词                                                                       |
| R2  | 动词开头                   | 按钮用动词短语（`Check for updates`），不用名词化（`Perform a check`）                                               |
| R3  | 删冗余                     | 去掉 `please` / `successfully` / `currently` / `just` / `simply` / `your`；标题不重复上下文                          |
| R4  | 术语固定                   | `IPC`、`main process`、`renderer`、`preload`、`updater`、`tray`、`contract`；专名（Electron、Zod、V8、Sentry）保原样 |
| R5  | Sentence case              | 首词大写，专名与缩写按 R4；短标签无句号，整句有句号                                                                  |
| R6  | 复数走 ICU                 | 不写 `(s)`，用 `plural` 宏                                                                                           |
| R7  | 不拼接                     | 译文不与动态值用 `+` 拼接；占位符优先使用具名变量（如 `{path}`），避免裸拼成员表达式                                 |
| R8  | 单位紧凑                   | `12 min` / `5 MB`；完整句子中写全称                                                                                  |
| R9  | 可省略中文括号里的实现名词 | `(ConfigStore)`、`(Theme)` 在英文里可删；中文源不动                                                                  |
| R10 | 平台中立                   | 不写 `Explorer` / `Finder`，统一 `Show in folder`                                                                    |
| R11 | 不译清单                   | 产品名、协议名、代码标识符、文件路径、单位缩写、VID/PID 原样保留                                                     |

## 2. 长度预算（自检目标值）

| 槽位               | 上限    |
| ------------------ | ------- |
| 按钮 / 标签 / 导航 | 20 字符 |
| 卡片标题           | 28 字符 |
| 卡片副标题         | 55 字符 |
| 状态标签           | 18 字符 |
| Toast / 错误行     | 80 字符 |

## 3. 固定术语表

| 中文              | English        |
| ----------------- | -------------- |
| 主进程            | main process   |
| 渲染进程 / 渲染端 | renderer       |
| 预加载            | preload        |
| 托盘              | tray           |
| 更新器            | updater        |
| 契约              | contract       |
| 类型安全          | type-safe      |
| 校验              | validation     |
| 落盘              | write to disk  |
| 轮转              | rotation       |
| 定位              | show in folder |
| 看板              | dashboard      |
| 调用链路          | call chain     |
| 偏好设置          | preferences    |

## 4. 典型对照（Before / After）

下表为演示 R1–R10 改写手法的教学语料，不要求与当前 `messages.po` 的 msgid / msgstr 逐字一致；业务文案删改不影响示例效力。

| 中文源（不动）                                        | ❌ 避免                                                                               | ✅ 推荐                                                              |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| 应用偏好设置 (ConfigStore)                            | Preferences (ConfigStore)                                                             | Preferences                                                          |
| 进程间通信 (IPC Ping)                                 | Inter-Process Communication (IPC Ping)                                                | IPC ping                                                             |
| 检查最新版本与下载安装                                | Check latest version, download and install                                            | Check, download, and install                                         |
| 当前安装的应用已包含所有最新功能与安全更新。          | The currently installed app includes all the latest features and security updates.    | You're on the latest version.                                        |
| 正在与更新服务器建立连接，请稍候...                   | Connecting to update server, please wait...                                           | Connecting to the update server…                                     |
| 无法读取部分 USB 设备描述符，请检查设备连接或系统权限 | Failed to read USB device descriptors. Please check device connection or permissions. | Couldn't read some USB devices. Check the connection or permissions. |
| 在资源管理器中定位                                    | Reveal in Explorer                                                                    | Show in folder                                                       |
| 检查更新                                              | Check for Updates                                                                     | Check for updates                                                    |
| 恢复默认值                                            | Restore Defaults                                                                      | Restore defaults                                                     |

## 5. 补译自检清单与命令

每次补译 `en-US/messages.po` 后、提交前逐项核对：

1. 译文能不能再短一个词？是否符合 §2 长度预算（尤其按钮 ≤20、卡片标题 ≤28 字符）？
2. 有没有 `please` / `successfully` / `currently` / `just` / `simply` / `your` 或中文残留？
3. 术语和大小写是否与 §3 术语表及 Sentence case 一致？
4. 短标签是否去掉了句号，完整句子是否保留了句号？
5. 是否跑完 `pnpm i18n:extract` ➔ 补译 ➔ `pnpm i18n:check`（缺译/空译由 CI 阻断；文案质量与长度预算靠本清单自检与评审把关）？
