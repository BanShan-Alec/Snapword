import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';

const isDev = process.env.MODE === 'development';
const pkgPath = path.resolve(import.meta.dirname, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const runtimeDependencies = Object.keys(pkg.dependencies ?? {});

export default defineConfig({
  // 与 packages/capture-service/vite.config.ts 保持同一套构建默认值（node24 / CJS 单一产物）
  build: {
    ssr: true,
    sourcemap: isDev ? 'inline' : 'hidden',
    minify: isDev ? false : 'oxc',
    outDir: 'dist',
    assetsDir: '.',
    target: 'node24',
    lib: {
      entry: 'src/index.ts',
      formats: ['cjs'],
    },
    rolldownOptions: {
      // node-llama-cpp 必须保持 external，运行时经动态 ESM import 从 node_modules 加载并保留目录结构
      external: ['electron', 'node-llama-cpp', ...runtimeDependencies],
      output: {
        entryFileNames: 'index.cjs',
        format: 'cjs',
      },
    },
    emptyOutDir: true,
    reportCompressedSize: false,
  },
  ssr: {
    noExternal: true,
  },
});
