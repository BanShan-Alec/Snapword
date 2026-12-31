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
import type {
  LocalLlmReleaseRuntimeResult,
  LocalLlmRuntimeBackend,
  LocalLlmRuntimeState,
  LocalLlmRuntimeStatus,
} from '@app/shared/types/local-model';
import { utilityProcess } from 'electron';
import { appLifecycle } from '../runtime/app-lifecycle';
import type { AppModule } from '../runtime/app-module';
import type { ModuleContext } from '../runtime/module-context';
import type { UtilityProcessForkFn, UtilityProcessLike } from './capture-supervisor.module';
import { getLogManager } from './log.module';

/** 与 `@app/local-llm-service` 协议版本保持静态类型一致（零运行时 import） */
const LOCAL_LLM_PROTOCOL_VERSION: LocalLlmMainMessage['protocolVersion'] = 1;

/** 正常翻译后连续空闲自动卸载并退出子进程的默认时长（10 分钟） */
export const DEFAULT_LOCAL_LLM_IDLE_UNLOAD_MS = 10 * 60 * 1000;
/** 划词圆点投机预热后若未收到实际翻译请求的快速卸载默认时长（2 分钟） */
export const DEFAULT_LOCAL_LLM_PREWARM_IDLE_UNLOAD_MS = 2 * 60 * 1000;
/** 子进程意外崩溃自动退避重启上限 */
export const DEFAULT_LOCAL_LLM_MAX_CRASH_RESTARTS = 3;
/** 子进程意外崩溃指数退避延时序列 */
export const DEFAULT_LOCAL_LLM_CRASH_BACKOFF_DELAYS_MS = [1_000, 2_000, 4_000] as const;
/** 稳定运行满该窗口后清零连续崩溃计数 */
export const DEFAULT_LOCAL_LLM_CRASH_WINDOW_RESET_MS = 60_000;
/** 调用方未显式传入 timeoutMs 时的兜底生成超时，防止子进程无响应导致 Promise 永久挂起 */
export const DEFAULT_LOCAL_LLM_GENERATE_TIMEOUT_MS = 120_000;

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
  idleUnloadMs?: number;
  prewarmIdleUnloadMs?: number;
  maxCrashRestarts?: number;
  crashBackoffDelaysMs?: readonly number[];
  crashWindowResetMs?: number;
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

interface GenerateQueueWaiter {
  grant: () => void;
  reject: (err: Error) => void;
  cleanup: () => void;
}

/**
 * 将底层异常映射为面向设置页 / 前端卡片的脱敏友好中文文案（原始底层细节仅写入主进程日志）。
 */
function formatPublicRuntimeError(err: unknown): string {
  if (err instanceof LocalLlmSupervisorError) {
    switch (err.code) {
      case 'MODEL_NOT_INSTALLED':
        return '尚未安装可用的端侧模型，请先在设置页下载模型';
      case 'GPU_INIT_FAILED':
        return '端侧 GPU 加速初始化失败，请点击重置引擎后重试';
      case 'MODEL_LOAD_FAILED':
        return '端侧模型加载失败，请检查模型文件完整度或内存余量后重试';
      case 'HANDSHAKE_TIMEOUT':
        return '端侧推理服务启动超时，请点击重置引擎后重试';
      case 'TIMEOUT':
        return '端侧推理处理超时，请稍后重试';
      case 'PROTOCOL_VERSION_MISMATCH':
        return '端侧推理服务版本不匹配，请重启应用后重试';
      case 'FORK_FAILED':
        return '端侧推理服务启动失败，请点击重置引擎后重试';
      case 'PROCESS_EXITED':
        return '端侧推理服务意外退出，请点击重置引擎后重试';
      case 'SERVICE_STOPPED':
        return '端侧推理服务已停止';
      case 'ABORTED':
        return '翻译已取消';
      default:
        return '端侧推理引擎发生异常，请点击重置引擎后重试';
    }
  }
  return '端侧推理引擎发生异常，请点击重置引擎后重试';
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

function normalizeRuntimeBackend(accelerator: LocalLlmAccelerator | null): LocalLlmRuntimeBackend {
  switch (accelerator) {
    case 'vulkan':
    case 'metal':
    case 'cpu':
    case 'mock':
      return accelerator;
    default:
      return null;
  }
}

function isSameRuntimeStatus(a: LocalLlmRuntimeStatus, b: LocalLlmRuntimeStatus): boolean {
  return (
    a.state === b.state &&
    a.activeModelId === b.activeModelId &&
    a.backend === b.backend &&
    a.degradedToCpu === b.degradedToCpu &&
    a.errorMessage === b.errorMessage
  );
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
 * 端侧推理子进程按需监督器（ADR-0019 / 工单 #107）：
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
  private readonly idleUnloadMs: number;
  private readonly prewarmIdleUnloadMs: number;
  private readonly maxCrashRestarts: number;
  private readonly crashBackoffDelaysMs: readonly number[];
  private readonly crashWindowResetMs: number;

  private resolveModelPathFn: LocalModelPathResolver;
  private listInstalledModelsFn: LocalInstalledModelsResolver;

  private child: UtilityProcessLike | null = null;
  private ready = false;
  private state: LocalLlmServiceState | 'stopped' = 'stopped';
  private runtimeState: LocalLlmRuntimeState = 'uninstalled';
  private isMock = false;
  private accelerator: LocalLlmAccelerator | null = null;
  private activeModelId: string | null = null;
  private degradedToCpu = false;
  private errorMessage: string | null = null;

  private isStopping = false;
  private isShutdownComplete = false;
  private loadingWithGpu = false;
  private hasRealRequestSinceLoad = false;
  private lastLoadedModelId: string | null = null;
  private consecutiveCrashCount = 0;

  private startPromise: Promise<void> | null = null;
  private startResolve: (() => void) | null = null;
  private startReject: ((err: Error) => void) | null = null;
  private stopPromise: Promise<void> | null = null;
  private handshakeTimer: ReturnType<typeof setTimeout> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private crashRestartTimer: ReturnType<typeof setTimeout> | null = null;
  private stableResetTimer: ReturnType<typeof setTimeout> | null = null;
  private shutdownResolve: (() => void) | null = null;

  private inFlightLoad: {
    modelId: string;
    promise: Promise<LocalLlmLoadResult>;
  } | null = null;

  private generateBusy = false;
  private readonly generateWaiters: GenerateQueueWaiter[] = [];

  private lastEmittedStatus: LocalLlmRuntimeStatus | null = null;
  private readonly runtimeStatusListeners = new Set<(status: LocalLlmRuntimeStatus) => void>();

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
    this.idleUnloadMs = options?.idleUnloadMs ?? DEFAULT_LOCAL_LLM_IDLE_UNLOAD_MS;
    this.prewarmIdleUnloadMs =
      options?.prewarmIdleUnloadMs ?? DEFAULT_LOCAL_LLM_PREWARM_IDLE_UNLOAD_MS;
    this.maxCrashRestarts = options?.maxCrashRestarts ?? DEFAULT_LOCAL_LLM_MAX_CRASH_RESTARTS;
    this.crashBackoffDelaysMs =
      options?.crashBackoffDelaysMs ?? DEFAULT_LOCAL_LLM_CRASH_BACKOFF_DELAYS_MS;
    this.crashWindowResetMs =
      options?.crashWindowResetMs ?? DEFAULT_LOCAL_LLM_CRASH_WINDOW_RESET_MS;
    this.runtimeState = this.resolveIdleRuntimeState();
  }

  /**
   * 仅挂载应用退出优雅清理钩子；冷启动不提前 fork 子进程（按需懒加载）。
   */
  public enable({ app: electronApp }: ModuleContext): void {
    if (typeof electronApp?.on === 'function') {
      electronApp.on('before-quit', (event) => {
        this.clearIdleTimer();
        this.clearCrashRestartTimer();
        this.clearStableResetTimer();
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
    this.refreshRuntimeStatus();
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

  /**
   * 查询面向渲染层双窗口的统一运行时状态快照（#110）。
   */
  public getRuntimeStatus(): LocalLlmRuntimeStatus {
    const hasInstalled = this.listInstalledModels().length > 0;
    const computedState =
      !hasInstalled && (!this.child || (!this.activeModelId && this.runtimeState !== 'starting'))
        ? 'uninstalled'
        : !this.child && this.runtimeState !== 'error' && this.runtimeState !== 'starting'
          ? this.resolveIdleRuntimeState()
          : this.runtimeState;
    return {
      state: computedState,
      activeModelId: this.activeModelId,
      backend: this.child ? normalizeRuntimeBackend(this.accelerator) : null,
      degradedToCpu: this.degradedToCpu,
      errorMessage: computedState === 'error' ? this.errorMessage : null,
    };
  }

  /**
   * 在模型安装/删除清单发生变化后刷新静态运行态（`uninstalled` ↔ `stopped`）并广播。
   */
  public refreshRuntimeStatus(): LocalLlmRuntimeStatus {
    const hasInstalled = this.listInstalledModels().length > 0;
    if (
      !hasInstalled &&
      (!this.child || (!this.activeModelId && this.runtimeState !== 'starting'))
    ) {
      this.runtimeState = 'uninstalled';
      this.errorMessage = null;
    } else if (!this.child && this.runtimeState !== 'error' && this.runtimeState !== 'starting') {
      this.runtimeState = this.resolveIdleRuntimeState();
    }
    this.emitRuntimeStatusIfChanged();
    return this.getRuntimeStatus();
  }

  /**
   * 订阅运行时状态实质变更（双窗口实时反馈桥接接缝）。
   */
  public onRuntimeStatusChange(listener: (status: LocalLlmRuntimeStatus) => void): () => void {
    this.runtimeStatusListeners.add(listener);
    return () => {
      this.runtimeStatusListeners.delete(listener);
    };
  }

  /**
   * 后台静默预热指定端侧模型（用于划词圆点投机预热或设置页设为默认后提前消化首次 Shader 编译）：
   * - 永不抛出未捕获异常；未安装、退出中或已达崩溃上限时静默返回 false；
   * - 预热完成后若 2 分钟内未发生实际翻译请求，则自动快速卸载并退出子进程回收内存。
   */
  public async prewarm(modelId?: string): Promise<boolean> {
    if (appLifecycle.isQuitting || this.consecutiveCrashCount > this.maxCrashRestarts) {
      return false;
    }

    const targetModelId = modelId?.trim() || this.listInstalledModels()[0] || '';
    const resolvedPath = targetModelId ? this.resolveModelPath(targetModelId) : null;
    if (!targetModelId || !resolvedPath) {
      return false;
    }

    if (this.ready && this.child && this.activeModelId === targetModelId) {
      return true;
    }

    if (this.pendingGenerates.size > 0 || this.generateBusy || this.generateWaiters.length > 0) {
      return true;
    }

    try {
      await this.ensureModelLoaded(targetModelId, {
        modelPath: resolvedPath,
        reason: 'prewarm',
      });
      return true;
    } catch (err) {
      this.logger.warn(`Speculative prewarm for "${targetModelId}" skipped/failed:`, err);
      return false;
    }
  }

  /**
   * 手动立即释放端侧模型内存并优雅退出子进程（同时复位崩溃上限计数与错误态）。
   */
  public async releaseRuntime(): Promise<LocalLlmReleaseRuntimeResult> {
    const wasActive =
      this.child !== null ||
      this.activeModelId !== null ||
      this.runtimeState === 'ready' ||
      this.runtimeState === 'starting' ||
      this.runtimeState === 'switching' ||
      this.runtimeState === 'error';

    this.clearIdleTimer();
    this.clearCrashRestartTimer();
    this.clearStableResetTimer();
    this.consecutiveCrashCount = 0;
    this.errorMessage = null;
    this.hasRealRequestSinceLoad = false;

    await this.shutdown();
    // 允许用户后续按需再次唤醒
    this.isStopping = false;
    this.runtimeState = this.resolveIdleRuntimeState();
    this.emitRuntimeStatusIfChanged();

    return {
      released: wasActive,
      status: this.getRuntimeStatus(),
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
    // 若正在关停旧子进程，必须先等待关停彻底收尾，避免向退出中的子进程派发请求
    while (this.stopPromise !== null) {
      await this.stopPromise;
    }
    if (this.ready && this.child && !this.isStopping) {
      return;
    }
    if (this.startPromise !== null) {
      return this.startPromise;
    }
    if (appLifecycle.isQuitting) {
      throw new LocalLlmSupervisorError('SERVICE_STOPPED', '应用正在退出，无法启动端侧推理服务');
    }
    if (this.consecutiveCrashCount > this.maxCrashRestarts) {
      throw new LocalLlmSupervisorError(
        'PROCESS_EXITED',
        this.errorMessage ?? '端侧推理引擎多次异常退出，已暂停自动重启，请点击「重置引擎」后重试',
      );
    }

    this.clearCrashRestartTimer();
    this.isStopping = false;
    this.errorMessage = null;

    let entryPath: string;
    try {
      entryPath = this.resolveServicePath();
    } catch (err) {
      this.logger.error('Local LLM service entry not resolvable:', err);
      const publicErr = new LocalLlmSupervisorError(
        'FORK_FAILED',
        '端侧推理服务组件缺失或损坏，请重新安装应用后重试',
        { cause: err },
      );
      this.runtimeState = 'error';
      this.errorMessage = publicErr.message;
      this.emitRuntimeStatusIfChanged();
      throw publicErr;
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
        this.logger.error('Failed to fork local-llm utilityProcess:', err);
        this.clearStartWaiters();
        const publicErr = new LocalLlmSupervisorError(
          'FORK_FAILED',
          '端侧推理服务启动失败，请点击重置引擎后重试',
          { cause: err },
        );
        this.runtimeState = 'error';
        this.errorMessage = publicErr.message;
        this.emitRuntimeStatusIfChanged();
        reject(publicErr);
        return;
      }

      this.child = forked;
      this.ready = false;
      this.state = 'starting';
      this.runtimeState = 'starting';
      this.activeModelId = null;
      this.emitRuntimeStatusIfChanged();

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
          this.runtimeState = 'error';
          this.errorMessage = err.message;
          this.emitRuntimeStatusIfChanged();
          this.failStart(err);
        }
      }, this.handshakeTimeoutMs);
    });

    return this.startPromise;
  }

  /**
   * 按需加载指定端侧模型；若当前已加载同一模型则零开销复用；
   * 跨模型请求切至 `switching` 先卸载旧模型再加载新模型；
   * 若 GPU 初始化失败或本次运行已降级 CPU，自动使用 `gpuPreference: 'cpu'` 并在本次运行内持续记忆。
   */
  public async ensureModelLoaded(
    modelId: string,
    options?: {
      modelPath?: string;
      gpuPreference?: LocalLlmGpuPreference;
      timeoutMs?: number;
      signal?: AbortSignal;
      reason?: 'normal' | 'prewarm';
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

    const isPrewarm = options?.reason === 'prewarm';
    if (!isPrewarm) {
      this.hasRealRequestSinceLoad = true;
      this.clearIdleTimer();
    }

    while (true) {
      if (options?.signal?.aborted) {
        throw new LocalLlmSupervisorError('ABORTED', '翻译已取消', {
          cause: options.signal.reason,
        });
      }

      if (!this.child || !this.ready || this.isStopping || this.stopPromise !== null) {
        await awaitWithAbortSignal(this.ensureStarted(), options?.signal);
      }

      if (options?.signal?.aborted) {
        throw new LocalLlmSupervisorError('ABORTED', '翻译已取消', {
          cause: options.signal.reason,
        });
      }

      if (this.activeModelId === trimmedId && this.ready && !this.inFlightLoad) {
        if (!isPrewarm) {
          this.hasRealRequestSinceLoad = true;
          this.scheduleIdleUnload('normal');
        }
        return {
          modelId: trimmedId,
          accelerator: this.accelerator ?? 'cpu',
          loadTimeMs: 0,
          isMock: this.isMock,
          alreadyLoaded: true,
        };
      }

      if (this.inFlightLoad) {
        if (this.inFlightLoad.modelId === trimmedId) {
          const res = await awaitWithAbortSignal(this.inFlightLoad.promise, options?.signal);
          if (!isPrewarm) {
            this.hasRealRequestSinceLoad = true;
            this.scheduleIdleUnload('normal');
          }
          return res;
        }
        // 串行化跨模型加载：循环等待前序不同模型的加载任务收敛，再重检最新状态
        try {
          await awaitWithAbortSignal(this.inFlightLoad.promise, options?.signal);
        } catch (waitErr) {
          if (options?.signal?.aborted) {
            throw waitErr;
          }
          // 前一加载失败不阻断本次目标模型加载，继续循环重检
        }
        continue;
      }

      break;
    }

    const preference: LocalLlmGpuPreference =
      options?.gpuPreference ?? (this.degradedToCpu ? 'cpu' : this.gpuPreference);
    const timeoutMs = options?.timeoutMs ?? this.loadModelTimeoutMs;
    const isSwitching = Boolean(this.activeModelId && this.activeModelId !== trimmedId);

    this.clearIdleTimer();
    this.errorMessage = null;
    this.runtimeState = isSwitching ? 'switching' : 'starting';
    this.emitRuntimeStatusIfChanged();

    let loadTaskRef: Promise<LocalLlmLoadResult> | null = null;
    const loadTask = (async (): Promise<LocalLlmLoadResult> => {
      try {
        // 单实例内存治理：跨模型切换时显式先卸载旧模型释放显存与内存，再加载新模型
        if (this.activeModelId && this.activeModelId !== trimmedId) {
          await this.unloadModel();
        }
        const loaded = await this.sendLoadModel(trimmedId, resolvedPath, preference, timeoutMs);
        this.lastLoadedModelId = loaded.modelId;
        this.runtimeState = 'ready';
        this.errorMessage = null;
        this.emitRuntimeStatusIfChanged();
        return loaded;
      } catch (err) {
        if (
          err instanceof LocalLlmSupervisorError &&
          (err.fallbackToCpuSuggested || err.code === 'GPU_INIT_FAILED') &&
          preference !== 'cpu'
        ) {
          this.degradedToCpu = true;
          this.logger.warn(
            `GPU model load failed (${err.code}); degraded to CPU and retrying local model "${trimmedId}"`,
          );
          try {
            const loaded = await this.sendLoadModel(trimmedId, resolvedPath, 'cpu', timeoutMs);
            this.lastLoadedModelId = loaded.modelId;
            this.runtimeState = 'ready';
            this.errorMessage = null;
            this.emitRuntimeStatusIfChanged();
            return loaded;
          } catch (retryErr) {
            this.handleModelLoadFailure(trimmedId, retryErr);
            throw retryErr;
          }
        }
        this.handleModelLoadFailure(trimmedId, err);
        throw err;
      } finally {
        if (loadTaskRef && this.inFlightLoad?.promise === loadTaskRef) {
          this.inFlightLoad = null;
        }
      }
    })();

    loadTaskRef = loadTask;
    this.inFlightLoad = { modelId: trimmedId, promise: loadTask };
    // 确保共享加载任务在被某调用方 abort 脱钩后不会产生未处理 rejection
    loadTask.catch(() => {});
    const result = await awaitWithAbortSignal(loadTask, options?.signal);
    if (isPrewarm && !this.hasRealRequestSinceLoad) {
      this.scheduleIdleUnload('prewarm');
    } else {
      this.hasRealRequestSinceLoad = true;
      this.scheduleIdleUnload('normal');
    }
    return result;
  }

  /**
   * 发起端侧推理生成（支持轻量化串行排队、流式 chunk 回调、AbortSignal 实时取消与超时保护）。
   */
  public async generate(
    input: LocalLlmSupervisorGenerateInput,
  ): Promise<LocalLlmSupervisorGenerateResult> {
    await this.acquireGenerateSlot(input.signal);

    try {
      if (input.signal?.aborted) {
        throw new LocalLlmSupervisorError('ABORTED', '翻译已取消', {
          cause: input.signal.reason,
        });
      }

      this.hasRealRequestSinceLoad = true;
      this.clearIdleTimer();

      await this.ensureModelLoaded(input.modelId, {
        modelPath: input.modelPath,
        timeoutMs: input.timeoutMs ? Math.max(input.timeoutMs, this.loadModelTimeoutMs) : undefined,
        signal: input.signal,
        reason: 'normal',
      });

      if (input.signal?.aborted) {
        throw new LocalLlmSupervisorError('ABORTED', '翻译已取消', {
          cause: input.signal.reason,
        });
      }

      if (!this.child || !this.ready) {
        throw new LocalLlmSupervisorError('PROCESS_EXITED', '端侧推理服务未就绪');
      }

      this.clearIdleTimer();
      const requestId = crypto.randomUUID();
      const timeoutMs =
        input.timeoutMs === undefined ? DEFAULT_LOCAL_LLM_GENERATE_TIMEOUT_MS : input.timeoutMs;

      return await new Promise<LocalLlmSupervisorGenerateResult>((resolve, reject) => {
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
    } finally {
      this.releaseGenerateSlot();
      if (
        this.child &&
        this.ready &&
        !this.generateBusy &&
        this.generateWaiters.length === 0 &&
        this.pendingGenerates.size === 0
      ) {
        this.scheduleIdleUnload('normal');
      }
    }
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
        reason: 'normal',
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
      this.logger.warn('Local LLM connection test failed:', err);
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
        message: `端侧引擎启动失败 · ${formatPublicRuntimeError(err)}`,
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
   * 优雅关闭端侧推理子进程（超时强杀，并发调用复用同一关停 Promise 并在退出后清理超时定时器）。
   */
  public shutdown(): Promise<void> {
    if (this.stopPromise !== null) {
      return this.stopPromise;
    }
    const promise = this.executeShutdown();
    this.stopPromise = promise;
    return promise.finally(() => {
      if (this.stopPromise === promise) {
        this.stopPromise = null;
      }
    });
  }

  private async executeShutdown(): Promise<void> {
    this.isStopping = true;
    this.clearHandshakeTimer();
    this.clearIdleTimer();
    this.clearCrashRestartTimer();
    this.clearStableResetTimer();
    this.loadingWithGpu = false;

    const stoppedErr = new LocalLlmSupervisorError('SERVICE_STOPPED', '端侧推理服务已停止');
    this.rejectQueuedGenerates(stoppedErr);

    if (!this.child) {
      this.state = 'stopped';
      this.ready = false;
      this.activeModelId = null;
      this.accelerator = null;
      this.hasRealRequestSinceLoad = false;
      this.runtimeState = this.resolveIdleRuntimeState();
      this.emitRuntimeStatusIfChanged();
      this.failStart(stoppedErr);
      return;
    }

    const currentChild = this.child;
    const requestId = crypto.randomUUID();
    let shutdownTimer: ReturnType<typeof setTimeout> | null = null;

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
        new Promise<void>((resolve) => {
          shutdownTimer = setTimeout(resolve, this.shutdownTimeoutMs);
        }),
      ]);
    } catch {
      // 容错
    } finally {
      if (shutdownTimer !== null) {
        clearTimeout(shutdownTimer);
        shutdownTimer = null;
      }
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
      this.accelerator = null;
      this.inFlightLoad = null;
      this.hasRealRequestSinceLoad = false;
      this.runtimeState = this.resolveIdleRuntimeState();
      this.emitRuntimeStatusIfChanged();
      this.failStart(stoppedErr);
      this.rejectAllPending(stoppedErr);
    }
  }

  private acquireGenerateSlot(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
      return Promise.reject(
        new LocalLlmSupervisorError('ABORTED', '翻译已取消', {
          cause: signal.reason,
        }),
      );
    }
    if (!this.generateBusy) {
      this.generateBusy = true;
      return Promise.resolve();
    }

    return new Promise<void>((resolve, reject) => {
      let onAbort: (() => void) | undefined;
      const waiter: GenerateQueueWaiter = {
        grant: () => {
          waiter.cleanup();
          resolve();
        },
        reject: (err: Error) => {
          waiter.cleanup();
          reject(err);
        },
        cleanup: () => {
          if (signal && onAbort) {
            signal.removeEventListener('abort', onAbort);
          }
        },
      };

      if (signal) {
        onAbort = () => {
          const idx = this.generateWaiters.indexOf(waiter);
          if (idx !== -1) {
            this.generateWaiters.splice(idx, 1);
          }
          waiter.reject(
            new LocalLlmSupervisorError('ABORTED', '翻译已取消', {
              cause: signal.reason,
            }),
          );
        };
        signal.addEventListener('abort', onAbort, { once: true });
      }

      this.generateWaiters.push(waiter);
    });
  }

  private releaseGenerateSlot(): void {
    const next = this.generateWaiters.shift();
    if (next) {
      next.grant();
      return;
    }
    this.generateBusy = false;
  }

  private rejectQueuedGenerates(err: Error): void {
    while (this.generateWaiters.length > 0) {
      const waiter = this.generateWaiters.shift();
      waiter?.reject(err);
    }
  }

  private handleModelLoadFailure(modelId: string, err: unknown): void {
    this.logger.error(`Failed to load local model "${modelId}":`, {
      code: err instanceof LocalLlmSupervisorError ? err.code : 'UNKNOWN',
      message: err instanceof Error ? err.message : String(err),
    });
    if (this.isStopping || appLifecycle.isQuitting) {
      this.runtimeState = this.resolveIdleRuntimeState();
      this.emitRuntimeStatusIfChanged();
      return;
    }
    if (this.child && this.activeModelId) {
      // 跨模型切换前旧模型仍驻留且子进程存活，恢复 ready 态避免卡在 switching
      this.runtimeState = 'ready';
      this.errorMessage = null;
      this.emitRuntimeStatusIfChanged();
      return;
    }
    if (this.child || this.runtimeState === 'starting' || this.runtimeState === 'switching') {
      this.runtimeState = 'error';
      this.errorMessage = formatPublicRuntimeError(err);
      this.emitRuntimeStatusIfChanged();
    }
  }

  private resolveIdleRuntimeState(): LocalLlmRuntimeState {
    return this.listInstalledModels().length > 0 ? 'stopped' : 'uninstalled';
  }

  private emitRuntimeStatusIfChanged(): void {
    const next = this.getRuntimeStatus();
    if (this.lastEmittedStatus && isSameRuntimeStatus(this.lastEmittedStatus, next)) {
      return;
    }
    this.lastEmittedStatus = next;
    for (const listener of this.runtimeStatusListeners) {
      try {
        listener(next);
      } catch (err) {
        this.logger.warn('Local LLM runtime status listener failed:', err);
      }
    }
  }

  private scheduleIdleUnload(mode: 'prewarm' | 'normal'): void {
    this.clearIdleTimer();
    if (!this.child || !this.ready || this.isStopping || appLifecycle.isQuitting) {
      return;
    }
    if (this.pendingGenerates.size > 0 || this.pendingLoads.size > 0) {
      return;
    }
    const delayMs = mode === 'prewarm' ? this.prewarmIdleUnloadMs : this.idleUnloadMs;
    if (delayMs <= 0) {
      return;
    }

    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (
        !this.child ||
        this.isStopping ||
        appLifecycle.isQuitting ||
        this.pendingGenerates.size > 0 ||
        this.pendingLoads.size > 0 ||
        this.inFlightLoad !== null
      ) {
        return;
      }
      this.logger.info(
        `Local LLM idle timeout (${mode}, ${delayMs}ms) reached; unloading model and exiting utilityProcess`,
      );
      void this.shutdown().finally(() => {
        if (!appLifecycle.isQuitting) {
          this.isStopping = false;
        }
      });
    }, delayMs);
  }

  private scheduleStableCrashReset(): void {
    this.clearStableResetTimer();
    if (this.consecutiveCrashCount <= 0 || this.crashWindowResetMs <= 0) {
      return;
    }
    this.stableResetTimer = setTimeout(() => {
      this.stableResetTimer = null;
      if (this.child && this.ready) {
        this.consecutiveCrashCount = 0;
      }
    }, this.crashWindowResetMs);
  }

  private async recoverAfterCrash(modelId: string | null): Promise<void> {
    if (this.isStopping || appLifecycle.isQuitting || this.child) {
      return;
    }
    if (this.consecutiveCrashCount > this.maxCrashRestarts) {
      return;
    }

    const targetModelId = modelId && this.resolveModelPath(modelId) ? modelId : null;
    try {
      if (targetModelId) {
        await this.ensureModelLoaded(targetModelId, { reason: 'prewarm' });
      } else {
        await this.ensureStarted();
      }
    } catch (err) {
      this.logger.warn('Local LLM backoff recovery attempt failed:', err);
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
    this.loadingWithGpu = gpuPreference !== 'cpu' && !this.isMock;
    return new Promise<LocalLlmLoadResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.loadingWithGpu = false;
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
      this.runtimeState = 'error';
      this.errorMessage = err.message;
      this.emitRuntimeStatusIfChanged();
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
        if (msg.activeModelId) {
          this.runtimeState = 'ready';
          this.errorMessage = null;
          this.emitRuntimeStatusIfChanged();
        }
        this.scheduleStableCrashReset();
        this.logger.info('Local LLM service handshake completed and ready', {
          isMock: msg.isMock,
          accelerator: msg.accelerator,
        });
        this.succeedStart();
        break;
      }

      case 'model_loaded': {
        this.loadingWithGpu = false;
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
        if (this.runtimeState !== 'switching') {
          this.runtimeState = this.resolveIdleRuntimeState();
          this.emitRuntimeStatusIfChanged();
        }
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
        this.loadingWithGpu = false;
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
    const previousAccelerator = this.accelerator;
    const wasLoadingWithGpu = this.loadingWithGpu;
    const activeGpuBackend =
      previousAccelerator === 'vulkan' ||
      previousAccelerator === 'metal' ||
      previousAccelerator === 'cuda';
    const stopping = this.isStopping || appLifecycle.isQuitting || this.stopPromise !== null;
    const crashedOnGpu = (wasLoadingWithGpu || activeGpuBackend) && !stopping;
    const modelToRecover =
      this.activeModelId ?? this.inFlightLoad?.modelId ?? this.lastLoadedModelId;

    if (this.shutdownResolve) {
      this.shutdownResolve();
      this.shutdownResolve = null;
    }

    this.clearHandshakeTimer();
    this.clearIdleTimer();
    this.clearStableResetTimer();
    this.loadingWithGpu = false;
    this.child = null;
    this.ready = false;
    this.activeModelId = null;
    this.accelerator = null;
    this.inFlightLoad = null;
    this.hasRealRequestSinceLoad = false;
    this.state = stopping ? 'stopped' : 'error';

    if (crashedOnGpu && !this.degradedToCpu) {
      this.degradedToCpu = true;
      this.logger.warn(
        `Local LLM utilityProcess crashed on GPU (phase=${wasLoadingWithGpu ? 'load' : 'runtime'}, backend=${previousAccelerator ?? 'auto'}, code=${code}); degraded to CPU for current session`,
      );
    }

    const err = new LocalLlmSupervisorError(
      stopping ? 'SERVICE_STOPPED' : 'PROCESS_EXITED',
      stopping ? '端侧推理服务已停止' : '端侧推理服务意外退出',
      { retryable: !stopping },
    );

    this.failStart(err);
    this.rejectAllPending(err);

    if (stopping) {
      this.runtimeState = this.resolveIdleRuntimeState();
      this.errorMessage = null;
      this.emitRuntimeStatusIfChanged();
      return;
    }

    this.consecutiveCrashCount += 1;
    if (this.consecutiveCrashCount > this.maxCrashRestarts) {
      this.runtimeState = 'error';
      this.errorMessage = `端侧推理引擎多次异常退出（已达重启上限 ${this.maxCrashRestarts} 次），请点击「重置引擎」后重试`;
      this.logger.error(
        `Local LLM crashed ${this.consecutiveCrashCount} times; automatic restart halted`,
      );
      this.emitRuntimeStatusIfChanged();
      return;
    }

    const delayMs =
      this.crashBackoffDelaysMs[this.consecutiveCrashCount - 1] ??
      this.crashBackoffDelaysMs.at(-1) ??
      4_000;
    this.runtimeState = 'error';
    this.errorMessage = '端侧推理引擎意外中断，正在自动恢复';
    this.emitRuntimeStatusIfChanged();

    this.logger.warn(
      `Scheduling local-llm backoff restart #${this.consecutiveCrashCount} in ${delayMs}ms`,
    );
    this.clearCrashRestartTimer();
    this.crashRestartTimer = setTimeout(() => {
      this.crashRestartTimer = null;
      void this.recoverAfterCrash(modelToRecover);
    }, delayMs);
  }

  private killChild(): void {
    this.clearHandshakeTimer();
    this.clearIdleTimer();
    this.clearStableResetTimer();
    this.loadingWithGpu = false;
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
    this.accelerator = null;
    this.inFlightLoad = null;
  }

  private clearHandshakeTimer(): void {
    if (this.handshakeTimer) {
      clearTimeout(this.handshakeTimer);
      this.handshakeTimer = null;
    }
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private clearCrashRestartTimer(): void {
    if (this.crashRestartTimer) {
      clearTimeout(this.crashRestartTimer);
      this.crashRestartTimer = null;
    }
  }

  private clearStableResetTimer(): void {
    if (this.stableResetTimer) {
      clearTimeout(this.stableResetTimer);
      this.stableResetTimer = null;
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
