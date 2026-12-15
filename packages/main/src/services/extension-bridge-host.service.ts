import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  EXTENSION_BRIDGE_EXTENSION_ID,
  EXTENSION_BRIDGE_HOST_NAME,
  EXTENSION_BRIDGE_MANIFEST_FILE_NAME,
} from '@app/shared/constants/extension-bridge';

export interface HostLogger {
  info(message: string, ...args: unknown[]): void;
  warn(message: string, ...args: unknown[]): void;
  error(message: string, ...args: unknown[]): void;
}

export interface NativeMessagingRegistry {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

export interface FixedBridgePaths {
  binDir: string;
  binaryPath: string;
  manifestPath: string;
}

export interface ResolveFixedPathsOptions {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  homedir?: string;
}

export interface NativeHostManifest {
  name: string;
  description: string;
  path: string;
  type: 'stdio';
  allowed_origins: string[];
}

export interface ExtensionBridgeHostRegistrationOptions {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  homedir?: string;
  paths?: FixedBridgePaths;
  bundledBinaryPath?: string;
  sourceCandidates?: string[];
  resourcesPath?: string;
  currentDir?: string;
  extensionId?: string;
  registry?: NativeMessagingRegistry | null;
  registryKeys?: string[];
  logger?: HostLogger;
}

export interface BridgeHostRegistrationResult {
  placed: boolean;
  overwritten: boolean;
  unchanged: boolean;
  manifestWritten: boolean;
  registryUpdated: string[];
  skipped: boolean;
  skipReason?: string;
  errors: string[];
}

export function resolveBridgeBinaryFileName(platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? 'snapword-bridge.exe' : 'snapword-bridge';
}

/**
 * 固定用户目录落位（ADR-0014 §2 / B-13 §3）：
 * Windows `%LOCALAPPDATA%\Snapword\bin\<binary>` + 同目录 manifest，
 * 安装版 / 便携版 / OTA 升级共用且绝对路径稳定。
 */
export function resolveFixedBridgePaths(options: ResolveFixedPathsOptions = {}): FixedBridgePaths {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const homedir = options.homedir ?? os.homedir();

  let binDir: string;
  if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA?.trim() || path.join(homedir, 'AppData', 'Local');
    binDir = path.join(localAppData, 'Snapword', 'bin');
  } else if (platform === 'darwin') {
    binDir = path.join(homedir, 'Library', 'Application Support', 'Snapword', 'bin');
  } else {
    binDir = path.join(homedir, '.local', 'share', 'Snapword', 'bin');
  }

  const binaryPath = path.join(binDir, resolveBridgeBinaryFileName(platform));
  const manifestPath = path.join(binDir, EXTENSION_BRIDGE_MANIFEST_FILE_NAME);
  return { binDir, binaryPath, manifestPath };
}

/** 随包分发的桥接二进制候选路径（打包态 extraResources/native 优先，其次开发态 @app/native/dist）。 */
export function resolveBundledBridgeBinaryCandidates(
  options: { platform?: NodeJS.Platform; resourcesPath?: string; currentDir?: string } = {},
): string[] {
  const platform = options.platform ?? process.platform;
  const binaryName = resolveBridgeBinaryFileName(platform);
  const candidates: string[] = [];

  const resourcesPath =
    options.resourcesPath ?? (process as unknown as { resourcesPath?: string }).resourcesPath;
  if (resourcesPath) {
    candidates.push(path.join(resourcesPath, 'native', binaryName));
  }

  const currentDir =
    options.currentDir ??
    (typeof import.meta.dirname === 'string'
      ? import.meta.dirname
      : path.dirname(fileURLToPath(import.meta.url)));

  // 打包产物 dist/index.cjs（packages/main/dist）与源码 src/services 两级深度
  candidates.push(path.resolve(currentDir, '../../native/dist', binaryName));
  candidates.push(path.resolve(currentDir, '../../../native/dist', binaryName));

  return Array.from(new Set(candidates));
}

export function buildNativeHostManifest(
  binaryPath: string,
  extensionId: string = EXTENSION_BRIDGE_EXTENSION_ID,
  hostName: string = EXTENSION_BRIDGE_HOST_NAME,
): NativeHostManifest {
  return {
    name: hostName,
    description: 'Snapword native messaging bridge host',
    path: binaryPath,
    type: 'stdio',
    allowed_origins: [`chrome-extension://${extensionId}/`],
  };
}

export function serializeNativeHostManifest(manifest: NativeHostManifest): string {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

export function nativeMessagingRegistryKeys(
  hostName: string = EXTENSION_BRIDGE_HOST_NAME,
): string[] {
  return [
    `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${hostName}`,
    `HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\${hostName}`,
  ];
}

/** Windows HKCU 注册表读写适配器（当前用户级，无需管理员权限）。 */
export function createWindowsNativeMessagingRegistry(): NativeMessagingRegistry {
  return {
    get(key: string): string | null {
      try {
        const output = execFileSync('reg', ['query', key, '/ve'], {
          encoding: 'utf8',
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'ignore'],
        });
        const match = output.match(/REG_SZ\s+(.+?)(?:\r?\n|$)/m);
        return match ? match[1].trim() : null;
      } catch {
        return null;
      }
    },
    set(key: string, value: string): void {
      execFileSync('reg', ['add', key, '/ve', '/t', 'REG_SZ', '/d', value, '/f'], {
        windowsHide: true,
        stdio: 'ignore',
      });
    },
  };
}

function writeFileAtomic(filePath: string, content: string | Buffer): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  fs.writeFileSync(tempPath, content);
  try {
    fs.renameSync(tempPath, filePath);
  } catch (err) {
    try {
      fs.unlinkSync(tempPath);
    } catch {
      // 忽略清理失败
    }
    throw err;
  }
}

/**
 * 启动时幂等落位 snapword-bridge 并自注册 Native Messaging 宿主：
 * 内容一致跳过写盘/写注册表，差异覆盖，任何异常只记录诊断日志、绝不抛错阻塞启动。
 */
export class ExtensionBridgeHostService {
  private readonly options: ExtensionBridgeHostRegistrationOptions;
  private readonly logger: HostLogger;

  constructor(options: ExtensionBridgeHostRegistrationOptions = {}) {
    this.options = options;
    this.logger = options.logger ?? { info: () => {}, warn: () => {}, error: () => {} };
  }

  ensureRegistered(): BridgeHostRegistrationResult {
    const result: BridgeHostRegistrationResult = {
      placed: false,
      overwritten: false,
      unchanged: false,
      manifestWritten: false,
      registryUpdated: [],
      skipped: false,
      errors: [],
    };

    try {
      const platform = this.options.platform ?? process.platform;
      const paths =
        this.options.paths ??
        resolveFixedBridgePaths({
          platform,
          env: this.options.env,
          homedir: this.options.homedir,
        });

      const sourcePath = this.resolveSourceBinary(platform);
      if (!sourcePath) {
        result.skipped = true;
        result.skipReason = 'binary-not-found';
        this.logger.warn(
          '[ExtensionBridge] 未找到随包 snapword-bridge 二进制，跳过宿主落位与注册（不影响桌面端启动）',
        );
        return result;
      }

      let sourceBytes: Buffer;
      try {
        sourceBytes = fs.readFileSync(sourcePath);
      } catch (err) {
        this.recordError(result, `读取桥接二进制失败(${sourcePath}): ${String(err)}`);
        result.skipped = true;
        result.skipReason = 'binary-read-failed';
        return result;
      }

      // 1) 幂等落位
      try {
        let needsCopy = true;
        let existed = false;
        if (fs.existsSync(paths.binaryPath)) {
          existed = true;
          try {
            const destBytes = fs.readFileSync(paths.binaryPath);
            if (destBytes.length === sourceBytes.length && destBytes.equals(sourceBytes)) {
              needsCopy = false;
              result.unchanged = true;
            }
          } catch {
            needsCopy = true;
          }
        }
        if (needsCopy) {
          writeFileAtomic(paths.binaryPath, sourceBytes);
          result.placed = true;
          result.overwritten = existed;
        }
      } catch (err) {
        this.recordError(result, `桥接二进制落位失败(${paths.binaryPath}): ${String(err)}`);
        return result;
      }

      // 2) 幂等生成宿主清单
      const manifest = buildNativeHostManifest(
        paths.binaryPath,
        this.options.extensionId ?? EXTENSION_BRIDGE_EXTENSION_ID,
      );
      const manifestText = serializeNativeHostManifest(manifest);
      try {
        let needsManifestWrite = true;
        if (fs.existsSync(paths.manifestPath)) {
          try {
            if (fs.readFileSync(paths.manifestPath, 'utf8') === manifestText) {
              needsManifestWrite = false;
            }
          } catch {
            needsManifestWrite = true;
          }
        }
        if (needsManifestWrite) {
          writeFileAtomic(paths.manifestPath, manifestText);
          result.manifestWritten = true;
        }
      } catch (err) {
        this.recordError(result, `宿主清单写入失败(${paths.manifestPath}): ${String(err)}`);
        return result;
      }

      // 3) 幂等写入 Chrome / Edge 当前用户注册表
      const registry =
        this.options.registry === undefined
          ? platform === 'win32'
            ? createWindowsNativeMessagingRegistry()
            : null
          : this.options.registry;
      if (registry) {
        const keys = this.options.registryKeys ?? nativeMessagingRegistryKeys(manifest.name);
        for (const key of keys) {
          try {
            const existing = registry.get(key);
            if (existing === paths.manifestPath) continue;
            registry.set(key, paths.manifestPath);
            result.registryUpdated.push(key);
          } catch (err) {
            this.recordError(result, `Native Messaging 注册表写入失败(${key}): ${String(err)}`);
          }
        }
      }
    } catch (err) {
      this.recordError(result, `扩展桥接宿主注册异常: ${String(err)}`);
    }

    if (result.errors.length === 0) {
      this.logger.info(
        `[ExtensionBridge] 宿主落位/注册完成：placed=${result.placed} unchanged=${result.unchanged} manifestWritten=${result.manifestWritten} registryUpdated=${result.registryUpdated.length}`,
      );
    }
    return result;
  }

  private resolveSourceBinary(platform: NodeJS.Platform): string | null {
    if (this.options.bundledBinaryPath) {
      return fs.existsSync(this.options.bundledBinaryPath) ? this.options.bundledBinaryPath : null;
    }
    const candidates =
      this.options.sourceCandidates ??
      resolveBundledBridgeBinaryCandidates({
        platform,
        resourcesPath: this.options.resourcesPath,
        currentDir: this.options.currentDir,
      });
    return candidates.find((candidate) => fs.existsSync(candidate)) ?? null;
  }

  private recordError(result: BridgeHostRegistrationResult, message: string): void {
    result.errors.push(message);
    this.logger.warn(`[ExtensionBridge] ${message}`);
  }
}

export function registerExtensionBridgeHost(
  options: ExtensionBridgeHostRegistrationOptions = {},
): BridgeHostRegistrationResult {
  return new ExtensionBridgeHostService(options).ensureRegistered();
}
