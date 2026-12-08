import { defineConfig } from 'vite';

const isDev = process.env.MODE === 'development';

export default defineConfig({
  // 与 packages/main/vite.config.ts 保持同一套构建默认值（node24 / CJS 产物），改动时同步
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
      // node: 内置模块由 SSR 构建自动外置，仅需在此声明不打包的额外模块
      external: ['electron'],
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
