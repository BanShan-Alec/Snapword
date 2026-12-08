import { createMainViteConfig } from './vite.shared.config.ts';

/**
 * 取词子进程（utilityProcess）独立构建入口。
 *
 * 主进程有两份运行时产物：`index.cjs`（Electron 主进程）与 `capture-service.cjs`
 * （取词 utilityProcess）。两者都用到 zod 与 `@app/shared` 契约模块。若用单次多入口
 * 构建，rolldown 会把共享模块折进第一个入口 `index` chunk，让 `capture-service.cjs`
 * 反向 `require('./index.cjs')`，从而在取词子进程里跑起主进程 bootstrap 并崩溃。
 * 因此拆成两次单入口构建，各自自包含（见 vite.shared.config.ts 的 createMainViteConfig）。
 *
 * 构建顺序统一为「先清理 dist（cleanMainDist）→ 逐入口追加」；两份产物写同一 dist，
 * 本配置以 emptyOutDir=false（工厂默认）追加，不清理。取词子进程无需 Sentry 上传，故 sentry=false。
 */
export default createMainViteConfig({
  entry: { name: 'capture-service', file: 'src/capture/capture-service.ts' },
  sentry: false,
});
