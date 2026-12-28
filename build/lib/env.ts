import { loadEnv } from 'vite';
import { REPO_ROOT } from './repo-paths';

const loadedRepoEnvKeys = new Set<string>();

export interface EnsureRepoEnvOptions {
  /** 覆盖仓库根：仅单元测试注入临时目录用，默认取 REPO_ROOT */
  rootDir?: string;
}

/**
 * 幂等加载仓库根 .env / .env.[mode] 到 process.env。
 *
 * 规则：
 * - 外部注入（Shell / CI / cross-env）始终优先：仅当 process.env[key] === undefined 时回填
 * - 按 `${rootDir}::${mode}` 在进程内幂等缓存，避免构建链与 Vite 配置多次重复读盘
 * - 不返回仓库根：仓库根单一来源是 `repo-paths.ts` 的 `REPO_ROOT` 常量
 */
export function ensureRepoEnv(
  defaultMode = 'production',
  options: EnsureRepoEnvOptions = {},
): void {
  const rootDir = options.rootDir ?? REPO_ROOT;
  const mode = process.env.MODE || defaultMode;
  const cacheKey = `${rootDir}::${mode}`;

  if (loadedRepoEnvKeys.has(cacheKey)) {
    return;
  }

  const values = loadEnv(mode, rootDir, '');
  for (const [key, value] of Object.entries(values)) {
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }

  loadedRepoEnvKeys.add(cacheKey);
}

/**
 * 仅用于单元测试清理进程内缓存，生产代码禁止调用
 */
export function resetRepoEnvCacheForTest(): void {
  loadedRepoEnvKeys.clear();
}
