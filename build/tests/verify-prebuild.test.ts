import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  verifyLocalLlmPackagingRules,
  verifyLocalLlmServiceBoundary,
  verifyPrebuild,
} from '../../scripts/verify-prebuild';

function createTempRepoFixture(): string {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-prebuild-llm-'));
  fs.mkdirSync(path.join(rootDir, 'packages', 'local-llm-service', 'src'), { recursive: true });
  fs.mkdirSync(path.join(rootDir, 'packages', 'main'), { recursive: true });
  fs.mkdirSync(path.join(rootDir, 'build'), { recursive: true });

  fs.writeFileSync(
    path.join(rootDir, 'packages', 'local-llm-service', 'package.json'),
    JSON.stringify(
      {
        name: '@app/local-llm-service',
        main: './dist/index.cjs',
        exports: { '.': { types: './src/index.ts', default: './dist/index.cjs' } },
        dependencies: { 'node-llama-cpp': '3.22.3' },
      },
      null,
      2,
    ),
    'utf8',
  );
  fs.writeFileSync(
    path.join(rootDir, 'packages', 'local-llm-service', 'vite.config.ts'),
    `export default { build: { lib: { entry: 'src/index.ts' }, rolldownOptions: { external: ['electron', 'node-llama-cpp'], output: { entryFileNames: 'index.cjs' } } } };\n`,
    'utf8',
  );
  fs.writeFileSync(
    path.join(rootDir, 'packages', 'local-llm-service', 'src', 'index.ts'),
    `export const ok = true;\n`,
    'utf8',
  );
  fs.writeFileSync(
    path.join(rootDir, 'packages', 'main', 'package.json'),
    JSON.stringify({
      name: '@app/main',
      dependencies: { '@app/local-llm-service': 'workspace:*' },
    }),
    'utf8',
  );
  fs.writeFileSync(
    path.join(rootDir, 'build', 'electron-builder.ts'),
    `export default {
      asarUnpack: ['**/*.node', '**/node_modules/node-llama-cpp/**', '**/node_modules/@node-llama-cpp/**'],
      electronFuses: {
        runAsNode: true,
        enableNodeOptionsEnvironmentVariable: false,
        onlyLoadAppFromAsar: true,
        enableEmbeddedAsarIntegrityValidation: true,
      },
      files: [
        ...getListOfFilesFromEachWorkspace(['main', 'preload', 'renderer', 'capture-service', 'local-llm-service']),
        '!**/node_modules/@node-llama-cpp/*-cuda-ext/**',
      ],
    };\n`,
    'utf8',
  );

  return rootDir;
}

describe('verify-prebuild · @app/local-llm-service boundary & packaging gates', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('passes boundary and packaging checks on the real workspace repository', async () => {
    const result = await verifyPrebuild();
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it('flags reverse dependency on @app/main, electron import, and escaping relative imports', () => {
    const rootDir = createTempRepoFixture();
    tempDirs.push(rootDir);

    // 1. package.json 声明 @app/main 与 electron
    fs.writeFileSync(
      path.join(rootDir, 'packages', 'local-llm-service', 'package.json'),
      JSON.stringify({
        name: '@app/local-llm-service',
        main: './dist/wrong.cjs',
        exports: { '.': { default: './dist/wrong.cjs' } },
        dependencies: { '@app/main': 'workspace:*' },
        devDependencies: { electron: '45.0.0' },
      }),
      'utf8',
    );
    // 2. 源码反向 import @app/main、electron 以及越界相对路径
    fs.writeFileSync(
      path.join(rootDir, 'packages', 'local-llm-service', 'src', 'index.ts'),
      [
        `import { app } from 'electron';`,
        `import { mainBoot } from '@app/main/index';`,
        `import { leak } from '../../main/src/index';`,
        `export { app, mainBoot, leak };`,
      ].join('\n'),
      'utf8',
    );

    const problems = verifyLocalLlmServiceBoundary(rootDir);
    expect(problems.some((p) => p.includes('@app/main'))).toBe(true);
    expect(problems.some((p) => p.includes('electron'))).toBe(true);
    expect(problems.some((p) => p.includes('越过本包边界'))).toBe(true);
    expect(problems.some((p) => p.includes('dist/index.cjs'))).toBe(true);
    expect(problems.some((p) => p.includes('node-llama-cpp'))).toBe(true);
  });

  it('flags missing *-cuda-ext exclusion, missing asarUnpack, or unlocked security fuses in electron-builder.ts', () => {
    const rootDir = createTempRepoFixture();
    tempDirs.push(rootDir);

    fs.writeFileSync(
      path.join(rootDir, 'build', 'electron-builder.ts'),
      `export default {
        asarUnpack: ['**/*.node'],
        electronFuses: {
          runAsNode: false,
          enableNodeOptionsEnvironmentVariable: true,
          onlyLoadAppFromAsar: true,
          enableEmbeddedAsarIntegrityValidation: true,
        },
        files: [
          ...getListOfFilesFromEachWorkspace(['main', 'preload', 'renderer', 'capture-service']),
        ],
      };\n`,
      'utf8',
    );

    const problems = verifyLocalLlmPackagingRules(rootDir);
    expect(problems.some((p) => p.includes('*-cuda-ext'))).toBe(true);
    expect(problems.some((p) => p.includes('@node-llama-cpp'))).toBe(true);
    expect(problems.some((p) => p.includes('local-llm-service'))).toBe(true);
    expect(problems.some((p) => p.includes('runAsNode'))).toBe(true);
    expect(problems.some((p) => p.includes('enableNodeOptionsEnvironmentVariable'))).toBe(true);
  });

  it('rejects wildcard node-llama-cpp dependency and checks asarUnpack/electronFuses strictly inside their own blocks', () => {
    const rootDir = createTempRepoFixture();
    tempDirs.push(rootDir);

    fs.writeFileSync(
      path.join(rootDir, 'packages', 'local-llm-service', 'package.json'),
      JSON.stringify({
        name: '@app/local-llm-service',
        main: './dist/index.cjs',
        exports: { '.': { default: './dist/index.cjs' } },
        dependencies: { 'node-llama-cpp': '*' },
      }),
      'utf8',
    );
    const boundaryProblems = verifyLocalLlmServiceBoundary(rootDir);
    expect(boundaryProblems.some((p) => p.includes('明确版本的 node-llama-cpp'))).toBe(true);

    // 即使 files 排除规则或其它区块写了类似字符串，asarUnpack 与 electronFuses 自身缺失仍必须拦截
    fs.writeFileSync(
      path.join(rootDir, 'build', 'electron-builder.ts'),
      `export default {
        asarUnpack: ['**/*.node'],
        otherBlock: {
          runAsNode: true,
          enableNodeOptionsEnvironmentVariable: false,
          onlyLoadAppFromAsar: true,
          enableEmbeddedAsarIntegrityValidation: true,
        },
        electronFuses: {},
        files: [
          ...getListOfFilesFromEachWorkspace(['main', 'local-llm-service']),
          '!**/node_modules/@node-llama-cpp/*-cuda-ext/**',
          '!**/node_modules/@node-llama-cpp/**',
        ],
      };\n`,
      'utf8',
    );

    const packagingProblems = verifyLocalLlmPackagingRules(rootDir);
    expect(packagingProblems.some((p) => p.includes('@node-llama-cpp'))).toBe(true);
    expect(packagingProblems.some((p) => p.includes('runAsNode'))).toBe(true);
    expect(packagingProblems.some((p) => p.includes('onlyLoadAppFromAsar'))).toBe(true);
  });
});
