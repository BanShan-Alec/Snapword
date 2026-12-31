import { defineConfig } from '@playwright/test';

/**
 * Playwright E2E Configuration for Electron
 *
 * 目录约定（均在 e2e/ 下）：
 * - `tests/`：用例源码（`*.spec.ts`）
 * - `helpers/`：启动器与 Worker 夹具
 * - `artifacts/`：全部生成物（`report/` HTML 报告 + `results/` trace / 截图），已 gitignore
 *
 * `outputDir` 与 html reporter 的 `outputFolder` 相对**配置目录**解析
 * （`pathResolve(configDir, ...)` 与 `resolveReporterOutputPath('artifacts/report', configDir, ...)`），
 * 所以这里无需 `__dirname` / `import.meta` 之类的位置推导代码。
 */
export default defineConfig({
  testDir: './tests',
  timeout: 45000,
  expect: {
    timeout: 10000,
  },
  fullyParallel: false,
  workers: 1, // Electron E2E must run sequentially to avoid display/process lock conflicts
  reporter: [['list'], ['html', { outputFolder: 'artifacts/report', open: 'never' }]],
  outputDir: 'artifacts/results',
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
});
