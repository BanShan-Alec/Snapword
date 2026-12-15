import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildElectronLaunchEnv,
  DEFAULT_MAX_ASAR_SIZE_MB,
  verifyLocalLlmPackagedArtifacts,
} from '../../scripts/verify-postbuild';

/**
 * 构造最小合法 ASAR 文件（只写入标准 16 字节 Pickle 头 + JSON 元数据头），
 * 供无 Electron 依赖的单元测试直接验证 post-build 归档检查逻辑。
 */
function writeMinimalAsar(asarPath: string, headerObject: Record<string, unknown>): void {
  const jsonBuf = Buffer.from(JSON.stringify(headerObject), 'utf8');
  const padding = (4 - (jsonBuf.length % 4)) % 4;
  const alignedJson = Buffer.concat([jsonBuf, Buffer.alloc(padding)]);
  const headerBuf = Buffer.alloc(16 + alignedJson.length);
  headerBuf.writeUInt32LE(4, 0);
  headerBuf.writeUInt32LE(alignedJson.length + 8, 4);
  headerBuf.writeUInt32LE(alignedJson.length + 4, 8);
  headerBuf.writeUInt32LE(jsonBuf.length, 12);
  alignedJson.copy(headerBuf, 16);
  fs.mkdirSync(path.dirname(asarPath), { recursive: true });
  fs.writeFileSync(asarPath, headerBuf);
}

function createValidPackagedFixture(): { rootDir: string; asarPath: string } {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-postbuild-llm-'));
  const resourcesDir = path.join(rootDir, 'resources');
  const asarPath = path.join(resourcesDir, 'app.asar');
  const unpackedDir = path.join(resourcesDir, 'app.asar.unpacked');

  writeMinimalAsar(asarPath, {
    files: {
      node_modules: {
        files: {
          '@app': {
            files: {
              'local-llm-service': {
                files: {
                  dist: {
                    files: {
                      'index.cjs': { size: 20480, offset: '0' },
                    },
                  },
                },
              },
            },
          },
          '@node-llama-cpp': {
            files: {
              'win-x64': { files: {} },
              'win-x64-vulkan': { files: {} },
            },
          },
        },
      },
    },
  });

  fs.mkdirSync(path.join(unpackedDir, 'node_modules', 'node-llama-cpp', 'dist'), {
    recursive: true,
  });
  fs.mkdirSync(path.join(unpackedDir, 'node_modules', '@node-llama-cpp', 'win-x64'), {
    recursive: true,
  });
  fs.mkdirSync(path.join(unpackedDir, 'node_modules', '@node-llama-cpp', 'win-x64-vulkan'), {
    recursive: true,
  });

  return { rootDir, asarPath };
}

describe('verify-postbuild · packaged local-llm verification & launch env', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('strips ELECTRON_RUN_AS_NODE from launch env so runAsNode=true builds boot as Electron', () => {
    const env = buildElectronLaunchEnv({
      PATH: '/usr/bin',
      ELECTRON_RUN_AS_NODE: '1',
      CUSTOM_FLAG: 'yes',
      EMPTY_VAL: undefined,
    });

    expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined();
    expect(env.PATH).toBe('/usr/bin');
    expect(env.CUSTOM_FLAG).toBe('yes');
    expect('EMPTY_VAL' in env).toBe(false);
  });

  it('keeps DEFAULT_MAX_ASAR_SIZE_MB aligned with node-llama-cpp external baseline', () => {
    expect(DEFAULT_MAX_ASAR_SIZE_MB).toBeGreaterThanOrEqual(16);
    expect(DEFAULT_MAX_ASAR_SIZE_MB).toBeLessThanOrEqual(20);
  });

  it('passes when @app/local-llm-service and target @node-llama-cpp binaries are present without CUDA', () => {
    const { rootDir, asarPath } = createValidPackagedFixture();
    tempDirs.push(rootDir);

    const result = verifyLocalLlmPackagedArtifacts(asarPath);
    expect(result.errors).toEqual([]);
    expect(result.unpackedPlatforms).toEqual(['win-x64', 'win-x64-vulkan']);
  });

  it('flags missing @app/local-llm-service entry inside app.asar', () => {
    const { rootDir, asarPath } = createValidPackagedFixture();
    tempDirs.push(rootDir);

    writeMinimalAsar(asarPath, { files: { node_modules: { files: {} } } });

    const result = verifyLocalLlmPackagedArtifacts(asarPath);
    expect(result.errors.some((e) => e.includes('@app/local-llm-service'))).toBe(true);
  });

  it('flags missing unpacked @node-llama-cpp directory', () => {
    const { rootDir, asarPath } = createValidPackagedFixture();
    tempDirs.push(rootDir);

    fs.rmSync(
      path.join(rootDir, 'resources', 'app.asar.unpacked', 'node_modules', '@node-llama-cpp'),
      {
        recursive: true,
        force: true,
      },
    );

    const result = verifyLocalLlmPackagedArtifacts(asarPath);
    expect(result.errors.some((e) => e.includes('@node-llama-cpp'))).toBe(true);
  });

  it('flags leaked *-cuda-ext or *-cuda packages in app.asar.unpacked or app.asar header', () => {
    const { rootDir, asarPath } = createValidPackagedFixture();
    tempDirs.push(rootDir);

    fs.mkdirSync(
      path.join(
        rootDir,
        'resources',
        'app.asar.unpacked',
        'node_modules',
        '@node-llama-cpp',
        'win-x64-cuda-ext',
      ),
      { recursive: true },
    );
    fs.mkdirSync(
      path.join(
        rootDir,
        'resources',
        'app.asar.unpacked',
        'node_modules',
        '@node-llama-cpp',
        'win-x64-cuda',
      ),
      { recursive: true },
    );

    const result = verifyLocalLlmPackagedArtifacts(asarPath);
    expect(result.errors.some((e) => e.includes('win-x64-cuda-ext'))).toBe(true);
    expect(result.errors.some((e) => e.includes('win-x64-cuda'))).toBe(true);
  });
});
