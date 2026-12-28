# Electron 调试工具路由与操作约束

在本地开发、排查与验收 Electron 应用时，禁止凭直觉混用浏览器与桌面工具，必须按「控制层级 + 运行态 + 分级护栏」路由执行。

## 1. 三层调试工具路由矩阵

| 调试目标与运行态                                                                    | 首选工具                        | 连接 / 启动前提                                                | 触达范围与定位                                            |
| :---------------------------------------------------------------------------------- | :------------------------------ | :------------------------------------------------------------- | :-------------------------------------------------------- |
| `pnpm dev` / `preview` 渲染层排错（Console、Network、DOM、样式、Performance Trace） | `chrome-devtools-mcp`           | `.env` 启用 `DEV_RENDERER_CDP_PORT=9222`                       | 仅限 Chromium WebContents；支持实时交互式诊断             |
| 需热复现多步前端交互且复用脚本定位器（不重启 `pnpm dev`）                           | `Playwright (connectOverCDP)`   | 附着 `http://127.0.0.1:9222`                                   | 仅限渲染层 `Page`；**无法**访问主进程 `electronApp`       |
| 跨重启恢复、主进程 `dialog`/`shell` 打桩、可重复回归测试                            | `Playwright (_electron.launch)` | 走 `pnpm test:e2e` 与 `launchElectronApp()`                    | 同时接管主进程与渲染层，隔离 `userDataDir` 与 `MODE=test` |
| 系统托盘、Win32 原生圆点窗口、未 Mock 原生弹窗、原生拖拽/多屏、或无端口打包产物     | `cua-driver-mcp`                | 仅在目标在 WebContents 之外或已执行 `pnpm build:unpack` 时启用 | 真实桌面视觉 + 键鼠黑盒操作                               |
| 主进程 `.ts` 源码单步断点调试                                                       | IDE Node Debugger               | 取消 `.env` 中 `DEV_MAIN_INSPECT_PORT=9229` 注释               | 上述三类工具均无法直接断点主进程源码                      |

> **Snapword 特有运行态边界**：
> 1. **Win32 原生透明圆点窗口（`packages/capture-service/native/dot-window`）无 Chromium WebContents**：无法通过 `:9222`、`chrome-devtools-mcp` 或 Playwright `Page` 探测/定位，可视化与点击验收必须路由至 `cua-driver-mcp`。
> 2. **`capture` 取词守护进程（`utilityProcess`）独立于渲染层**：不在 `:9222` 调试端口触达范围内；排障以主进程/取词服务落盘日志、Mock/真实集成单测及独立 Node Inspector 为准。

## 2. 启动前与连接前强制核验

1. **先判运行态再选通道**：确认当前目标进程是 `pnpm dev`（带 `9222` 端口）、`pnpm test:e2e`（独立测试实例）还是 `pnpm build:unpack`（无 CDP 端口的生产解包产物）。
2. **避免 `9222` 端口与单实例锁冲突**：同一时间仅保留一个外部 CDP 控制端连接 `127.0.0.1:9222`（勿在开着 `chrome://inspect` 时同时让 MCP 抢占同一页签）；`pnpm dev` 与打包常驻托盘共享单实例锁，启动前需留意预检提示。
3. **自拉起 Electron 必须剥离宿主变量**：通过 Playwright `_electron.launch` 启动时，沿用 `e2e/helpers/electron.ts` 中的 `launchElectronApp()`（其会清理宿主继承的 `ELECTRON_RUN_AS_NODE` 并分配临时 `--user-data-dir`）。

## 3. 分级操作护栏与禁止事项

### 协议工具优先，先读后写（`chrome-devtools-mcp` / `Playwright`）

- 排查渲染层缺陷时，**先调用只读探针**（读取 Console、Network、DOM/A11y 快照或 Performance Trace），确认根因后再按需触发点击或输入。
- 在 `connectOverCDP(:9222)` 或 `chrome-devtools-mcp` 附着开发态窗口期间，禁止未经说明篡改本地持久化配置或用户数据。

### `cua-driver-mcp` 桌面安全边界（分级放行）

- **准入条件**：仅当交互发生在 Chromium WebContents 之外（托盘、Win32 原生圆点窗口、原生对话框、系统通知、打包产物冒烟）时允许启用；严禁用视觉截图替代 DOM/Console 排查普通页面问题。
- **窗口边界**：每次发送鼠标或键盘动作前，必须先截图确认目标 Electron 窗口置前、完整可见且无无关敏感窗口遮挡；**严禁点击、拖拽或输入目标 Electron 应用以外的桌面区域**。
- **高危暂停**：涉及系统设置变更、安装/卸载程序、跨应用文件修改或权限弹窗时，必须立即停止并向用户请求确认。

### 通用禁区

- 禁止将临时调试用 `--remote-debugging-port` 写入正式打包脚本或构建产物（`build/electron-builder.ts`）。
- 禁止用 `connectOverCDP(:9222)` 编写正式 E2E 回归用例；正式用例统一落盘至 `e2e/tests/*.spec.ts`。
