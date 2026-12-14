import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import type {
  LocalLlmAccelerator,
  LocalLlmErrorCode,
  LocalLlmFinishReason,
  LocalLlmGpuPreference,
  LocalLlmMainMessage,
  LocalLlmServiceMessage,
  LocalLlmServiceState,
  LocalLlmStatusResultMessage,
} from '@app/local-llm-service';
import type { TestConnectionResult } from '@app/shared/schemas/config';
import { utilityProcess } from 'electron';
import type { AppModule } from '../AppModule';
import { appLifecycle } from '../lifecycle';
import type { ModuleContext } from '../ModuleContext';
import type { UtilityProcessForkFn, UtilityProcessLike } from './capture-supervisor.module';
import { getLogManager } from './log.module';

/** 与 `@app/local-llm-service` 协议版本保持静态类型一致（零运行时 import） */
const LOCAL_LLM_PROTOCOL_VERSION: LocalLlmMainMessage['protocolVersion'] = 1;

export type LocalLlmSupervisorErrorCode =
  | LocalLlmErrorCode
  | 'MODEL_NOT_INSTALLED'
  | 'HANDSHAKE_TIMEOUT'
  | 'PROTOCOL_VERSION_MISMATCH'
  | 'FORK_FAILED'
  | 'PROCESS_EXITED'
  | 'TIMEOUT'
  | 'SERVICE_STOPPED';

export class LocalLlmSupervisorError extends Error {
  public readonly code: LocalLlmSupervisorErrorCode;
  public readonly retryable: boolean;
  public readonly fallbackToCpuSuggested: boolean;

  constructor(
    code: LocalLlmSupervisorErrorCode,
    message: string,
    options?: {
      retryable?: boolean;
      fallbackToCpuSuggested?: boolean;
      cause?: unknown;
    },
  ) {
    super(message, options?.cause ? { cause: options.cause } : undefined);
    this.name = 'LocalLlmSupervisorError';
    this.code = code;
    this.retryable = options?.retryable ?? false;
    this.fallbackToCpuSuggested = options?.fallbackToCpuSuggested ?? false;
  }
}

export type LocalModelPathResolver = (modelId: string) => string | null;
export type LocalInstalledModelsResolver = () => readonly string[];

export interface LocalLlmSupervisorOptions {
  servicePath?: string;
  forkFn?: UtilityProcessForkFn;
  resolveModelPath?: LocalModelPathResolver;
  listInstalledModels?: LocalInstalledModelsResolver;
  gpuPreference?: LocalLlmGpuPreference;
  contextSize?: number;
  handshakeTimeoutMs?: number;
  loadModelTimeoutMs?: number;
  shutdownTimeoutMs?: number;
}

export interface LocalLlmSupervisorGenerateInput {
  modelId: string;
  modelPath?: string;
  systemPrompt?: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
  disableThinking?: boolean;
  jsonSchema?: Record<string, unknown>;
  stream?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
  onChunk?: (delta: string) => void;
}

export interface LocalLlmSupervisorGenerateResult {
  text: string;
  accelerator: LocalLlmAccelerator;
  elapsedMs: number;
  finishReason: LocalLlmFinishReason;
}

export interface LocalLlmLoadResult {
  modelId: string;
  accelerator: LocalLlmAccelerator;
  loadTimeMs: number;
  isMock: boolean;
  alreadyLoaded: boolean;
}

export interface LocalLlmSupervisorSnapshot {
  running: boolean;
  ready: boolean;
  state: LocalLlmServiceState | 'stopped';
  isMock: boolean;
  accelerator: LocalLlmAccelerator | null;
  activeModelId: string | null;
}

interface PendingLoad {
  resolve: (result: LocalLlmLoadResult) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface PendingUnload {
  resolve: (previousModelId: string | null) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface PendingStatus {
  resolve: (status: LocalLlmStatusResultMessage) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface PendingGenerate {
  resolve: (result: LocalLlmSupervisorGenerateResult) => void;
  reject: (err: Error) => void;
  onChunk?: (delta: string) => void;
  timer: ReturnType<typeof setTimeout> | null;
  cleanupSignal: () => void;
}

function awaitWithAbortSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) {
    return promise;
  }
  if (signal.aborted) {
    return Promise.reject(
      new LocalLlmSupervisorError('ABORTED', '翻译已取消', {
        cause: signal.reason,
      }),
    );
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(
        new LocalLlmSupervisorError('ABORTED', '翻译已取消', {
          cause: signal.reason,
        }),
      );
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

function createEnvelope() {
  return {
    protocolVersion: LOCAL_LLM_PROTOCOL_VERSION,
    sentAt: new Date().toISOString(),
  };
}

export function formatLocalLlmAcceleratorLabel(accelerator: LocalLlmAccelerator | null): string {
  switch (accelerator) {
    case 'vulkan':
      return 'Vulkan GPU';
    case 'metal':
      return 'Metal GPU';
    case 'cuda':
      return 'CUDA GPU';
    case 'cpu':
      return 'CPU';
    case 'mock':
      return 'Mock 测试后端';
    default:
      return '未知后端';
  }
}

/**
 * LocalLlmSupervisorModule
 * 端侧推理子进程按需监督器（ADR-0015 / 工单 #107）：
 * - 冷启动不提前拉起子进程，首次翻译或连通测试按需 fork `@app/local-llm-service`；
 * - 严格按包名 `createRequire(__filename).resolve('@app/local-llm-service')` 定位入口，
 *   主进程运行时零 import `@app/local-llm-service` 值；
 * - 负责握手校验、按需加载模型（GPU 初始化失败自动回退 CPU）、流式分片转发、
 *   `AbortSignal` 实时透传 `abort`、连通性与状态检测以及应用退出优雅清理。
 */
export class LocalLlmSupervisorModule implements AppModule {
  private readonly logger = getLogManager().scoped('LocalLlmSupervisor');
  private readonly forkFn: UtilityProcessForkFn;
  private readonly servicePath: string;
  private readonly gpuPreference: LocalLlmGpuPreference;
  private readonly contextSize?: number;
  private readonly handshakeTimeoutMs: number;
  private readonly loadModelTimeoutMs: number;
  private readonly shutdownTimeoutMs: number;

  private resolveModelPathFn: LocalModelPathResolver;
  private listInstalledModelsFn: LocalInstalledModelsResolver;

  private child: UtilityProcessLike | null = null;
  private ready = false;
  private state: LocalLlmServiceState | 'stopped' = 'stopped';
  private isMock = false;
  private accelerator: LocalLlmAccelerator | null = null;
  private activeModelId: string | null = null;

  private isStopping = false;
  private isShutdownComplete = false;

  private startPromise: Promise<void> | null = null;
  private startResolve: (() => void) | null = null;
  private startReject: ((err: Error) => void) | null = null;
  private handshakeTimer: ReturnType<typeof setTimeout> | null = null;
  private shutdownResolve: (() => void) | null = null;

  private inFlightLoad: {
    modelId: string;
    promise: Promise<LocalLlmLoadResult>;
  } | null = null;

  private readonly pendingLoads = new Map<string, PendingLoad>();
  private readonly pendingUnloads = new Map<string, PendingUnload>();
  private readonly pendingStatuses = new Map<string, PendingStatus>();
  private readonly pendingGenerates = new Map<string, PendingGenerate>();

  constructor(options?: LocalLlmSupervisorOptions) {
    this.servicePath = options?.servicePath ?? '';
    this.forkFn =
      options?.forkFn ??
      ((m, a, o) => utilityProcess.fork(m, a ?? [], o ?? {}) as unknown as UtilityProcessLike);
    this.resolveModelPathFn = options?.resolveModelPath ?? (() => null);
    this.listInstalledModelsFn = options?.listInstalledModels ?? (() => []);
    this.gpuPreference = options?.gpuPreference ?? 'auto';
    this.contextSize = options?.contextSize;
    this.handshakeTimeoutMs = options?.handshakeTimeoutMs ?? 5_000;
    this.loadModelTimeoutMs = options?.loadModelTimeoutMs ?? 60_000;
    this.shutdownTimeoutMs = options?.shutdownTimeoutMs ?? 2_000;
  }

  /**
   * 仅挂载应用退出优雅清理钩子；冷启动不提前 fork 子进程（按需懒加载）。
   */
  public enable({ app: electronApp }: ModuleContext): void {
    if (typeof electronApp?.on === 'function') {
      electronApp.on('before-quit', (event) => {
        if (this.child && !this.isShutdownComplete) {
          if (!this.isStopping) {
            event.preventDefault();
            this.isStopping = true;
            void this.shutdown().finally(() => {
              this.isShutdownComplete = true;
              electronApp.quit();
            });
          } else {
            event.preventDefault();
          }
        }
      });
    }
  }

  /** 为 #108 本地模型管理器预留的解析器挂载接缝 */
  public setModelResolvers(resolvers: {
    resolveModelPath?: LocalModelPathResolver;
    listInstalledModels?: LocalInstalledModelsResolver;
  }): void {
    if (resolvers.resolveModelPath) {
      this.resolveModelPathFn = resolvers.resolveModelPath;
    }
    if (resolvers.listInstalledModels) {
      this.listInstalledModelsFn = resolvers.listInstalledModels;
    }
  }

  public isReady(): boolean {
    return this.ready && this.child !== null;
  }

  public getSnapshot(): LocalLlmSupervisorSnapshot {
    return {
      running: this.child !== null,
      ready: this.isReady(),
      state: this.state,
      isMock: this.isMock,
      accelerator: this.accelerator,
      activeModelId: this.activeModelId,
    };
  }

  public listInstalledModels(): string[] {
    try {
      const seen = new Set<string>();
      const out: string[] = [];
      for (const raw of this.listInstalledModelsFn()) {
        const id = typeof raw === 'string' ? raw.trim() : '';
        if (id && !seen.has(id)) {
          seen.add(id);
          out.push(id);
        }
      }
      return out;
    } catch {
      return [];
    }
  }

  public resolveModelPath(modelId: string): string | null {
    const trimmed = modelId.trim();
    if (!trimmed) return null;
    try {
      const resolved = this.resolveModelPathFn(trimmed);
      return typeof resolved === 'string' && resolved.trim() ? resolved.trim() : null;
    } catch {
      return null;
    }
  }

  /**
   * 按需拉起 `@app/local-llm-service` utilityProcess 并完成 hello -> hello_ack -> ready 握手。
   */
  public async ensureStarted(): Promise<void> {
    if (this.ready && this.child) {
      return;
    }
    if (this.startPromise !== null) {
      return this.startPromise;
    }
    if (appLifecycle.isQuitting) {
      throw new LocalLlmSupervisorError('SERVICE_STOPPED', '应用正在退出，无法启动端侧推理服务');
    }

    this.isStopping = false;

    let entryPath: string;
    try {
      entryPath = this.resolveServicePath();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error('Local LLM service entry not resolvable:', err);
      throw new LocalLlmSupervisorError('FORK_FAILED', message, { cause: err });
    }

    this.logger.info(`Starting local-llm utilityProcess on demand from: ${entryPath}`);

    this.startPromise = new Promise<void>((resolve, reject) => {
      this.startResolve = resolve;
      this.startReject = reject;

      let forked: UtilityProcessLike;
      try {
        forked = this.forkFn(entryPath, [], {
          serviceName: 'snapword-local-llm',
          stdio: 'inherit',
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.logger.error('Failed to fork local-llm utilityProcess:', err);
        this.clearStartWaiters();
        reject(new LocalLlmSupervisorError('FORK_FAILED', message, { cause: err }));
        return;
      }

      this.child = forked;
      this.ready = false;
      this.state = 'starting';
      this.activeModelId = null;

      forked.on('message', (msg: unknown) => {
        if (this.child === forked) {
          this.handleChildMessage(msg);
        }
      });

      forked.on('exit', (code: number) => {
        if (this.child === forked) {
          this.handleChildExit(code);
        }
      });

      forked.on('error', (err: Error) => {
        this.logger.error('Local LLM utilityProcess encountered error:', err);
      });

      this.handshakeTimer = setTimeout(() => {
        if (this.state === 'starting' && this.child === forked) {
          this.logger.warn(
            `Local LLM service handshake timed out after ${this.handshakeTimeoutMs}ms`,
          );
          const err = new LocalLlmSupervisorError(
            'HANDSHAKE_TIMEOUT',
            `端侧推理服务握手超时（${this.handshakeTimeoutMs}ms）`,
            { retryable: true },
          );
          this.killChild();
          this.failStart(err);
        }
      }, this.handshakeTimeoutMs);
    });

    return this.startPromise;
  }

  /**
   * 按需加载指定端侧模型；若当前已加载同一模型则零开销复用；
   * 若 GPU 初始化失败且子进程建议回退 CPU，自动以 `gpuPreference: 'cpu'` 重试一次。
   */
  public async ensureModelLoaded(
    modelId: string,
    options?: {
      modelPath?: string;
      gpuPreference?: LocalLlmGpuPreference;
      timeoutMs?: number;
      signal?: AbortSignal;
    },
  ): Promise<LocalLlmLoadResult> {
    if (options?.signal?.aborted) {
      throw new LocalLlmSupervisorError('ABORTED', '翻译已取消', {
        cause: options.signal.reason,
      });
    }

    const trimmedId = modelId.trim();
    const resolvedPath = options?.modelPath?.trim() || this.resolveModelPath(trimmedId);
    if (!trimmedId || !resolvedPath) {
      throw new LocalLlmSupervisorError(
        'MODEL_NOT_INSTALLED',
        '尚未安装可用的端侧模型，请先在设置页下载 Qwen3.5 端侧模型',
      );
    }

    await this.ensureStarted();

    if (options?.signal?.aborted) {
      throw new LocalLlmSupervisorError('ABORTED', '翻译已取消', {
        cause: options.signal.reason,
      });
    }

    if (this.activeModelId === trimmedId && this.ready) {
      return {
        modelId: trimmedId,
        accelerator: this.accelerator ?? 'cpu',
        loadTimeMs: 0,
        isMock: this.isMock,
        alreadyLoaded: true,
      };
    }

    if (this.inFlightLoad && this.inFlightLoad.modelId === trimmedId) {
      return awaitWithAbortSignal(this.inFlightLoad.promise, options?.signal);
    }

    const preference = options?.gpuPreference ?? this.gpuPreference;
    const timeoutMs = options?.timeoutMs ?? this.loadModelTimeoutMs;

    const loadTask = (async (): Promise<LocalLlmLoadResult> => {
      try {
        return await this.sendLoadModel(trimmedId, resolvedPath, preference, timeoutMs);
      } catch (err) {
        if (
          err instanceof LocalLlmSupervisorError &&
          err.fallbackToCpuSuggested &&
          preference !== 'cpu'
        ) {
          this.logger.warn(
            `GPU model load failed (${err.code}); retrying local model "${trimmedId}" on CPU`,
          );
          return await this.sendLoadModel(trimmedId, resolvedPath, 'cpu', timeoutMs);
        }
        throw err;
      }
    })();

    this.inFlightLoad = { modelId: trimmedId, promise: loadTask };
    // 确保共享加载任务在被某调用方 abort 脱钩后不会产生未处理 rejection
    loadTask.catch(() => {});
    try {
      return await awaitWithAbortSignal(loadTask, options?.signal);
    } finally {
      if (this.inFlightLoad?.promise === loadTask) {
        this.inFlightLoad = null;
      }
    }
  }

  /**
   * 发起端侧推理生成（支持流式 chunk 回调、AbortSignal 实时取消与超时保护）。
   */
  public async generate(
    input: LocalLlmSupervisorGenerateInput,
  ): Promise<LocalLlmSupervisorGenerateResult> {
    if (input.signal?.aborted) {
      throw new LocalLlmSupervisorError('ABORTED', '翻译已取消', {
        cause: input.signal.reason,
      });
    }

    await this.ensureModelLoaded(input.modelId, {
      modelPath: input.modelPath,
      timeoutMs: input.timeoutMs ? Math.max(input.timeoutMs, this.loadModelTimeoutMs) : undefined,
      signal: input.signal,
    });

    if (input.signal?.aborted) {
      throw new LocalLlmSupervisorError('ABORTED', '翻译已取消', {
        cause: input.signal.reason,
      });
    }

    if (!this.child || !this.ready) {
      throw new LocalLlmSupervisorError('PROCESS_EXITED', '端侧推理服务未就绪');
    }

    const requestId = crypto.randomUUID();
    const timeoutMs = input.timeoutMs;

    return new Promise<LocalLlmSupervisorGenerateResult>((resolve, reject) => {
      const sendAbort = (reason: string) => {
        this.postToChild({
          ...createEnvelope(),
          type: 'abort',
          requestId,
          reason,
        });
      };

      const externalSignal = input.signal;
      let onAbort: (() => void) | undefined;
      const cleanupSignal = () => {
        if (externalSignal && onAbort) {
          externalSignal.removeEventListener('abort', onAbort);
        }
      };

      let timer: ReturnType<typeof setTimeout> | null = null;
      if (timeoutMs !== undefined && timeoutMs > 0) {
        timer = setTimeout(() => {
          const pending = this.pendingGenerates.get(requestId);
          if (!pending) return;
          this.pendingGenerates.delete(requestId);
          pending.cleanupSignal();
          sendAbort('timeout');
          pending.reject(
            new LocalLlmSupervisorError(
              'TIMEOUT',
              `端侧推理超时（${Math.round(timeoutMs / 1000)}s）`,
            ),
          );
        }, timeoutMs);
      }

      if (externalSignal) {
        onAbort = () => {
          sendAbort(
            typeof externalSignal.reason === 'string' ? externalSignal.reason : 'user_stopped',
          );
          const pending = this.pendingGenerates.get(requestId);
          if (!pending) return;
          if (pending.timer) {
            clearTimeout(pending.timer);
          }
          this.pendingGenerates.delete(requestId);
          pending.cleanupSignal();
          pending.reject(
            new LocalLlmSupervisorError('ABORTED', '翻译已取消', {
              cause: externalSignal.reason,
            }),
          );
        };
        externalSignal.addEventListener('abort', onAbort, { once: true });
      }

      this.pendingGenerates.set(requestId, {
        resolve,
        reject,
        onChunk: input.onChunk,
        timer,
        cleanupSignal,
      });

      this.state = 'generating';
      this.postToChild({
        ...createEnvelope(),
        type: 'generate',
        requestId,
        ...(input.systemPrompt !== undefined ? { systemPrompt: input.systemPrompt } : {}),
        userPrompt: input.userPrompt,
        temperature: input.temperature ?? 0,
        ...(input.maxTokens !== undefined ? { maxTokens: input.maxTokens } : {}),
        disableThinking: input.disableThinking !== false,
        ...(input.jsonSchema ? { jsonSchema: input.jsonSchema } : {}),
        stream: input.stream !== false,
      });
    });
  }

  /**
   * 端侧引擎连通性与健康测试：
   * - 未安装可用本地模型时直接返回明确中文引导（不拉起子进程）；
   * - 已安装时按需唤醒并加载模型，汇报耗时与当前推理后端。
   */
  public async testConnection(modelId?: string, timeoutMs = 10_000): Promise<TestConnectionResult> {
    const targetModelId = modelId?.trim() || this.listInstalledModels()[0] || '';
    const resolvedPath = targetModelId ? this.resolveModelPath(targetModelId) : null;

    if (!targetModelId || !resolvedPath) {
      return {
        ok: false,
        latencyMs: 0,
        message: '尚未安装可用的端侧模型，请先在设置页下载 Qwen3.5 端侧模型后再测试',
      };
    }

    const t0 = performance.now();
    try {
      const loaded = await this.ensureModelLoaded(targetModelId, {
        modelPath: resolvedPath,
        timeoutMs,
      });
      const latencyMs = Math.max(0, Math.round(performance.now() - t0));
      const backendLabel = formatLocalLlmAcceleratorLabel(loaded.accelerator);
      return {
        ok: true,
        latencyMs,
        message: `端侧引擎就绪（${latencyMs}ms · 后端：${backendLabel}）`,
        resolvedModel: loaded.modelId,
      };
    } catch (err) {
      const latencyMs = Math.max(0, Math.round(performance.now() - t0));
      if (err instanceof LocalLlmSupervisorError && err.code === 'TIMEOUT') {
        return {
          ok: false,
          latencyMs,
          message: `端侧引擎唤醒超时（${Math.round(timeoutMs / 1000)}s），请稍后重试`,
        };
      }
      return {
        ok: false,
        latencyMs,
        message: `端侧引擎启动失败 · ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  /**
   * 查询端侧推理子进程实时状态（若尚未运行则按需启动后查询）。
   */
  public async getStatus(timeoutMs = 3_000): Promise<LocalLlmStatusResultMessage> {
    await this.ensureStarted();
    const requestId = crypto.randomUUID();
    return new Promise<LocalLlmStatusResultMessage>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingStatuses.delete(requestId);
        reject(new LocalLlmSupervisorError('TIMEOUT', '端侧推理状态查询超时'));
      }, timeoutMs);
      this.pendingStatuses.set(requestId, { resolve, reject, timer });
      this.postToChild({
        ...createEnvelope(),
        type: 'status',
        requestId,
      });
    });
  }

  /**
   * 卸载当前常驻模型释放内存/显存（子进程保持可随时再次加载）。
   */
  public async unloadModel(timeoutMs = 5_000): Promise<string | null> {
    if (!this.child || !this.ready) {
      this.activeModelId = null;
      return null;
    }
    const requestId = crypto.randomUUID();
    return new Promise<string | null>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingUnloads.delete(requestId);
        reject(new LocalLlmSupervisorError('TIMEOUT', '卸载端侧模型超时'));
      }, timeoutMs);
      this.pendingUnloads.set(requestId, { resolve, reject, timer });
      this.postToChild({
        ...createEnvelope(),
        type: 'unload_model',
        requestId,
      });
    });
  }

  /**
   * 优雅关闭端侧推理子进程（超时强杀）。
   */
  public async shutdown(): Promise<void> {
    this.isStopping = true;
    this.clearHandshakeTimer();

    if (!this.child) {
      this.state = 'stopped';
      this.ready = false;
      this.activeModelId = null;
      this.failStart(new LocalLlmSupervisorError('SERVICE_STOPPED', '端侧推理服务已停止'));
      return;
    }

    const currentChild = this.child;
    const requestId = crypto.randomUUID();

    try {
      const ackPromise = new Promise<void>((resolve) => {
        this.shutdownResolve = resolve;
      });
      this.postToChild({
        ...createEnvelope(),
        type: 'shutdown',
        requestId,
      });
      await Promise.race([
        ackPromise,
        new Promise<void>((resolve) => setTimeout(resolve, this.shutdownTimeoutMs)),
      ]);
    } catch {
      // 容错
    } finally {
      this.shutdownResolve = null;
      try {
        currentChild.kill();
      } catch {
        // 子进程可能已退出
      }
      if (this.child === currentChild) {
        this.child = null;
      }
      this.ready = false;
      this.state = 'stopped';
      this.activeModelId = null;
      this.inFlightLoad = null;
      const stoppedErr = new LocalLlmSupervisorError('SERVICE_STOPPED', '端侧推理服务已停止');
      this.failStart(stoppedErr);
      this.rejectAllPending(stoppedErr);
    }
  }

  private resolveServicePath(): string {
    if (this.servicePath) {
      return this.servicePath;
    }
    try {
      return createRequire(__filename).resolve('@app/local-llm-service');
    } catch (err) {
      throw new Error(
        `无法解析端侧推理服务入口 @app/local-llm-service：${(err as Error).message}。` +
          ' 请确认 packages/local-llm-service 已构建（pnpm --filter @app/local-llm-service build）。',
      );
    }
  }

  private sendLoadModel(
    modelId: string,
    modelPath: string,
    gpuPreference: LocalLlmGpuPreference,
    timeoutMs: number,
  ): Promise<LocalLlmLoadResult> {
    if (!this.child || !this.ready) {
      return Promise.reject(new LocalLlmSupervisorError('PROCESS_EXITED', '端侧推理服务未就绪'));
    }
    const requestId = crypto.randomUUID();
    return new Promise<LocalLlmLoadResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingLoads.delete(requestId);
        reject(
          new LocalLlmSupervisorError(
            'TIMEOUT',
            `加载端侧模型超时（${Math.round(timeoutMs / 1000)}s）`,
          ),
        );
      }, timeoutMs);

      this.pendingLoads.set(requestId, { resolve, reject, timer });
      this.state = 'loading';
      this.postToChild({
        ...createEnvelope(),
        type: 'load_model',
        requestId,
        modelId,
        modelPath,
        gpuPreference,
        ...(this.contextSize !== undefined ? { contextSize: this.contextSize } : {}),
      });
    });
  }

  private postToChild(message: LocalLlmMainMessage): void {
    if (!this.child) return;
    try {
      this.child.postMessage(message);
    } catch (err) {
      this.logger.warn('Failed to post message to local-llm child:', err);
    }
  }

  private handleChildMessage(rawMsg: unknown): void {
    if (!rawMsg || typeof rawMsg !== 'object' || !('type' in rawMsg)) {
      return;
    }

    const msg = rawMsg as LocalLlmServiceMessage;
    if (msg.protocolVersion !== LOCAL_LLM_PROTOCOL_VERSION) {
      this.logger.error(
        `Local LLM protocol version mismatch (expected ${LOCAL_LLM_PROTOCOL_VERSION}, got ${String(msg.protocolVersion)}). Killing child.`,
      );
      const err = new LocalLlmSupervisorError(
        'PROTOCOL_VERSION_MISMATCH',
        '端侧推理子进程协议版本不匹配',
      );
      this.killChild();
      this.failStart(err);
      this.rejectAllPending(err);
      return;
    }

    switch (msg.type) {
      case 'hello': {
        this.isMock = msg.isMock;
        this.postToChild({
          ...createEnvelope(),
          type: 'hello_ack',
        });
        break;
      }

      case 'ready': {
        this.clearHandshakeTimer();
        this.ready = true;
        this.state = 'ready';
        this.isMock = msg.isMock;
        this.accelerator = msg.accelerator;
        this.activeModelId = msg.activeModelId;
        this.logger.info('Local LLM service handshake completed and ready', {
          isMock: msg.isMock,
          accelerator: msg.accelerator,
        });
        this.succeedStart();
        break;
      }

      case 'model_loaded': {
        this.state = 'ready';
        this.activeModelId = msg.modelId;
        this.accelerator = msg.accelerator;
        this.isMock = msg.isMock;
        const pending = this.pendingLoads.get(msg.requestId);
        if (pending) {
          clearTimeout(pending.timer);
          this.pendingLoads.delete(msg.requestId);
          pending.resolve({
            modelId: msg.modelId,
            accelerator: msg.accelerator,
            loadTimeMs: msg.loadTimeMs,
            isMock: msg.isMock,
            alreadyLoaded: false,
          });
        }
        break;
      }

      case 'model_unloaded': {
        this.state = 'ready';
        this.activeModelId = null;
        const pending = this.pendingUnloads.get(msg.requestId);
        if (pending) {
          clearTimeout(pending.timer);
          this.pendingUnloads.delete(msg.requestId);
          pending.resolve(msg.previousModelId);
        }
        break;
      }

      case 'chunk': {
        const pending = this.pendingGenerates.get(msg.requestId);
        if (pending) {
          pending.onChunk?.(msg.delta);
        }
        break;
      }

      case 'done': {
        this.state = 'ready';
        this.accelerator = msg.accelerator;
        const pending = this.pendingGenerates.get(msg.requestId);
        if (pending) {
          if (pending.timer) clearTimeout(pending.timer);
          pending.cleanupSignal();
          this.pendingGenerates.delete(msg.requestId);
          pending.resolve({
            text: msg.text,
            accelerator: msg.accelerator,
            elapsedMs: msg.elapsedMs,
            finishReason: msg.finishReason,
          });
        }
        break;
      }

      case 'aborted': {
        this.state = 'ready';
        const pending = this.pendingGenerates.get(msg.requestId);
        if (pending) {
          if (pending.timer) clearTimeout(pending.timer);
          pending.cleanupSignal();
          this.pendingGenerates.delete(msg.requestId);
          pending.reject(new LocalLlmSupervisorError('ABORTED', msg.reason ?? '翻译已取消'));
        }
        break;
      }

      case 'status_result': {
        this.state = msg.state;
        this.isMock = msg.isMock;
        this.accelerator = msg.accelerator;
        this.activeModelId = msg.activeModelId;
        const pending = this.pendingStatuses.get(msg.requestId);
        if (pending) {
          clearTimeout(pending.timer);
          this.pendingStatuses.delete(msg.requestId);
          pending.resolve(msg);
        }
        break;
      }

      case 'error': {
        if (this.state === 'loading' || this.state === 'generating') {
          this.state = 'ready';
        }
        const err = new LocalLlmSupervisorError(msg.code, msg.message, {
          retryable: msg.retryable,
          fallbackToCpuSuggested: msg.fallbackToCpuSuggested,
        });
        if (msg.requestId) {
          const loadPending = this.pendingLoads.get(msg.requestId);
          if (loadPending) {
            clearTimeout(loadPending.timer);
            this.pendingLoads.delete(msg.requestId);
            loadPending.reject(err);
            break;
          }
          const unloadPending = this.pendingUnloads.get(msg.requestId);
          if (unloadPending) {
            clearTimeout(unloadPending.timer);
            this.pendingUnloads.delete(msg.requestId);
            unloadPending.reject(err);
            break;
          }
          const genPending = this.pendingGenerates.get(msg.requestId);
          if (genPending) {
            if (genPending.timer) clearTimeout(genPending.timer);
            genPending.cleanupSignal();
            this.pendingGenerates.delete(msg.requestId);
            genPending.reject(err);
            break;
          }
          const statusPending = this.pendingStatuses.get(msg.requestId);
          if (statusPending) {
            clearTimeout(statusPending.timer);
            this.pendingStatuses.delete(msg.requestId);
            statusPending.reject(err);
            break;
          }
        }
        this.logger.error('Local LLM service reported error:', {
          code: msg.code,
          message: msg.message,
        });
        break;
      }

      case 'shutdown_ack': {
        if (this.shutdownResolve) {
          this.shutdownResolve();
          this.shutdownResolve = null;
        }
        break;
      }

      default:
        break;
    }
  }

  private handleChildExit(code: number): void {
    this.logger.warn(`Local LLM utilityProcess exited with code: ${code}`);
    this.clearHandshakeTimer();
    this.child = null;
    this.ready = false;
    this.activeModelId = null;
    this.inFlightLoad = null;
    this.state = this.isStopping ? 'stopped' : 'error';

    const err = new LocalLlmSupervisorError(
      this.isStopping ? 'SERVICE_STOPPED' : 'PROCESS_EXITED',
      this.isStopping ? '端侧推理服务已停止' : `端侧推理子进程意外退出（exit code ${code}）`,
      { retryable: !this.isStopping },
    );

    this.failStart(err);
    this.rejectAllPending(err);
  }

  private killChild(): void {
    this.clearHandshakeTimer();
    if (this.child) {
      const current = this.child;
      this.child = null;
      try {
        current.kill();
      } catch {
        // ignore
      }
    }
    this.ready = false;
    this.activeModelId = null;
    this.inFlightLoad = null;
  }

  private clearHandshakeTimer(): void {
    if (this.handshakeTimer) {
      clearTimeout(this.handshakeTimer);
      this.handshakeTimer = null;
    }
  }

  private clearStartWaiters(): void {
    this.startPromise = null;
    this.startResolve = null;
    this.startReject = null;
  }

  private succeedStart(): void {
    const resolve = this.startResolve;
    this.clearStartWaiters();
    resolve?.();
  }

  private failStart(err: Error): void {
    const reject = this.startReject;
    this.clearStartWaiters();
    reject?.(err);
  }

  private rejectAllPending(err: Error): void {
    for (const [id, pending] of this.pendingLoads.entries()) {
      clearTimeout(pending.timer);
      pending.reject(err);
      this.pendingLoads.delete(id);
    }
    for (const [id, pending] of this.pendingUnloads.entries()) {
      clearTimeout(pending.timer);
      pending.reject(err);
      this.pendingUnloads.delete(id);
    }
    for (const [id, pending] of this.pendingStatuses.entries()) {
      clearTimeout(pending.timer);
      pending.reject(err);
      this.pendingStatuses.delete(id);
    }
    for (const [id, pending] of this.pendingGenerates.entries()) {
      if (pending.timer) clearTimeout(pending.timer);
      pending.cleanupSignal();
      pending.reject(err);
      this.pendingGenerates.delete(id);
    }
  }
}

let singletonLocalLlmSupervisor: LocalLlmSupervisorModule | null = null;

export function getLocalLlmSupervisorModule(): LocalLlmSupervisorModule {
  if (!singletonLocalLlmSupervisor) {
    singletonLocalLlmSupervisor = new LocalLlmSupervisorModule();
  }
  return singletonLocalLlmSupervisor;
}

export function createLocalLlmSupervisorModule(
  options?: LocalLlmSupervisorOptions,
): LocalLlmSupervisorModule {
  if (!singletonLocalLlmSupervisor) {
    singletonLocalLlmSupervisor = new LocalLlmSupervisorModule(options);
  }
  return singletonLocalLlmSupervisor;
}
