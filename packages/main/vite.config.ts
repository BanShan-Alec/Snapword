import fs from 'node:fs';
import path from 'node:path';
import { sentryVitePlugin } from '@sentry/vite-plugin';
import { defineConfig } from 'vite';
import { APP_DISPLAY, APP_IDENTITY } from '../../build/lib/app-identity.ts';
import { ensureRepoEnv } from '../../build/lib/env.ts';
import { REPO_ROOT } from '../../build/lib/repo-paths.ts';
import { getSentryBuildOptions } from '../../build/lib/sentry-options.ts';
import { RUNTIME_ENV_KEYS, type RuntimeEnvKey } from '../shared/src/constants/env.ts';

ensureRepoEnv('production');
const rootDir = REPO_ROOT;
const sentryOptions = getSentryBuildOptions();
const isDev = process.env.MODE === 'development';

// 仅打包带 EL_ 前缀的运行时白名单默认值，入口启动时内存回填至 process.env
const bundledRuntimeEnv = RUNTIME_ENV_KEYS.reduce(
  (acc, key) => {
    acc[key] = process.env[key] ?? '';
    return acc;
  },
  {} as Record<RuntimeEnvKey, string>,
);

const pkgPath = path.resolve(import.meta.dirname, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const runtimeDependencies = Object.keys(pkg.dependencies ?? {});

/**
 * 主进程单入口构建（Electron 主进程 `dist/index.cjs`）。
 *
 * 取词子进程不在本构建里：它是独立包 `@app/capture-service` 的唯一产物，主进程只在
 * 运行时按包名解析路径并 fork（见 `capture-supervisor.module.ts`）。两份构建互不共享
 * 构建图，因此不存在「共享模块被折进先构建的那个入口、令子进程入口反向 require
 * 主进程 bootstrap」的耦合。
 */
export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(sentryOptions.appVersion),
    __RELEASE_NAME__: JSON.stringify(sentryOptions.releaseName),
    __GITHUB_OWNER__: JSON.stringify(APP_IDENTITY.repositoryOwner),
    __GITHUB_REPO__: JSON.stringify(APP_IDENTITY.repositoryName),
    // 展示元数据随 AppRuntimeEnv 快照透传渲染层「关于」区（类型见 @app/shared/types/env）
    __APP_DISPLAY__: JSON.stringify(APP_DISPLAY),
    // 仅注入主进程 bundle：用于判定可执行文件是否落在构建时的仓库目录内（免安装副本识别）
    __BUILD_REPO_ROOT__: JSON.stringify(rootDir),
    __BUNDLED_RUNTIME_ENV__: JSON.stringify(bundledRuntimeEnv),
  },
  plugins: [
    sentryVitePlugin({
      org: sentryOptions.sentryOrg,
      project: sentryOptions.sentryProject,
      authToken: sentryOptions.sentryAuthToken,
      telemetry: false,
      disable: !sentryOptions.sentryAuthToken,
      release: {
        name: sentryOptions.releaseName,
      },
      sourcemaps: {
        filesToDeleteAfterUpload: ['dist/**/*.map'],
      },
    }),
  ],
  build: {
    // 与 packages/preload/vite.config.ts 保持同一套构建默认值，改动时两边同步
    ssr: true,
    sourcemap: isDev ? 'inline' : 'hidden',
    minify: isDev ? false : 'oxc',
    outDir: 'dist',
    assetsDir: '.',
    target: 'node24',
    lib: {
      entry: { index: 'src/index.ts' },
      formats: ['cjs'],
    },
    rolldownOptions: {
      // 自动从 package.json 的 dependencies 提取运行时依赖设为 external（外加 electron）
      // 需要内联打进 bundle 的纯 JS 依赖（如 electron-log、zod）装在 devDependencies
      // `@app/capture-service` 由运行时 require.resolve 定位，必须保持 external
      external: ['electron', ...runtimeDependencies],
      output: {
        entryFileNames: '[name].cjs',
        format: 'cjs',
      },
    },
    emptyOutDir: true,
    reportCompressedSize: false,
  },
  ssr: {
    // 除 external 列表外全部内联；electron-log 通过此策略进入 bundle
    noExternal: true,
  },
});
