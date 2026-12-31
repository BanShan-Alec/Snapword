import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  EXTENSION_BRIDGE_EXTENSION_ID,
  EXTENSION_BRIDGE_HOST_NAME,
  EXTENSION_BRIDGE_MANIFEST_FILE_NAME,
  EXTENSION_BRIDGE_MANIFEST_PUBLIC_KEY,
} from '@app/shared/constants/extension-bridge';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModuleContext } from '../../src/runtime/module-context';
import type { ExtensionBridgeHandlerDeps } from '../../src/services/extension-bridge-handler';
import {
  buildNativeHostManifest,
  ExtensionBridgeHostService,
  type NativeMessagingRegistry,
  nativeMessagingRegistryKeys,
  registerExtensionBridgeHost,
  resolveBundledBridgeBinaryCandidates,
  resolveFixedBridgePaths,
} from '../../src/services/extension-bridge-host.service';

vi.mock('../../src/modules/log.module', () => ({
  getLogManager: () => ({
    scoped: () => ({
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
    }),
  }),
}));

const { createExtensionBridgeModule } = await import('../../src/modules/extension-bridge.module');

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createFakeRegistry(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  const setCalls: Array<[string, string]> = [];
  const getCalls: string[] = [];
  const registry: NativeMessagingRegistry = {
    get(key) {
      getCalls.push(key);
      return values.get(key) ?? null;
    },
    set(key, value) {
      setCalls.push([key, value]);
      values.set(key, value);
    },
  };
  return { registry, values, setCalls, getCalls };
}

function makeFakeHandlerDeps(): ExtensionBridgeHandlerDeps {
  return {
    translate: async () => ({ mode: 'sentence', data: { text: 'ok' } }),
    resolvePersona: () => ({ id: 'sys-default', name: '通用技术', prompt: '技术专家' }),
    resolveModel: () => 'model-a',
    contextVersion: () => 'ctx',
    cacheLookup: () => null,
    cacheStore: () => {},
    recordHistory: () => {},
  };
}

// @sentry/electron 在 Vitest node 环境下不可用（其 ESM 入口从 electron 取具名导出）：按外部协作方 mock。
vi.mock('@sentry/electron/main', () => ({
  captureException: vi.fn(),
  captureMessage: vi.fn(),
  init: vi.fn(),
}));

describe('扩展桥接宿主幂等落位与 Native Messaging 自注册', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = makeTempDir('snapword-bridge-host-');
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('固定扩展 ID 由公钥 SHA-256 前 16 字节按 a-p 映射得出，宿主常量一致', () => {
    const der = Buffer.from(EXTENSION_BRIDGE_MANIFEST_PUBLIC_KEY, 'base64');
    const hash = crypto.createHash('sha256').update(der).digest();
    const alphabet = 'abcdefghijklmnop';
    let id = '';
    for (let i = 0; i < 16; i += 1) {
      id += alphabet[(hash[i] >> 4) & 0xf] + alphabet[hash[i] & 0xf];
    }
    expect(id).toBe(EXTENSION_BRIDGE_EXTENSION_ID);
    expect(EXTENSION_BRIDGE_HOST_NAME).toBe('com.snapword.bridge');
    expect(EXTENSION_BRIDGE_MANIFEST_FILE_NAME).toBe('com.snapword.bridge.json');
  });

  it('固定用户目录与随包二进制候选路径按平台推导', () => {
    const winPaths = resolveFixedBridgePaths({
      platform: 'win32',
      env: { LOCALAPPDATA: 'C:\\Users\\Alice\\AppData\\Local' },
      homedir: 'C:\\Users\\Alice',
    });
    expect(winPaths.binDir).toBe(path.join('C:\\Users\\Alice\\AppData\\Local', 'Snapword', 'bin'));
    expect(winPaths.binaryPath).toBe(path.join(winPaths.binDir, 'snapword-bridge.exe'));
    expect(winPaths.manifestPath).toBe(path.join(winPaths.binDir, 'com.snapword.bridge.json'));

    const macPaths = resolveFixedBridgePaths({
      platform: 'darwin',
      homedir: '/Users/alice',
    });
    expect(macPaths.binaryPath).toBe(
      path.join(
        '/Users/alice',
        'Library',
        'Application Support',
        'Snapword',
        'bin',
        'snapword-bridge',
      ),
    );

    const currentDir = path.join(path.sep, 'repo', 'packages', 'main', 'dist');
    const candidates = resolveBundledBridgeBinaryCandidates({
      platform: 'win32',
      resourcesPath: 'C:\\App\\resources',
      currentDir,
    });
    expect(candidates[0]).toBe(path.join('C:\\App\\resources', 'native', 'snapword-bridge.exe'));
    expect(candidates).toContain(
      path.resolve(currentDir, '../../native/dist', 'snapword-bridge.exe'),
    );
  });

  it('首次落位写入二进制、宿主清单与 Chrome/Edge 注册表项', () => {
    const source = path.join(tmpDir, 'source', 'snapword-bridge.exe');
    fs.mkdirSync(path.dirname(source), { recursive: true });
    fs.writeFileSync(source, Buffer.from('bridge-binary-v1'));
    const paths = resolveFixedBridgePaths({
      platform: 'win32',
      env: { LOCALAPPDATA: path.join(tmpDir, 'LocalAppData') },
    });
    const fakeRegistry = createFakeRegistry();

    const result = new ExtensionBridgeHostService({
      platform: 'win32',
      paths,
      bundledBinaryPath: source,
      registry: fakeRegistry.registry,
    }).ensureRegistered();

    expect(result).toMatchObject({
      placed: true,
      overwritten: false,
      unchanged: false,
      manifestWritten: true,
      skipped: false,
      errors: [],
    });
    expect(fs.readFileSync(paths.binaryPath, 'utf8')).toBe('bridge-binary-v1');

    const manifest = JSON.parse(fs.readFileSync(paths.manifestPath, 'utf8')) as Record<
      string,
      unknown
    >;
    expect(manifest).toEqual({
      name: 'com.snapword.bridge',
      description: 'Snapword native messaging bridge host',
      path: paths.binaryPath,
      type: 'stdio',
      allowed_origins: [`chrome-extension://${EXTENSION_BRIDGE_EXTENSION_ID}/`],
    });

    const expectedKeys = nativeMessagingRegistryKeys();
    expect(result.registryUpdated).toEqual(expectedKeys);
    expect(fakeRegistry.setCalls).toEqual(
      expectedKeys.map((key) => [key, paths.manifestPath] as [string, string]),
    );
    expect(fakeRegistry.values.get(expectedKeys[0])).toBe(paths.manifestPath);
  });

  it('内容一致时第二次启动跳过写盘与写注册表，差异时覆盖更新', () => {
    const source = path.join(tmpDir, 'snapword-bridge.exe');
    fs.writeFileSync(source, Buffer.from('same-bytes'));
    const paths = resolveFixedBridgePaths({
      platform: 'win32',
      env: { LOCALAPPDATA: path.join(tmpDir, 'LocalAppData') },
    });
    const fakeRegistry = createFakeRegistry();

    const first = new ExtensionBridgeHostService({
      platform: 'win32',
      paths,
      bundledBinaryPath: source,
      registry: fakeRegistry.registry,
    }).ensureRegistered();
    expect(first.placed).toBe(true);
    expect(fakeRegistry.setCalls).toHaveLength(2);

    const second = new ExtensionBridgeHostService({
      platform: 'win32',
      paths,
      bundledBinaryPath: source,
      registry: fakeRegistry.registry,
    }).ensureRegistered();
    expect(second).toMatchObject({
      placed: false,
      overwritten: false,
      unchanged: true,
      manifestWritten: false,
      registryUpdated: [],
    });
    expect(fakeRegistry.setCalls).toHaveLength(2);

    fs.writeFileSync(source, Buffer.from('new-bytes-v2'));
    const third = new ExtensionBridgeHostService({
      platform: 'win32',
      paths,
      bundledBinaryPath: source,
      registry: fakeRegistry.registry,
    }).ensureRegistered();
    expect(third).toMatchObject({
      placed: true,
      overwritten: true,
      unchanged: false,
      manifestWritten: false,
      registryUpdated: [],
    });
    expect(fs.readFileSync(paths.binaryPath, 'utf8')).toBe('new-bytes-v2');
  });

  it('宿主清单内容漂移时重写，注册表值一致跳过、不一致更新', () => {
    const source = path.join(tmpDir, 'snapword-bridge.exe');
    fs.writeFileSync(source, Buffer.from('binary'));
    const paths = resolveFixedBridgePaths({
      platform: 'win32',
      env: { LOCALAPPDATA: path.join(tmpDir, 'LocalAppData') },
    });
    fs.mkdirSync(paths.binDir, { recursive: true });
    fs.writeFileSync(paths.binaryPath, Buffer.from('binary'));
    fs.writeFileSync(paths.manifestPath, '{"stale":true}\n');

    const keys = nativeMessagingRegistryKeys();
    const fakeRegistry = createFakeRegistry({
      [keys[0]]: paths.manifestPath,
      [keys[1]]: 'HKCU\\stale\\manifest.json',
    });

    const result = new ExtensionBridgeHostService({
      platform: 'win32',
      paths,
      bundledBinaryPath: source,
      registry: fakeRegistry.registry,
    }).ensureRegistered();

    expect(result).toMatchObject({
      placed: false,
      unchanged: true,
      manifestWritten: true,
      registryUpdated: [keys[1]],
    });
    const manifest = JSON.parse(fs.readFileSync(paths.manifestPath, 'utf8')) as Record<
      string,
      unknown
    >;
    expect(manifest).toEqual(
      buildNativeHostManifest(paths.binaryPath, EXTENSION_BRIDGE_EXTENSION_ID),
    );
  });

  it('缺少二进制优雅跳过；注册表失败仅记录诊断不抛出阻塞异常', () => {
    const paths = resolveFixedBridgePaths({
      platform: 'win32',
      env: { LOCALAPPDATA: path.join(tmpDir, 'LocalAppData') },
    });
    const missing = registerExtensionBridgeHost({
      platform: 'win32',
      paths,
      bundledBinaryPath: path.join(tmpDir, 'not-exists.exe'),
      registry: createFakeRegistry().registry,
    });
    expect(missing).toMatchObject({
      skipped: true,
      skipReason: 'binary-not-found',
      errors: [],
      placed: false,
      manifestWritten: false,
    });
    expect(fs.existsSync(paths.manifestPath)).toBe(false);

    const source = path.join(tmpDir, 'snapword-bridge.exe');
    fs.writeFileSync(source, Buffer.from('binary'));
    const failingRegistry: NativeMessagingRegistry = {
      get: () => null,
      set: () => {
        throw new Error('HKCU access denied');
      },
    };
    const result = new ExtensionBridgeHostService({
      platform: 'win32',
      paths,
      bundledBinaryPath: source,
      registry: failingRegistry,
    }).ensureRegistered();
    expect(result.placed).toBe(true);
    expect(result.manifestWritten).toBe(true);
    expect(result.registryUpdated).toEqual([]);
    expect(result.errors).toHaveLength(2);
    expect(result.errors[0]).toContain('HKCU access denied');
  });

  it('扩展桥接模块启动管道服务端并接入退出钩子；注册异常不阻塞启动', async () => {
    const source = path.join(tmpDir, 'snapword-bridge.exe');
    fs.writeFileSync(source, Buffer.from('binary'));
    const paths = resolveFixedBridgePaths({
      platform: 'win32',
      env: { LOCALAPPDATA: path.join(tmpDir, 'LocalAppData') },
    });
    const failingRegistry: NativeMessagingRegistry = {
      get: () => null,
      set: () => {
        throw new Error('registry unavailable');
      },
    };
    const pipePath =
      process.platform === 'win32'
        ? `\\\\.\\pipe\\snapword-module-test-${process.pid}-${Date.now()}`
        : path.join(tmpDir, `snapword-module-test-${process.pid}.sock`);

    const app = Object.assign(new EventEmitter(), {
      getVersion: () => '2.3.4',
    });
    const module = createExtensionBridgeModule({
      pipePath,
      appVersion: '2.3.4',
      createHandlerDeps: makeFakeHandlerDeps,
      hostRegistration: {
        platform: 'win32',
        paths,
        bundledBinaryPath: source,
        registry: failingRegistry,
      },
    });

    await module.enable({ app } as unknown as ModuleContext);
    expect(module.getServer()).not.toBeNull();
    expect(module.getServer()?.isListening()).toBe(true);
    expect(fs.existsSync(paths.binaryPath)).toBe(true);

    app.emit('before-quit');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(module.getServer()).toBeNull();
    await module.stop();
  });
});
