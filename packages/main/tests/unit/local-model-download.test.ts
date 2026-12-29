import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ErrorCode } from '@app/shared/constants/error-codes';
import type { LocalModelCatalogEntry } from '@app/shared/constants/local-models';
import { LOCAL_LLM_PROVIDER_ID } from '@app/shared/constants/model-presets';
import type { LocalModelProgressEvent } from '@app/shared/schemas/local-model';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfigStore } from '../../src/modules/config.module';
import { ConfigService, type SecretStoreLike } from '../../src/services/config.service';
import { LocalModelDownloadService } from '../../src/services/local-model-download.service';

vi.mock('electron', () => ({
  app: {
    getPath: vi.fn(() => os.tmpdir()),
  },
}));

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

vi.mock('../../src/modules/tray.module', () => ({
  getTrayManager: () => ({ updateLanguage: vi.fn() }),
}));

vi.mock('../../src/modules/capture-supervisor.module', () => ({
  getCaptureSupervisorModule: () => ({ setDotAppearance: vi.fn() }),
}));

vi.mock('../../src/services/auto-launch.service', () => ({
  autoLaunchService: { setAutoLaunch: vi.fn() },
}));

function sha256Of(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function makeStreamResponse(
  chunks: Buffer[],
  init: { status?: number; headers?: Record<string, string> } = {},
): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(new Uint8Array(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: init.status ?? 200,
    headers: init.headers,
  });
}

function createFakeSecrets(): SecretStoreLike {
  const keys = new Map<string, string>();
  return {
    getDeviceId: () => 'dev-test',
    isSettingMigrated: () => true,
    markSettingMigrated: () => {},
    getProviderKey: (id) => keys.get(id) ?? '',
    setProviderKey: (id, key) => {
      if (key) keys.set(id, key);
      else keys.delete(id);
    },
    clearProviderKey: (id) => {
      keys.delete(id);
    },
    clearAllSecrets: () => {
      keys.clear();
    },
  };
}

describe('LocalModelDownloadService（#108 端侧模型按需下载与管理）', () => {
  let tmpDir: string;
  let modelsDir: string;
  let payload2b: Buffer;
  let payload4b: Buffer;
  let testCatalog: LocalModelCatalogEntry[];

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snapword-local-models-'));
    modelsDir = path.join(tmpDir, 'models');
    payload2b = Buffer.from('QWEN35-2B-WEIGHTS-'.repeat(64));
    payload4b = Buffer.from('QWEN35-4B-WEIGHTS-'.repeat(128));
    testCatalog = [
      {
        id: 'qwen3.5-2b',
        displayName: 'Qwen3.5-2B',
        tier: 'lightweight',
        quantization: 'Q4_K_M',
        capabilities: ['translate', 'judge'],
        sizeBytes: payload2b.length,
        recommendedHardware: '8GB+ 内存',
        sha256: sha256Of(payload2b),
        primaryUrl: 'https://modelscope.cn/models/test/qwen3.5-2b.gguf',
        fallbackUrl: 'https://huggingface.co/test/qwen3.5-2b.gguf',
        fileName: 'Qwen3.5-2B-Q4_K_M.gguf',
      },
      {
        id: 'qwen3.5-4b',
        displayName: 'Qwen3.5-4B',
        tier: 'balanced',
        quantization: 'Q4_K_M',
        capabilities: ['translate', 'judge'],
        sizeBytes: payload4b.length,
        recommendedHardware: '16GB+ 内存',
        sha256: sha256Of(payload4b),
        primaryUrl: 'https://modelscope.cn/models/test/qwen3.5-4b.gguf',
        fallbackUrl: 'https://huggingface.co/test/qwen3.5-4b.gguf',
        fileName: 'Qwen3.5-4B-Q4_K_M.gguf',
      },
    ];
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('非背压写入窗口内异步触发 WriteStream error（如 ENOSPC）时按下载失败收敛，不抛出未捕获异常', async () => {
    class FailingWriteStream extends EventEmitter {
      closed = false;
      write(): boolean {
        // write 返回 true（不进入背压分支），随后在异步微任务中发出磁盘写错误
        queueMicrotask(() => {
          this.emit('error', new Error('ENOSPC: no space left on device'));
        });
        return true;
      }
      end(): void {
        this.closed = true;
        queueMicrotask(() => this.emit('close'));
      }
      destroy(): void {
        this.closed = true;
        queueMicrotask(() => this.emit('close'));
      }
    }

    const spy = vi
      .spyOn(fs, 'createWriteStream')
      .mockImplementation(() => new FailingWriteStream() as unknown as fs.WriteStream);

    const fetchFn = vi.fn(async () =>
      makeStreamResponse([payload2b], {
        status: 200,
        headers: { 'content-length': String(payload2b.length) },
      }),
    );

    const service = new LocalModelDownloadService({
      modelsDir,
      catalog: testCatalog,
      fetchFn: fetchFn as unknown as typeof fetch,
      diskSpaceChecker: async () => payload2b.length * 10,
      progressThrottleMs: 0,
    });

    await expect(service.downloadModel('qwen3.5-2b')).rejects.toMatchObject({
      code: ErrorCode.LOCAL_MODEL_DOWNLOAD_FAILED,
      message: expect.stringContaining('ENOSPC'),
    });
    expect(spy).toHaveBeenCalled();
    expect(fs.existsSync(path.join(modelsDir, testCatalog[0].fileName))).toBe(false);
  });

  it('磁盘剩余空间不足模型体积 1.2 倍时拦截下载并返回明确中文错误码', async () => {
    const fetchFn = vi.fn();
    const required = Math.ceil(payload2b.length * 1.2);
    const service = new LocalModelDownloadService({
      modelsDir,
      catalog: testCatalog,
      fetchFn: fetchFn as unknown as typeof fetch,
      diskSpaceChecker: async () => required - 1,
    });

    await expect(service.downloadModel('qwen3.5-2b')).rejects.toMatchObject({
      code: ErrorCode.LOCAL_MODEL_INSUFFICIENT_DISK_SPACE,
      message: expect.stringContaining('磁盘空间不足'),
    });
    expect(fetchFn).not.toHaveBeenCalled();
    expect(fs.existsSync(path.join(modelsDir, 'Qwen3.5-2B-Q4_K_M.gguf.part'))).toBe(false);
  });

  it('从主源下载、推送进度、流式校验 SHA-256 并原子改名落盘，且双重核验本地文件存在性', async () => {
    const half = Math.floor(payload2b.length / 2);
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toBe(testCatalog[0].primaryUrl);
      return makeStreamResponse([payload2b.subarray(0, half), payload2b.subarray(half)], {
        status: 200,
        headers: { 'content-length': String(payload2b.length) },
      });
    });

    const service = new LocalModelDownloadService({
      modelsDir,
      catalog: testCatalog,
      fetchFn: fetchFn as unknown as typeof fetch,
      diskSpaceChecker: async () => payload2b.length * 10,
      progressThrottleMs: 0,
    });

    const events: LocalModelProgressEvent[] = [];
    const unsubscribe = service.onProgress((event) => events.push(event));

    const result = await service.downloadModel('qwen3.5-2b');
    unsubscribe();

    const finalPath = path.join(modelsDir, testCatalog[0].fileName);
    const partPath = `${finalPath}.part`;

    expect(result.modelId).toBe('qwen3.5-2b');
    expect(result.filePath).toBe(finalPath);
    expect(result.sizeBytes).toBe(payload2b.length);
    expect(result.sha256).toBe(testCatalog[0].sha256);
    expect(result.source).toBe('primary');
    expect(result.resumed).toBe(false);

    expect(fs.existsSync(finalPath)).toBe(true);
    expect(fs.existsSync(partPath)).toBe(false);
    expect(fs.readFileSync(finalPath)).toEqual(payload2b);

    expect(events.some((e) => e.phase === 'downloading' && e.source === 'primary')).toBe(true);
    expect(events.some((e) => e.phase === 'verifying')).toBe(true);
    expect(events.at(-1)).toMatchObject({
      modelId: 'qwen3.5-2b',
      phase: 'completed',
      percent: 100,
      transferredBytes: payload2b.length,
    });

    expect(service.listInstalledModelIds()).toEqual(['qwen3.5-2b']);
    expect(service.resolveInstalledModelPath('qwen3.5-2b')).toBe(finalPath);
    expect(service.getCatalogSnapshot().totalInstalledBytes).toBe(payload2b.length);

    // 手工删除磁盘文件后，经外部核验刷新（getCatalogSnapshot / refreshInstalledCache）立即感知未安装（防止 manifest 与磁盘漂移）
    fs.unlinkSync(finalPath);
    expect(service.getCatalogSnapshot().models[0].status).toBe('not_installed');
    expect(service.listInstalledModelIds()).toEqual([]);
    expect(service.resolveInstalledModelPath('qwen3.5-2b')).toBeNull();
  });

  it('ModelScope 主源失败时自动故障转移至 HuggingFace 备源完成下载', async () => {
    const requestedUrls: string[] = [];
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url === testCatalog[0].primaryUrl) {
        return new Response('Service Unavailable', { status: 503 });
      }
      return makeStreamResponse([payload2b], {
        status: 200,
        headers: { 'content-length': String(payload2b.length) },
      });
    });

    const service = new LocalModelDownloadService({
      modelsDir,
      catalog: testCatalog,
      fetchFn: fetchFn as unknown as typeof fetch,
      diskSpaceChecker: async () => payload2b.length * 10,
      progressThrottleMs: 0,
    });

    const result = await service.downloadModel('qwen3.5-2b');

    expect(requestedUrls).toEqual([testCatalog[0].primaryUrl, testCatalog[0].fallbackUrl]);
    expect(result.source).toBe('fallback');
    expect(service.listInstalledModelIds()).toEqual(['qwen3.5-2b']);
  });

  it('存在 .part 分片时携带 HTTP Range 请求：206 续传追加合并并通过 SHA-256 校验', async () => {
    fs.mkdirSync(modelsDir, { recursive: true });
    const splitAt = 300;
    const partPath = path.join(modelsDir, `${testCatalog[0].fileName}.part`);
    fs.writeFileSync(partPath, payload2b.subarray(0, splitAt));

    let receivedRangeHeader: string | null = null;
    const fetchFn = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      receivedRangeHeader = headers.get('Range');
      return makeStreamResponse([payload2b.subarray(splitAt)], {
        status: 206,
        headers: {
          'content-length': String(payload2b.length - splitAt),
          'content-range': `bytes ${splitAt}-${payload2b.length - 1}/${payload2b.length}`,
        },
      });
    });

    const service = new LocalModelDownloadService({
      modelsDir,
      catalog: testCatalog,
      fetchFn: fetchFn as unknown as typeof fetch,
      diskSpaceChecker: async () => payload2b.length * 10,
      progressThrottleMs: 0,
    });

    const result = await service.downloadModel('qwen3.5-2b');

    expect(receivedRangeHeader).toBe(`bytes=${splitAt}-`);
    expect(result.resumed).toBe(true);
    expect(fs.readFileSync(result.filePath)).toEqual(payload2b);
  });

  it('存在 .part 分片但服务端返回 200 时自动截断重写完整文件', async () => {
    fs.mkdirSync(modelsDir, { recursive: true });
    const partPath = path.join(modelsDir, `${testCatalog[0].fileName}.part`);
    fs.writeFileSync(partPath, Buffer.from('stale-prefix-bytes'));

    const fetchFn = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      expect(headers.get('Range')).toBe('bytes=18-');
      return makeStreamResponse([payload2b], {
        status: 200,
        headers: { 'content-length': String(payload2b.length) },
      });
    });

    const service = new LocalModelDownloadService({
      modelsDir,
      catalog: testCatalog,
      fetchFn: fetchFn as unknown as typeof fetch,
      diskSpaceChecker: async () => payload2b.length * 10,
      progressThrottleMs: 0,
    });

    const result = await service.downloadModel('qwen3.5-2b');

    expect(result.resumed).toBe(false);
    expect(fs.readFileSync(result.filePath)).toEqual(payload2b);
  });

  it('取消进行中的下载时立即中止请求、不切换备源、发出 cancelled 事件并保留 .part 以便续传', async () => {
    let releaseFirstChunk: (() => void) | null = null;
    const firstChunkWritten = new Promise<void>((resolve) => {
      releaseFirstChunk = resolve;
    });

    const fetchFn = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const signal = init?.signal;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(payload2b.subarray(0, 128)));
          releaseFirstChunk?.();
          signal?.addEventListener('abort', () => {
            controller.error(new DOMException('Aborted', 'AbortError'));
          });
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'content-length': String(payload2b.length) },
      });
    });

    const service = new LocalModelDownloadService({
      modelsDir,
      catalog: testCatalog,
      fetchFn: fetchFn as unknown as typeof fetch,
      diskSpaceChecker: async () => payload2b.length * 10,
      progressThrottleMs: 0,
    });

    const events: LocalModelProgressEvent[] = [];
    service.onProgress((e) => events.push(e));

    const downloadPromise = service.downloadModel('qwen3.5-2b');
    await firstChunkWritten;
    // 等待第一块写入完成
    await new Promise((r) => setTimeout(r, 20));

    const cancelResult = service.cancelDownload('qwen3.5-2b');
    expect(cancelResult).toEqual({ modelId: 'qwen3.5-2b', cancelled: true });

    await expect(downloadPromise).rejects.toMatchObject({
      code: ErrorCode.LOCAL_MODEL_DOWNLOAD_ABORTED,
    });
    // 取消下载不得切换备源重试
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(events.some((e) => e.phase === 'cancelled')).toBe(true);
    // 保留 .part 分片用于后续断点续传
    const partPath = path.join(modelsDir, `${testCatalog[0].fileName}.part`);
    expect(fs.existsSync(partPath)).toBe(true);
    expect(fs.statSync(partPath).size).toBeGreaterThan(0);
    // 再次取消已结束的任务返回 cancelled: false
    expect(service.cancelDownload('qwen3.5-2b')).toEqual({
      modelId: 'qwen3.5-2b',
      cancelled: false,
    });
  });

  it('SHA-256 校验失败时自动删除损坏 .part 文件并返回明确错误码', async () => {
    const corrupted = Buffer.from('CORRUPTED-DATA-NOT-MATCHING-SHA256');
    const fetchFn = vi.fn(async () =>
      makeStreamResponse([corrupted], {
        status: 200,
        headers: { 'content-length': String(corrupted.length) },
      }),
    );

    const service = new LocalModelDownloadService({
      modelsDir,
      catalog: testCatalog,
      fetchFn: fetchFn as unknown as typeof fetch,
      diskSpaceChecker: async () => payload2b.length * 10,
      progressThrottleMs: 0,
    });

    const events: LocalModelProgressEvent[] = [];
    service.onProgress((e) => events.push(e));

    await expect(service.downloadModel('qwen3.5-2b')).rejects.toMatchObject({
      code: ErrorCode.LOCAL_MODEL_CHECKSUM_MISMATCH,
    });

    const finalPath = path.join(modelsDir, testCatalog[0].fileName);
    const partPath = `${finalPath}.part`;
    expect(fs.existsSync(partPath)).toBe(false);
    expect(fs.existsSync(finalPath)).toBe(false);
    expect(service.listInstalledModelIds()).toEqual([]);
    expect(events.at(-1)).toMatchObject({
      modelId: 'qwen3.5-2b',
      phase: 'error',
      errorCode: ErrorCode.LOCAL_MODEL_CHECKSUM_MISMATCH,
    });
  });

  it('删除已安装模型同步回收文件并级联回退 ConfigService 的 primaryModel / judgeModel 场景指派', async () => {
    const cfgDir = path.join(tmpDir, 'cfg');
    fs.mkdirSync(cfgDir, { recursive: true });
    const store = new ConfigStore(cfgDir);
    const configService = new ConfigService({
      store,
      secrets: createFakeSecrets(),
    });

    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const data = url.includes('2b') ? payload2b : payload4b;
      return makeStreamResponse([data], {
        status: 200,
        headers: { 'content-length': String(data.length) },
      });
    });

    const service = new LocalModelDownloadService({
      modelsDir,
      catalog: testCatalog,
      fetchFn: fetchFn as unknown as typeof fetch,
      diskSpaceChecker: async () => payload4b.length * 10,
      configService,
      progressThrottleMs: 0,
    });
    configService.setLocalModelsResolver(() => service.listInstalledModelIds());

    await service.downloadModel('qwen3.5-2b');
    await service.downloadModel('qwen3.5-4b');

    const localProviderBefore = configService
      .getConfig()
      .providers.find((p) => p.id === LOCAL_LLM_PROVIDER_ID);
    expect(localProviderBefore?.models).toEqual(['qwen3.5-2b', 'qwen3.5-4b']);

    // 指派 2B 为主翻译模型、4B 为语境决策模型
    configService.updateModelAssignments({
      primaryModel: { providerId: LOCAL_LLM_PROVIDER_ID, modelId: 'qwen3.5-2b' },
      judgeModel: { providerId: LOCAL_LLM_PROVIDER_ID, modelId: 'qwen3.5-4b' },
    });

    // 删除 4B：仅 judgeModel 回退 null（跟随主翻译模型），primaryModel 保留 2B
    const del4b = await service.deleteModel('qwen3.5-4b');
    expect(del4b.deleted).toBe(true);
    expect(fs.existsSync(path.join(modelsDir, testCatalog[1].fileName))).toBe(false);
    expect(del4b.config.primaryModel).toEqual({
      providerId: LOCAL_LLM_PROVIDER_ID,
      modelId: 'qwen3.5-2b',
    });
    expect(del4b.config.judgeModel).toBeNull();
    expect(del4b.config.providers.find((p) => p.id === LOCAL_LLM_PROVIDER_ID)?.models).toEqual([
      'qwen3.5-2b',
    ]);

    // 删除 2B：primaryModel 回退 null，snapword-local.models 清空
    const del2b = await service.deleteModel('qwen3.5-2b');
    expect(del2b.deleted).toBe(true);
    expect(del2b.config.primaryModel).toBeNull();
    expect(del2b.config.judgeModel).toBeNull();
    expect(del2b.config.providers.find((p) => p.id === LOCAL_LLM_PROVIDER_ID)?.models).toEqual([]);
  });

  it('拒绝未知模型 ID 与同模型并发重复下载', async () => {
    const streamGate: { finish: (() => void) | null } = { finish: null };
    const fetchFn = vi.fn(async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          streamGate.finish = () => {
            controller.enqueue(new Uint8Array(payload2b));
            controller.close();
          };
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'content-length': String(payload2b.length) },
      });
    });

    const service = new LocalModelDownloadService({
      modelsDir,
      catalog: testCatalog,
      fetchFn: fetchFn as unknown as typeof fetch,
      diskSpaceChecker: async () => payload2b.length * 10,
    });

    await expect(service.downloadModel('non-existent')).rejects.toMatchObject({
      code: ErrorCode.LOCAL_MODEL_NOT_FOUND,
    });

    const first = service.downloadModel('qwen3.5-2b');
    await vi.waitFor(() => expect(streamGate.finish).not.toBeNull());

    await expect(service.downloadModel('qwen3.5-2b')).rejects.toMatchObject({
      code: ErrorCode.LOCAL_MODEL_DOWNLOAD_IN_PROGRESS,
    });

    streamGate.finish?.();
    await first;
  });

  it('主源与备源均失败时返回 LOCAL_MODEL_DOWNLOAD_FAILED 并推送 error 事件', async () => {
    const fetchFn = vi.fn(async () => new Response('Bad Gateway', { status: 502 }));
    const service = new LocalModelDownloadService({
      modelsDir,
      catalog: testCatalog,
      fetchFn: fetchFn as unknown as typeof fetch,
      diskSpaceChecker: async () => payload2b.length * 10,
      progressThrottleMs: 0,
    });

    const events: LocalModelProgressEvent[] = [];
    service.onProgress((e) => events.push(e));

    await expect(service.downloadModel('qwen3.5-2b')).rejects.toMatchObject({
      code: ErrorCode.LOCAL_MODEL_DOWNLOAD_FAILED,
    });
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(events.at(-1)).toMatchObject({
      modelId: 'qwen3.5-2b',
      phase: 'error',
      errorCode: ErrorCode.LOCAL_MODEL_DOWNLOAD_FAILED,
    });
  });

  it('下载进度事件按节流间隔收敛，不逐分片高频轰炸，同时保证首尾与阶段切换必达', async () => {
    const chunks = [
      payload2b.subarray(0, 100),
      payload2b.subarray(100, 200),
      payload2b.subarray(200, 300),
      payload2b.subarray(300),
    ];
    let currentTime = 1_000;
    const fetchFn = vi.fn(async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of chunks) {
            controller.enqueue(new Uint8Array(chunk));
          }
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'content-length': String(payload2b.length) },
      });
    });

    const service = new LocalModelDownloadService({
      modelsDir,
      catalog: testCatalog,
      fetchFn: fetchFn as unknown as typeof fetch,
      diskSpaceChecker: async () => payload2b.length * 10,
      progressThrottleMs: 500,
      nowFn: () => currentTime,
    });

    const events: LocalModelProgressEvent[] = [];
    service.onProgress((e) => {
      events.push(e);
      // 模拟微小时钟前进（始终小于 500ms 节流窗）
      currentTime += 10;
    });

    await service.downloadModel('qwen3.5-2b');

    const downloadingEvents = events.filter((e) => e.phase === 'downloading');
    // 只有开局 0% 与结尾 100% 强制推送，中间 3 个分片均被节流窗折叠
    expect(downloadingEvents).toHaveLength(2);
    expect(downloadingEvents[0].percent).toBe(0);
    expect(downloadingEvents[1].percent).toBe(100);
    expect(events.some((e) => e.phase === 'verifying')).toBe(true);
    expect(events.at(-1)?.phase).toBe('completed');
  });

  it('热路径缓存：listInstalledModelIds/resolveInstalledModelPath 命中内存缓存零重复同步 IO，写入/删除自动失效且支持 refreshInstalledCache', async () => {
    const fetchFn = vi.fn(async () =>
      makeStreamResponse([payload2b], {
        status: 200,
        headers: { 'content-length': String(payload2b.length) },
      }),
    );
    const service = new LocalModelDownloadService({
      modelsDir,
      catalog: testCatalog,
      fetchFn: fetchFn as unknown as typeof fetch,
      diskSpaceChecker: async () => payload2b.length * 10,
      progressThrottleMs: 0,
    });

    await service.downloadModel('qwen3.5-2b');

    const readSpy = vi.spyOn(fs, 'readFileSync');
    const statSpy = vi.spyOn(fs, 'statSync');
    try {
      // 首次查询命中 downloadModel 末尾 getCatalogSnapshot 填充的内存缓存，后续高频调用零磁盘同步 IO
      expect(service.listInstalledModelIds()).toEqual(['qwen3.5-2b']);
      expect(service.listInstalledModelIds()).toEqual(['qwen3.5-2b']);
      expect(service.resolveInstalledModelPath('qwen3.5-2b')).toBe(
        path.join(modelsDir, testCatalog[0].fileName),
      );
      expect(readSpy).not.toHaveBeenCalled();
      expect(statSpy).not.toHaveBeenCalled();

      // 主动 refreshInstalledCache 触发磁盘核验并感知外部删除
      fs.unlinkSync(path.join(modelsDir, testCatalog[0].fileName));
      expect(service.refreshInstalledCache()).toEqual([]);
      expect(readSpy).toHaveBeenCalledTimes(1);
      expect(service.resolveInstalledModelPath('qwen3.5-2b')).toBeNull();
    } finally {
      readSpy.mockRestore();
      statSpy.mockRestore();
    }
  });

  it('全新下载边写边算 SHA-256 免二次全盘重读（1MB 缓冲），删除在途下载先等写入流关闭再清理 .part', async () => {
    const createReadStreamSpy = vi.spyOn(fs, 'createReadStream');
    const createWriteStreamSpy = vi.spyOn(fs, 'createWriteStream');

    try {
      const fetchFn = vi.fn(async () =>
        makeStreamResponse([payload2b.subarray(0, 256), payload2b.subarray(256)], {
          status: 200,
          headers: { 'content-length': String(payload2b.length) },
        }),
      );
      const service = new LocalModelDownloadService({
        modelsDir,
        catalog: testCatalog,
        fetchFn: fetchFn as unknown as typeof fetch,
        diskSpaceChecker: async () => payload2b.length * 10,
        progressThrottleMs: 0,
      });

      const res = await service.downloadModel('qwen3.5-2b');
      expect(res.sha256).toBe(testCatalog[0].sha256);
      // 非断点续传边写边哈希，不调用 createReadStream 二次重读
      expect(createReadStreamSpy).not.toHaveBeenCalled();
      expect(createWriteStreamSpy).toHaveBeenCalledWith(
        expect.stringContaining('.part'),
        expect.objectContaining({ flags: 'w', highWaterMark: 1024 * 1024 }),
      );
    } finally {
      createReadStreamSpy.mockRestore();
      createWriteStreamSpy.mockRestore();
    }

    // 删除正在下载中的模型：必须等待写入流彻底关闭后再删 .part（无 Windows EBUSY）
    let firstChunkReady!: () => void;
    const firstChunkPromise = new Promise<void>((resolve) => {
      firstChunkReady = resolve;
    });
    const inFlightFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const signal = init?.signal;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(payload4b.subarray(0, 256)));
          firstChunkReady();
          signal?.addEventListener('abort', () => {
            controller.error(new DOMException('Aborted', 'AbortError'));
          });
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'content-length': String(payload4b.length) },
      });
    });

    const cfgDir = path.join(tmpDir, 'cfg-inflight-del');
    fs.mkdirSync(cfgDir, { recursive: true });
    const configService = new ConfigService({
      store: new ConfigStore(cfgDir),
      secrets: createFakeSecrets(),
    });
    const service2 = new LocalModelDownloadService({
      modelsDir,
      catalog: testCatalog,
      fetchFn: inFlightFetch as unknown as typeof fetch,
      diskSpaceChecker: async () => payload4b.length * 10,
      configService,
      progressThrottleMs: 0,
    });

    const downloadPromise = service2.downloadModel('qwen3.5-4b');
    const downloadRejection = downloadPromise.catch((err) => err);
    await firstChunkPromise;
    await new Promise((r) => setTimeout(r, 15));

    const deleteRes = await service2.deleteModel('qwen3.5-4b');
    expect(await downloadRejection).toMatchObject({
      code: ErrorCode.LOCAL_MODEL_DOWNLOAD_ABORTED,
    });
    expect(deleteRes.deleted).toBe(true);
    expect(fs.existsSync(path.join(modelsDir, `${testCatalog[1].fileName}.part`))).toBe(false);
  });
});
