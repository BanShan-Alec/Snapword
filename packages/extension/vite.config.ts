import { crx } from '@crxjs/vite-plugin';
import { defineConfig } from 'vite';
import manifest from './src/manifest.json';

export default defineConfig({
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
  },
  plugins: [
    crx({
      manifest,
      contentScripts: { standaloneFiles: ['src/content/content-script.ts'] },
    }),
  ],
});
