import fs from 'node:fs';
import path from 'node:path';
import { sentryVitePlugin } from '@sentry/vite-plugin';
import { defineConfig } from 'vite';
import { APP_IDENTITY } from '../../build/lib/app-identity.ts';
import { ensureRepoEnv } from '../../build/lib/env.ts';
import { getSentryBuildOptions } from '../../build/lib/sentry-options.ts';
import { RUNTIME_ENV_KEYS, type RuntimeEnvKey } from '../shared/src/constants/env.ts';

const rootDir = ensureRepoEnv(__dirname, 'production');
const sentryOptions = getSentryBuildOptions(__dirname);
const isDev = process.env.MODE === 'development';

// 仅打包带 EL_ 前缀的运行时白名单默认值，入口启动时内存回填至 process.env
const bundledRuntimeEnv = RUNTIME_ENV_KEYS.reduce(
  (acc, key) => {
    acc[key] = process.env[key] ?? '';
    return acc;
  },
  {} as Record<RuntimeEnvKey, string>,
);

const pkgPath = path.resolve(__dirname, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const runtimeDependencies = Object.keys(pkg.dependencies ?? {});

/**
 * 主进程构建共用的基础配置工厂（供 vite.config.ts / vite.capture.config.ts 复用）。
 *
 * 为什么按「每个入口一次构建」而不是多入口一次构建：`index`（Electron 主进程）与
 * `capture-service`（utilityProcess 取词子进程）共享 zod / `@app/shared` 契约模块。
 * rolldown 多入口构建会把共享模块及其运行时 helper 折进第一个入口（index）的 chunk，
 * 导致 `capture-service.cjs` 反向 `require('./index.cjs')`——于是取词子进程在
 * utilityProcess 里执行整段主进程 bootstrap（app.whenReady、UpdaterService 等）而崩溃。
 * 拆成独立单入口构建后，每个入口各自自包含、互不 import，从根本上消除该耦合。
 *
 * 清空职责：工厂默认 `emptyOutDir: false`，即每次构建只「追加」产物、不清理目录。
 * 调用方须在整轮构建前显式清理一次 `dist/`（见 `cleanMainDist`），保证「先清空、
 * 再逐入口追加」这一单一心智，避免多入口各自清空互相覆盖、或漏清留下旧产物。
 */
export function createMainViteConfig(options: {
  /** 单入口：entry 名（决定产物文件名 `<name>.cjs`）与源文件 */
  entry: { name: string; file: string };
  /** 是否清空 dist，默认 false（追加）；整轮构建的第一步应显式清理，而非依赖此项 */
  emptyOutDir?: boolean;
  /** 是否启用 Sentry sourcemap 上传插件，默认 true；取词子进程无需 Sentry，可传 false 避免重复上传 */
  sentry?: boolean;
}) {
  const sentryPlugin =
    options.sentry === false
      ? []
      : [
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
        ];

  return defineConfig({
    define: {
      __APP_VERSION__: JSON.stringify(sentryOptions.appVersion),
      __RELEASE_NAME__: JSON.stringify(sentryOptions.releaseName),
      __GITHUB_OWNER__: JSON.stringify(APP_IDENTITY.repositoryOwner),
      __GITHUB_REPO__: JSON.stringify(APP_IDENTITY.repositoryName),
      // 仅注入主进程 bundle：用于判定可执行文件是否落在构建时的仓库目录内（免安装副本识别）
      __BUILD_REPO_ROOT__: JSON.stringify(rootDir),
      __BUNDLED_RUNTIME_ENV__: JSON.stringify(bundledRuntimeEnv),
    },
    plugins: sentryPlugin,
    build: {
      // 与 packages/preload/vite.config.ts 保持同一套构建默认值，改动时两边同步
      ssr: true,
      sourcemap: isDev ? 'inline' : 'hidden',
      minify: isDev ? false : 'oxc',
      outDir: 'dist',
      assetsDir: '.',
      target: 'node24',
      lib: {
        entry: { [options.entry.name]: options.entry.file },
        formats: ['cjs'],
      },
      rolldownOptions: {
        // 自动从 package.json 的 dependencies 提取运行时依赖设为 external（外加 electron）
        // 需要内联打进 bundle 的纯 JS 依赖（如 electron-log、zod）装在 devDependencies
        external: ['electron', ...runtimeDependencies],
        output: {
          entryFileNames: '[name].cjs',
          format: 'cjs',
        },
      },
      emptyOutDir: options.emptyOutDir ?? false,
      reportCompressedSize: false,
    },
    ssr: {
      // 除 external 列表外全部内联；electron-log 通过此策略进入 bundle
      noExternal: true,
    },
  });
}

/**
 * 显式清空主进程 dist 目录。
 *
 * 主进程有两份产物（index.cjs / capture-service.cjs），分两次构建写入同一 dist。
 * 统一在整轮构建前清理一次，再分别构建，避免任一构建隐式清理把另一份删掉。
 */
export function cleanMainDist(dir = path.resolve(__dirname, 'dist')): void {
  fs.rmSync(dir, { recursive: true, force: true });
}
