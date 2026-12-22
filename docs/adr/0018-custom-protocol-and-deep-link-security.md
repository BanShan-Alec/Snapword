# ADR-0018：自定义协议 `snapword://` 与深链安全边界

- 状态：已接受
- 日期：2026-12-22
- 相关：[ADR-0005](0005-preload-sticky-action-replay.md)、[ADR-0008](0008-doc-authority-chain.md)、[ADR-0014](0014-extension-and-page-translation.md)、[docs/contracts/extension-bridge.md](../contracts/extension-bridge.md)、Spec #153、Ticket #154 / #155 / #156（注：`ADR-0017` 编号预留给 #157 端侧模型调研）

## 背景

Snapword 桌面端此前未注册任何操作系统级自定义协议，外部应用、快捷启动器、网页链接与浏览器扩展均无法主动唤起或直达桌面端功能。在网页翻译场景下，按 B-13 桥接契约规定，薄桥接二进制在桌面端未运行时必须返回 `BRIDGE_APP_NOT_RUNNING` 并立即退出、严禁自行拉起 Electron，导致用户需要手动切换窗口启动桌面端。

同时，自定义协议暴露给任意网页与第三方程序，属于不可信外部输入面，必须在落地前明确命名空间、防静默扣费、注册隔离与隐私脱敏边界。

## 决策

1. **统一路由命名空间与行为**：
   - 协议 scheme 固定为 `snapword`（构建期元数据名称沿用 `APP_IDENTITY.productName`，即 `Snapword`）。
   - 所有合法与兜底协议调用统一执行「唤起并聚焦主窗口」，不做后台静默进托盘路由（如 `snapword://wake`）或直接拉起翻译卡片窗口。
   - 开放四类白名单路由：
     - `snapword://` / `snapword://open`：仅唤起并聚焦主窗口（已由 #154 落地）；
     - `snapword://translate?text=...`：切至翻译页并仅填充文本、聚焦输入框（已由 #155 落地）；
     - `snapword://vocabulary`：切至生词本页（已由 #155 落地）；
     - `snapword://settings[?section=<白名单分组>]`：切至设置页及白名单内指定分组（已由 #155 落地）。
   - 未知路径或畸形 `snapword://` URL 一律安全降级为仅唤起并聚焦主窗口，不弹报错框；非法 `section` 自动回落设置页默认分组。

2. **「只填不译」零静默扣费原则**：
   - `snapword://translate?text=...` 严禁自动触发模型请求或调用翻译协调器，仅负责将文本填充到主窗口翻译输入框并聚焦，避免恶意网页未经用户确认静默消耗模型额度。
   - 文本参数受全仓统一的单次可翻译字符硬上限保护（已接入 `MAX_TRANSLATABLE_CHARS`），不开放任何带配置写入、备份导入导出或密钥操作副作用的协议路由。
   - 既有外链白名单与 `http:` / `https:` 协议闸门（`packages/main/src/modules/security/external-urls.ts`）保持原样，不因引入 `snapword://` 放宽。

3. **构建期声明 + 打包态运行期双注册策略**：
   - 构建期：`build/electron-builder.ts` 顶层声明 `protocols: [{ name: 'Snapword', schemes: ['snapword'] }]`，覆盖 Windows NSIS 安装包与 macOS `Info.plist`。
   - 运行期：主进程仅在 `app.isPackaged === true` 时幂等调用 `app.setAsDefaultProtocolClient('snapword')`，覆盖 Windows 便携版及应用目录移动后的自愈。
   - 注册失败（返回 `false` 或抛错）仅记录英文 warn 诊断日志，绝不阻塞应用启动。

4. **开发态隔离**：
   - 非打包开发态默认跳过系统协议注册，防止本地调试覆盖开发者本机已安装的正式版协议关联。
   - 仅当显式设置环境变量 `SNAPWORD_REGISTER_DEV_PROTOCOL=1` 时才允许开发态注册，并遵循 Electron 开发态传参规范：在 `process.defaultApp && process.argv.length >= 2` 时传入 `process.execPath` 与 `[path.resolve(process.argv[1])]`。

5. **跨平台入站收敛与隐私脱敏日志**：
   - 统一收敛 Windows/Linux 冷启动命令行参数（`process.argv`）、热启动 `second-instance` 参数，以及 macOS `open-url` 事件（在 `app.whenReady()` 前挂载并缓冲早到事件，就绪后冲刷分发；调用 `event.preventDefault()`）。
   - 主进程与 `HomeWindowModule` 的既有 `second-instance` 再激活逻辑协同：包含 `snapword://` 参数的 `second-instance` 由自定义协议模块独占聚焦/分发，避免重复唤起或竞态。
   - 所有协议解析、分发与异常日志遵循纯英文落盘规范，**严禁**记录 `text` 等查询参数原文、未知路径原文、完整畸形 URL 字符串或可能含 `input` 原文的 `URL` 解析异常对象；仅记录脱敏后的原因枚举、长度或布尔标记（如 `reason`、`hasQuery`、`length`）。

## 后果

- 已通过 #154 建立打包配置、运行期注册隔离、跨平台入站收敛、`open` 路由与安全兜底，以及本 ADR 和模块化单测。
- 已通过 #155 在同一协议模块内扩展 `translate` / `vocabulary` / `settings` 路由解析，并通过 `@app/shared` 与 Preload 粘性通道（[ADR-0005](0005-preload-sticky-action-replay.md)）完成冷启动零丢失派发。
- 已通过 #156 在 `@app/extension` 实现用户显式点击触发的 `snapword://open` 唤起与 30 秒冷启动轮询等待，并同步回写 `B-13` 扩展桥接契约；薄桥接二进制依然严禁自行拉起 Electron。
- 开发者在本地联调深链时需显式开启 `SNAPWORD_REGISTER_DEV_PROTOCOL=1`，常规开发不会破坏本机正式版关联。

## 备选方案

- **由薄桥接二进制或包装脚本直接拉起 Electron**：与 B-13 契约冲突，且引入进程生命周期与权限风险，已否决。
- **开发态默认也注册 `snapword://`**：会导致本地运行源码时反复抢注正式版注册表指向临时开发目录，已否决。
- **允许 `snapword://translate?text=...` 自动发起翻译**：任何外部网页均可通过跳转或链接静默消耗用户 API 额度，违背安全底线，已否决。
- **在失败日志中打印完整畸形 URL 便于排障**：畸形 URL 仍可能携带查询参数中的隐私文本或凭据，且 Node `URL` 异常对象可能附带 `input` 原文，故仅允许记录脱敏元数据。
