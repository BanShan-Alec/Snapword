import { defineConfig } from '@playwright/test';

/**
 * Playwright E2E Configuration for Electron
 *
 * 配置与产物都收在 e2e/：testDir 默认即配置所在目录；`outputDir` 与 html reporter 的
 * `outputFolder` 也是相对**配置目录**解析（`pathResolve(configDir, ...)` 与
 * `resolveReporterOutputPath('playwright-report', configDir, ...)`），所以这里无需
 * `__dirname` / `import.meta` 之类的位置推导代码。
 */
export default defineConfig({
  timeout: 45000,
  expect: {
    timeout: 10000,
  },
  fullyParallel: false,
  workers: 1, // Electron E2E must run sequentially to avoid display/process lock conflicts
  reporter: [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]],
  outputDir: 'test-results',
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
});
