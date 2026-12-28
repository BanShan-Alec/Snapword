import path from 'node:path';
import { defineConfig } from 'vitest/config';
import { REPO_ROOT } from './build/lib/repo-paths.ts';

const isBenchmark = process.env.BENCHMARK === 'true';

export default defineConfig({
  root: REPO_ROOT,
  tsconfig: path.join(REPO_ROOT, 'tsconfig.json'),
  // 别名真源：packages/tsconfig/base.json（Vite 8 原生 tsconfigPaths）
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    environment: 'node',
    globals: true,
    include: isBenchmark
      ? ['packages/main/tests/benchmark/**/*.test.ts']
      : [
          'packages/**/tests/unit/**/*.test.ts',
          'packages/**/tests/**/*.test.ts',
          'packages/**/test/**/*.test.ts',
          'build/tests/**/*.test.ts',
        ],
    exclude: isBenchmark
      ? ['**/node_modules/**', '**/dist/**']
      : [
          '**/node_modules/**',
          '**/dist/**',
          'packages/main/tests/benchmark/**',
          'packages/pr-review/**',
        ],
  },
});
