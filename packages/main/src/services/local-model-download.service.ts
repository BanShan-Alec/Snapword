import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ErrorCode } from '@app/shared/constants/error-codes';
import {
  LOCAL_MODEL_CATALOG,
  LOCAL_MODEL_DISK_SPACE_MULTIPLIER,
  type LocalModelCatalogEntry,
} from '@app/shared/constants/local-models';
import type {
  LocalModelDownloadSource,
  LocalModelProgressEvent,
} from '@app/shared/schemas/local-model';
import type {
  LocalModelCancelResult,
  LocalModelCatalogItem,
  LocalModelCatalogSnapshot,
  LocalModelDeleteResult,
  LocalModelDownloadProgress,
  LocalModelDownloadResult,
  LocalModelInstallStatus,
} from '@app/shared/types/local-model';
import { app } from 'electron';
import { AppError } from '../errors/app-error';
import { getLogManager } from '../modules/log.module';
import { type ConfigService, configService as defaultConfigService } from './config.service';

const MANIFEST_FILE_NAME = 'manifest.json';
const DEFAULT_PROGRESS_THROTTLE_MS = 120;
const IO_HIGH_WATER_MARK = 1024 * 1024;

interface VerifiedInstalledEntry {
  filePath: string;
  sizeBytes: number;
  installedAt: number;
}

interface InstalledModelManifestEntry {
  modelId: string;
  fileName: string;
  sizeBytes: number;
  sha256: string;
  installedAt: number;
}

interface LocalModelsManifest {
  version: 1;
  models: Record<string, InstalledModelManifestEntry>;
}

interface ActiveDownloadState {
  controller: AbortController;
  cancelledByUser: boolean;
  settled: Promise<void>;
  progress: LocalModelDownloadProgress;
}

export type DiskSpaceChecker = (targetDir: string) => Promise<number>;
export type LocalModelProgressListener = (event: LocalModelProgressEvent) => void;

export interface LocalModelDownloadServiceDeps {
  /** 模型存储目录（默认 `<userData>/local-models/models`） */
  modelsDir?: string;
  /** 可注入内置模型目录清单（测试可用小样本） */
  catalog?: readonly LocalModelCatalogEntry[];
  /** 可注入 fetch 实现（测试零外网） */
  fetchFn?: typeof fetch;
  /** 可注入目标目录剩余字节查询器（默认 `fs.promises.statfs`） */
  diskSpaceChecker?: DiskSpaceChecker;
  /** 关联配置服务（删除模型时级联回退场景指派） */
  configService?: Pick<ConfigService, 'getConfig' | 'reconcileRemovedLocalModel'>;
  /** 进度事件节流间隔（毫秒，默认 120ms） */
  progressThrottleMs?: number;
  /** 时钟注入（测试用） */
  nowFn?: () => number;
}

function formatBytesHuman(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function parseTotalFromContentRange(header: string | null): number | null {
  if (!header) return null;
  const match = header.match(/\/(\d+)\s*$/);
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function parseContentLength(header: string | null): number | null {
  if (!header) return null;
  const parsed = Number(header);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

async function defaultDiskSpaceChecker(targetDir: string): Promise<number> {
  const stats = await fs.promises.statfs(targetDir);
  return stats.bavail * stats.bsize;
}

async function computeFileSha256(filePath: string): Promise<string> {
  return await new Promise<string>((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath, { highWaterMark: IO_HIGH_WATER_MARK });
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

async function closeWriteStream(stream: fs.WriteStream): Promise<void> {
  if (stream.closed) return;
  await new Promise<void>((resolve, reject) => {
    const onClose = () => {
      stream.off('error', onError);
      resolve();
    };
    const onError = (err: Error) => {
      stream.off('close', onClose);
      reject(err);
    };
    stream.once('close', onClose);
    stream.once('error', onError);
    stream.end();
  });
}

async function abortWriteStream(stream: fs.WriteStream): Promise<void> {
  if (stream.closed) return;
  await new Promise<void>((resolve) => {
    const done = () => {
      stream.off('close', done);
      resolve();
    };
    stream.once('close', done);
    stream.on('error', () => {
      // 吞掉销毁期的流错误，继续等待 close 以确保 Windows 文件句柄彻底释放
    });
    stream.destroy();
    if (stream.closed) {
      done();
    }
  });
}

async function writeChunkWithBackpressure(
  stream: fs.WriteStream,
  chunk: Uint8Array,
): Promise<void> {
  const ok = stream.write(chunk);
  if (!ok) {
    await new Promise<void>((resolve, reject) => {
      const onDrain = () => {
        stream.off('error', onError);
        resolve();
      };
      const onError = (err: Error) => {
        stream.off('drain', onDrain);
        reject(err);
      };
      stream.once('drain', onDrain);
      stream.once('error', onError);
    });
  }
}

/**
 * LocalModelDownloadService（#108）：
 * - 端侧 GGUF 模型按需下载器与本地存储管理器（纯业务单例，零 IPC 依赖）；
 * - 支持 1.2× 磁盘空间预检、ModelScope 主源 → HuggingFace 备源自动故障转移、
 *   HTTP Range 断点续传（兼容 206 续传与 200 重写）、流式 SHA-256 校验与原子改名落盘、
 *   本地清单 + 文件存在双重核验以及删除级联回退配置。
 */
export class LocalModelDownloadService {
  private readonly logger = getLogManager().scoped('LocalModelDownloadService');
  private readonly customModelsDir?: string;
  private readonly catalog: readonly LocalModelCatalogEntry[];
  private readonly fetchFn: typeof fetch;
  private readonly diskSpaceChecker: DiskSpaceChecker;
  private readonly customConfigService?: Pick<
    ConfigService,
    'getConfig' | 'reconcileRemovedLocalModel'
  >;
  private readonly progressThrottleMs: number;
  private readonly nowFn: () => number;

  private readonly activeDownloads = new Map<string, ActiveDownloadState>();
  private readonly progressListeners = new Set<LocalModelProgressListener>();
  private manifestCache: LocalModelsManifest | null = null;
  private installedCache: Map<string, VerifiedInstalledEntry> | null = null;

  constructor(deps: LocalModelDownloadServiceDeps = {}) {
    this.customModelsDir = deps.modelsDir;
    this.catalog = deps.catalog ?? LOCAL_MODEL_CATALOG;
    this.fetchFn = deps.fetchFn ?? globalThis.fetch.bind(globalThis);
    this.diskSpaceChecker = deps.diskSpaceChecker ?? defaultDiskSpaceChecker;
    this.customConfigService = deps.configService;
    this.progressThrottleMs = deps.progressThrottleMs ?? DEFAULT_PROGRESS_THROTTLE_MS;
    this.nowFn = deps.nowFn ?? Date.now;
  }

  private get configService(): Pick<ConfigService, 'getConfig' | 'reconcileRemovedLocalModel'> {
    return this.customConfigService ?? defaultConfigService;
  }

  public getModelsDir(): string {
    if (this.customModelsDir) {
      return this.customModelsDir;
    }
    return path.join(app.getPath('userData'), 'local-models', 'models');
  }

  private getManifestPath(): string {
    return path.join(this.getModelsDir(), MANIFEST_FILE_NAME);
  }

  private getModelFilePath(entry: LocalModelCatalogEntry): string {
    return path.join(this.getModelsDir(), entry.fileName);
  }

  private getPartFilePath(entry: LocalModelCatalogEntry): string {
    return `${this.getModelFilePath(entry)}.part`;
  }

  private requireCatalogEntry(modelId: string): LocalModelCatalogEntry {
    const entry = this.catalog.find((item) => item.id === modelId);
    if (!entry) {
      throw new AppError(`未知的端侧模型：${modelId}`, ErrorCode.LOCAL_MODEL_NOT_FOUND);
    }
    return entry;
  }

  /** 清空已安装模型与 manifest 内存缓存（供外部磁盘核验或测试主动触发重读） */
  public invalidateInstalledCache(): void {
    this.manifestCache = null;
    this.installedCache = null;
  }

  /** 主动从磁盘重新核验 manifest 与模型文件存在性，刷新内存缓存并返回最新已安装模型 ID 列表 */
  public refreshInstalledCache(): string[] {
    this.invalidateInstalledCache();
    return Array.from(this.getInstalledCache(true).keys());
  }

  private readManifest(forceRefresh = false): LocalModelsManifest {
    if (!forceRefresh && this.manifestCache) {
      return {
        version: 1,
        models: { ...this.manifestCache.models },
      };
    }
    const manifestPath = this.getManifestPath();
    if (!fs.existsSync(manifestPath)) {
      const empty: LocalModelsManifest = { version: 1, models: {} };
      this.manifestCache = empty;
      return { version: 1, models: {} };
    }
    try {
      const raw = fs.readFileSync(manifestPath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<LocalModelsManifest>;
      if (
        parsed &&
        typeof parsed === 'object' &&
        parsed.models &&
        typeof parsed.models === 'object'
      ) {
        const normalized: LocalModelsManifest = { version: 1, models: { ...parsed.models } };
        this.manifestCache = normalized;
        return { version: 1, models: { ...normalized.models } };
      }
    } catch (err) {
      this.logger.warn('Failed to parse local models manifest, treating as empty:', err);
    }
    const empty: LocalModelsManifest = { version: 1, models: {} };
    this.manifestCache = empty;
    return { version: 1, models: {} };
  }

  private writeManifest(manifest: LocalModelsManifest): void {
    const modelsDir = this.getModelsDir();
    fs.mkdirSync(modelsDir, { recursive: true });
    const manifestPath = this.getManifestPath();
    const tmpPath = `${manifestPath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(manifest, null, 2), 'utf-8');
    fs.renameSync(tmpPath, manifestPath);
    this.invalidateInstalledCache();
  }

  private getInstalledCache(forceRefresh = false): Map<string, VerifiedInstalledEntry> {
    if (!forceRefresh && this.installedCache) {
      return this.installedCache;
    }
    const manifest = this.readManifest(forceRefresh);
    const verifiedMap = new Map<string, VerifiedInstalledEntry>();
    for (const entry of this.catalog) {
      const verified = this.inspectInstalledEntry(entry, manifest);
      if (verified) {
        verifiedMap.set(entry.id, verified);
      }
    }
    this.installedCache = verifiedMap;
    return verifiedMap;
  }

  /**
   * 双重核验：本地 manifest 记录（文件名 + 哈希一致）且磁盘目标文件真实存在且体积一致。
   */
  private inspectInstalledEntry(
    entry: LocalModelCatalogEntry,
    manifest: LocalModelsManifest,
  ): { filePath: string; sizeBytes: number; installedAt: number } | null {
    const record = manifest.models[entry.id];
    if (!record) return null;
    if (record.fileName !== entry.fileName) return null;
    if (record.sha256.toLowerCase() !== entry.sha256.toLowerCase()) return null;

    const filePath = this.getModelFilePath(entry);
    try {
      const stat = fs.statSync(filePath);
      if (!stat.isFile() || stat.size <= 0) return null;
      if (record.sizeBytes > 0 && stat.size !== record.sizeBytes) return null;
      return {
        filePath,
        sizeBytes: stat.size,
        installedAt: record.installedAt,
      };
    } catch {
      return null;
    }
  }

  private getPartSize(entry: LocalModelCatalogEntry): number {
    const partPath = this.getPartFilePath(entry);
    try {
      const stat = fs.statSync(partPath);
      return stat.isFile() ? stat.size : 0;
    } catch {
      return 0;
    }
  }

  public onProgress(listener: LocalModelProgressListener): () => void {
    this.progressListeners.add(listener);
    return () => {
      this.progressListeners.delete(listener);
    };
  }

  private emitProgress(event: LocalModelProgressEvent): void {
    for (const listener of this.progressListeners) {
      try {
        listener(event);
      } catch (err) {
        this.logger.warn('Local model progress listener failed:', err);
      }
    }
  }

  /** 返回本机通过双重核验的已安装端侧模型 ID 列表（默认走内存缓存避免热路径同步 IO；传 refresh 可强制磁盘复核） */
  public listInstalledModelIds(options?: { refresh?: boolean }): string[] {
    return Array.from(this.getInstalledCache(options?.refresh).keys());
  }

  /** 解析指定已安装端侧模型的本地绝对路径（默认走内存缓存；传 refresh 可强制磁盘复核） */
  public resolveInstalledModelPath(
    modelId: string,
    options?: { refresh?: boolean },
  ): string | null {
    return this.getInstalledCache(options?.refresh).get(modelId)?.filePath ?? null;
  }

  /** 返回完整端侧模型目录快照（每次触发磁盘双重核验并同步刷新内存缓存） */
  public getCatalogSnapshot(): LocalModelCatalogSnapshot {
    const installedMap = this.getInstalledCache(true);
    let totalInstalledBytes = 0;

    const models: LocalModelCatalogItem[] = this.catalog.map((entry) => {
      const active = this.activeDownloads.get(entry.id);
      const verified = installedMap.get(entry.id) ?? null;
      const partialBytes = active ? 0 : this.getPartSize(entry);

      let status: LocalModelInstallStatus = 'not_installed';
      if (active) {
        status = active.progress.phase === 'verifying' ? 'verifying' : 'downloading';
      } else if (verified) {
        status = 'installed';
        totalInstalledBytes += verified.sizeBytes;
      }

      return {
        id: entry.id,
        displayName: entry.displayName,
        tier: entry.tier,
        quantization: entry.quantization,
        capabilities: entry.capabilities,
        sizeBytes: entry.sizeBytes,
        recommendedHardware: entry.recommendedHardware,
        sha256: entry.sha256,
        fileName: entry.fileName,
        status,
        installedSizeBytes: verified ? verified.sizeBytes : null,
        installedAt: verified ? verified.installedAt : null,
        partialBytes,
        progress: active ? { ...active.progress } : null,
      };
    });

    return {
      models,
      totalInstalledBytes,
      modelsDir: this.getModelsDir(),
    };
  }

  public async downloadModel(modelId: string): Promise<LocalModelDownloadResult> {
    const entry = this.requireCatalogEntry(modelId);

    if (this.activeDownloads.has(modelId)) {
      throw new AppError(
        `模型 ${entry.displayName} 正在下载中，请勿重复发起`,
        ErrorCode.LOCAL_MODEL_DOWNLOAD_IN_PROGRESS,
      );
    }

    const modelsDir = this.getModelsDir();
    await fs.promises.mkdir(modelsDir, { recursive: true });

    // 1. 磁盘剩余空间预检（必须 ≥ 模型体积 × 1.2）
    const requiredBytes = Math.ceil(entry.sizeBytes * LOCAL_MODEL_DISK_SPACE_MULTIPLIER);
    const availableBytes = await this.diskSpaceChecker(modelsDir);
    if (availableBytes < requiredBytes) {
      const errorMessage = `磁盘空间不足：下载 ${entry.displayName} 需至少 ${formatBytesHuman(requiredBytes)} 可用空间，当前仅剩 ${formatBytesHuman(availableBytes)}`;
      throw new AppError(errorMessage, ErrorCode.LOCAL_MODEL_INSUFFICIENT_DISK_SPACE);
    }

    const controller = new AbortController();
    let resolveSettled!: () => void;
    const settled = new Promise<void>((resolve) => {
      resolveSettled = resolve;
    });
    const activeState: ActiveDownloadState = {
      controller,
      cancelledByUser: false,
      settled,
      progress: {
        phase: 'downloading',
        source: 'primary',
        percent: 0,
        transferredBytes: this.getPartSize(entry),
        totalBytes: entry.sizeBytes,
        bytesPerSecond: 0,
      },
    };
    this.activeDownloads.set(modelId, activeState);

    const partPath = this.getPartFilePath(entry);
    const finalPath = this.getModelFilePath(entry);

    try {
      const transfer = await this.downloadWithFailover(entry, partPath, activeState);

      // 2. 校验 SHA-256（全新下载已边写边算免二次全盘重读；断点续传仍完整重读校验）
      activeState.progress = {
        phase: 'verifying',
        source: transfer.source,
        percent: 100,
        transferredBytes: transfer.totalBytes,
        totalBytes: transfer.totalBytes,
        bytesPerSecond: 0,
      };
      this.emitProgress({
        modelId: entry.id,
        ...activeState.progress,
      });

      const actualSha256 = transfer.sha256 ?? (await computeFileSha256(partPath));
      if (actualSha256.toLowerCase() !== entry.sha256.toLowerCase()) {
        await fs.promises.rm(partPath, { force: true });
        const message = `模型 ${entry.displayName} 完整性校验失败（SHA-256 不匹配），已自动清理损坏文件，请重新下载`;
        this.emitProgress({
          modelId: entry.id,
          phase: 'error',
          source: transfer.source,
          percent: 0,
          transferredBytes: 0,
          totalBytes: entry.sizeBytes,
          bytesPerSecond: 0,
          error: message,
          errorCode: ErrorCode.LOCAL_MODEL_CHECKSUM_MISMATCH,
        });
        throw new AppError(message, ErrorCode.LOCAL_MODEL_CHECKSUM_MISMATCH);
      }

      // 3. 原子改名落盘 + 写入本地清单
      const partStat = await fs.promises.stat(partPath);
      await fs.promises.rename(partPath, finalPath);

      const manifest = this.readManifest(true);
      manifest.models[entry.id] = {
        modelId: entry.id,
        fileName: entry.fileName,
        sizeBytes: partStat.size,
        sha256: actualSha256.toLowerCase(),
        installedAt: this.nowFn(),
      };
      this.writeManifest(manifest);

      this.activeDownloads.delete(modelId);

      this.emitProgress({
        modelId: entry.id,
        phase: 'completed',
        source: transfer.source,
        percent: 100,
        transferredBytes: partStat.size,
        totalBytes: partStat.size,
        bytesPerSecond: 0,
      });

      this.logger.info('Local model installed:', {
        modelId: entry.id,
        source: transfer.source,
        resumed: transfer.resumed,
        sizeBytes: partStat.size,
      });

      return {
        modelId: entry.id,
        filePath: finalPath,
        sizeBytes: partStat.size,
        sha256: actualSha256.toLowerCase(),
        source: transfer.source,
        resumed: transfer.resumed,
        snapshot: this.getCatalogSnapshot(),
      };
    } finally {
      this.activeDownloads.delete(modelId);
      resolveSettled();
    }
  }

  private async downloadWithFailover(
    entry: LocalModelCatalogEntry,
    partPath: string,
    activeState: ActiveDownloadState,
  ): Promise<{
    source: LocalModelDownloadSource;
    resumed: boolean;
    totalBytes: number;
    sha256: string | null;
  }> {
    const sources: ReadonlyArray<{ source: LocalModelDownloadSource; url: string }> = [
      { source: 'primary', url: entry.primaryUrl },
      { source: 'fallback', url: entry.fallbackUrl },
    ];

    let lastError: unknown = null;

    for (const candidate of sources) {
      if (activeState.cancelledByUser || activeState.controller.signal.aborted) {
        this.emitCancelled(entry.id, activeState);
        throw new AppError(
          `已取消 ${entry.displayName} 下载`,
          ErrorCode.LOCAL_MODEL_DOWNLOAD_ABORTED,
        );
      }

      try {
        const result = await this.downloadFromSource(
          entry,
          candidate.source,
          candidate.url,
          partPath,
          activeState,
        );
        return { source: candidate.source, ...result };
      } catch (err) {
        if (activeState.cancelledByUser || activeState.controller.signal.aborted) {
          this.emitCancelled(entry.id, activeState);
          throw new AppError(
            `已取消 ${entry.displayName} 下载`,
            ErrorCode.LOCAL_MODEL_DOWNLOAD_ABORTED,
          );
        }
        lastError = err;
        this.logger.warn('Local model download source failed:', {
          modelId: entry.id,
          source: candidate.source,
          reason: err instanceof Error ? err.message : String(err),
        });
      }
    }

    const detail = lastError instanceof Error ? lastError.message : String(lastError ?? '未知错误');
    const message = `下载 ${entry.displayName} 失败（主源与备用源均不可用）：${detail}`;
    this.emitProgress({
      modelId: entry.id,
      phase: 'error',
      source: 'fallback',
      percent: activeState.progress.percent,
      transferredBytes: activeState.progress.transferredBytes,
      totalBytes: activeState.progress.totalBytes,
      bytesPerSecond: 0,
      error: message,
      errorCode: ErrorCode.LOCAL_MODEL_DOWNLOAD_FAILED,
    });
    throw new AppError(message, ErrorCode.LOCAL_MODEL_DOWNLOAD_FAILED);
  }

  private emitCancelled(modelId: string, activeState: ActiveDownloadState): void {
    this.emitProgress({
      modelId,
      phase: 'cancelled',
      source: activeState.progress.source,
      percent: activeState.progress.percent,
      transferredBytes: activeState.progress.transferredBytes,
      totalBytes: activeState.progress.totalBytes,
      bytesPerSecond: 0,
    });
  }

  private async downloadFromSource(
    entry: LocalModelCatalogEntry,
    source: LocalModelDownloadSource,
    url: string,
    partPath: string,
    activeState: ActiveDownloadState,
  ): Promise<{ resumed: boolean; totalBytes: number; sha256: string | null }> {
    let existingPartBytes = this.getPartSize(entry);
    let response = await this.requestUrl(url, existingPartBytes, activeState.controller.signal);

    // 若本地 .part 长度超出服务端文件导致 416，清理分片后重新全量拉取
    if (response.status === 416 && existingPartBytes > 0) {
      await fs.promises.rm(partPath, { force: true });
      existingPartBytes = 0;
      response = await this.requestUrl(url, 0, activeState.controller.signal);
    }

    if (!response.ok && response.status !== 206) {
      throw new Error(`HTTP ${response.status}`);
    }
    if (!response.body) {
      throw new Error('响应流为空');
    }

    const resumed = response.status === 206 && existingPartBytes > 0;
    const contentLength = parseContentLength(response.headers.get('content-length'));
    const rangeTotal = resumed
      ? parseTotalFromContentRange(response.headers.get('content-range'))
      : null;

    const totalBytes = resumed
      ? (rangeTotal ??
        (contentLength !== null ? existingPartBytes + contentLength : entry.sizeBytes))
      : (contentLength ?? entry.sizeBytes);

    let transferredBytes = resumed ? existingPartBytes : 0;
    const inlineHash = resumed ? null : crypto.createHash('sha256');
    const writeStream = fs.createWriteStream(partPath, {
      flags: resumed ? 'a' : 'w',
      highWaterMark: IO_HIGH_WATER_MARK,
    });
    // 持久挂载 error 记录器，覆盖非背压窗口内异步发出的写错误（如 ENOSPC），防止未监听 error 导致主进程崩溃
    let writeError: Error | null = null;
    const recordWriteError = (err: Error) => {
      writeError ??= err;
    };
    writeStream.on('error', recordWriteError);
    const reader = response.body.getReader();

    let lastEmitAt = 0;
    let speedSampleAt = this.nowFn();
    let speedSampleBytes = transferredBytes;
    let lastBytesPerSecond = 0;

    const pushProgress = (force: boolean) => {
      const now = this.nowFn();
      if (!force && this.progressThrottleMs > 0 && now - lastEmitAt < this.progressThrottleMs) {
        return;
      }
      const elapsedSec = Math.max(0.001, (now - speedSampleAt) / 1000);
      const deltaBytes = Math.max(0, transferredBytes - speedSampleBytes);
      if (deltaBytes > 0 || force) {
        lastBytesPerSecond = Math.round(deltaBytes / elapsedSec);
        speedSampleAt = now;
        speedSampleBytes = transferredBytes;
      }
      const percent =
        totalBytes > 0 ? Math.min(100, Math.round((transferredBytes / totalBytes) * 1000) / 10) : 0;

      activeState.progress = {
        phase: 'downloading',
        source,
        percent,
        transferredBytes,
        totalBytes,
        bytesPerSecond: lastBytesPerSecond,
      };
      lastEmitAt = now;
      this.emitProgress({
        modelId: entry.id,
        ...activeState.progress,
      });
    };

    pushProgress(true);

    try {
      while (true) {
        if (writeError) throw writeError;
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          inlineHash?.update(value);
          await writeChunkWithBackpressure(writeStream, value);
          if (writeError) throw writeError;
          transferredBytes += value.byteLength;
          pushProgress(false);
        }
      }
      if (writeError) throw writeError;
      await closeWriteStream(writeStream);
      pushProgress(true);
      return {
        resumed,
        totalBytes: transferredBytes,
        sha256: inlineHash ? inlineHash.digest('hex') : null,
      };
    } catch (err) {
      try {
        await reader.cancel();
      } catch {
        // ignore cancel error
      }
      await abortWriteStream(writeStream);
      throw err;
    } finally {
      writeStream.off('error', recordWriteError);
    }
  }

  private async requestUrl(
    url: string,
    offsetBytes: number,
    signal: AbortSignal,
  ): Promise<Response> {
    const headers: Record<string, string> = {};
    if (offsetBytes > 0) {
      headers.Range = `bytes=${offsetBytes}-`;
    }
    return await this.fetchFn(url, {
      method: 'GET',
      headers,
      signal,
    });
  }

  public cancelDownload(modelId: string): LocalModelCancelResult {
    const active = this.activeDownloads.get(modelId);
    if (!active) {
      return { modelId, cancelled: false };
    }
    active.cancelledByUser = true;
    active.controller.abort();
    return { modelId, cancelled: true };
  }

  public async deleteModel(modelId: string): Promise<LocalModelDeleteResult> {
    const entry = this.requireCatalogEntry(modelId);

    const active = this.activeDownloads.get(modelId);
    if (active) {
      active.cancelledByUser = true;
      active.controller.abort();
      // 等待在途写入流彻底关闭后再删 .part，防止 Windows EBUSY 文件句柄占用
      await active.settled;
    }

    const finalPath = this.getModelFilePath(entry);
    const partPath = this.getPartFilePath(entry);
    const existedBefore = fs.existsSync(finalPath) || fs.existsSync(partPath);

    await fs.promises.rm(finalPath, { force: true });
    await fs.promises.rm(partPath, { force: true });

    const manifest = this.readManifest(true);
    const hadManifest = Boolean(manifest.models[modelId]);
    if (hadManifest) {
      delete manifest.models[modelId];
      this.writeManifest(manifest);
    } else {
      this.invalidateInstalledCache();
    }

    // 级联回退：若 primaryModel 或 judgeModel 引用了该被删模型则自动安全回退
    const updatedConfig = this.configService.reconcileRemovedLocalModel(modelId);
    const snapshot = this.getCatalogSnapshot();

    this.logger.info('Local model deleted:', {
      modelId,
      deleted: existedBefore || hadManifest,
    });

    return {
      modelId,
      deleted: existedBefore || hadManifest,
      snapshot,
      config: updatedConfig,
    };
  }
}

export const localModelDownloadService = new LocalModelDownloadService();
