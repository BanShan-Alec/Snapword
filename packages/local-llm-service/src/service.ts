import {
  createLocalLlmBackend,
  type ILocalLlmBackend,
  LocalLlmBackendError,
  type MockLocalLlmBackendOptions,
  type NodeLlamaCppModule,
} from './backend.ts';
import {
  LOCAL_LLM_PROTOCOL_VERSION,
  type LocalLlmErrorCode,
  type LocalLlmGenerateMessage,
  type LocalLlmLoadModelMessage,
  type LocalLlmMainMessage,
  type LocalLlmServiceMessage,
  type LocalLlmServiceState,
  type LocalLlmShutdownMessage,
  type LocalLlmUnloadModelMessage,
} from './protocol.ts';

export const LOCAL_LLM_SERVICE_VERSION = '1.0.0';

export interface MessagePortLike {
  postMessage(message: unknown): void;
  // biome-ignore lint/suspicious/noExplicitAny: Support both Electron ParentPort and EventEmitter
  on(event: 'message', listener: (event: any) => void): this | void;
  // biome-ignore lint/suspicious/noExplicitAny: Support cleanup
  off?(event: 'message', listener: (event: any) => void): this | void;
  // biome-ignore lint/suspicious/noExplicitAny: Support cleanup
  removeListener?(event: string, listener: (...args: any[]) => void): this | void;
}

/**
 * 读取 Electron utilityProcess 注入的 parentPort。
 * 不直接引用 electron 类型包，保持子进程与主进程依赖图彻底隔离（ADR-0012 / ADR-0015）。
 */
export function getParentPort(): MessagePortLike | null {
  const parentPort = (process as unknown as { parentPort?: unknown }).parentPort;
  return parentPort ? (parentPort as MessagePortLike) : null;
}

export interface LocalLlmServiceOptions {
  port?: MessagePortLike;
  backend?: ILocalLlmBackend;
  forceMock?: boolean;
  mockOptions?: MockLocalLlmBackendOptions;
  nodeLlamaCppLoader?: () => Promise<NodeLlamaCppModule>;
  exitOnShutdown?: boolean;
  handshakeTimeoutMs?: number;
}

function createEnvelope() {
  return {
    protocolVersion: LOCAL_LLM_PROTOCOL_VERSION,
    sentAt: new Date().toISOString(),
  };
}

/**
 * 端侧推理守护进程实现（LocalLlmService）。
 * 运行在独立的 Electron utilityProcess 中，通过 parentPort 与主进程通信。
 */
export class LocalLlmService {
  private readonly port: MessagePortLike | null;
  private readonly backend: ILocalLlmBackend;
  private readonly exitOnShutdown: boolean;
  private readonly handshakeTimeoutMs: number;

  private state: LocalLlmServiceState = 'starting';
  private startedAt: string;
  private startTime: number;
  private handshakeTimer: ReturnType<typeof setTimeout> | null = null;
  // biome-ignore lint/suspicious/noExplicitAny: Listener shape differs between Electron ParentPort and EventEmitter
  private messageListener: ((event: any) => void) | null = null;

  private activeAbortController: {
    requestId: string;
    controller: AbortController;
  } | null = null;
  private activeGeneratePromise: Promise<void> | null = null;
  private busy = false;

  constructor(options?: LocalLlmServiceOptions) {
    this.port = options?.port ?? getParentPort();
    this.backend =
      options?.backend ??
      createLocalLlmBackend({
        forceMock: options?.forceMock,
        mockOptions: options?.mockOptions,
        nodeLlamaCppLoader: options?.nodeLlamaCppLoader,
      });
    this.exitOnShutdown = options?.exitOnShutdown ?? true;
    this.handshakeTimeoutMs = options?.handshakeTimeoutMs ?? 5000;
    this.startedAt = new Date().toISOString();
    this.startTime = performance.now();
  }

  public getState(): LocalLlmServiceState {
    return this.state;
  }

  public getBackend(): ILocalLlmBackend {
    return this.backend;
  }

  public start(): void {
    if (!this.port) {
      this.state = 'error';
      return;
    }

    this.state = 'starting';
    this.startedAt = new Date().toISOString();
    this.startTime = performance.now();

    // biome-ignore lint/suspicious/noExplicitAny: Unwrap Electron MessageEvent or raw payload
    this.messageListener = (event: any) => {
      const data = event && typeof event === 'object' && 'data' in event ? event.data : event;
      void this.handleMessage(data as LocalLlmMainMessage);
    };
    this.port.on('message', this.messageListener);

    this.postMessage({
      ...createEnvelope(),
      type: 'hello',
      serviceVersion: LOCAL_LLM_SERVICE_VERSION,
      isMock: this.backend.isMock,
      pid: process.pid,
      startedAt: this.startedAt,
    });

    this.handshakeTimer = setTimeout(() => {
      if (this.state === 'starting') {
        this.state = 'error';
        if (this.exitOnShutdown) {
          process.exit(1);
        }
      }
    }, this.handshakeTimeoutMs);
  }

  public async stop(): Promise<void> {
    this.state = 'stopping';
    if (this.handshakeTimer) {
      clearTimeout(this.handshakeTimer);
      this.handshakeTimer = null;
    }
    if (this.activeAbortController) {
      this.activeAbortController.controller.abort('service_stopping');
      this.activeAbortController = null;
    }
    if (this.port && this.messageListener) {
      if (typeof this.port.off === 'function') {
        this.port.off('message', this.messageListener);
      } else if (typeof this.port.removeListener === 'function') {
        this.port.removeListener('message', this.messageListener);
      }
      this.messageListener = null;
    }
    while (this.activeGeneratePromise !== null) {
      const pendingGenerate = this.activeGeneratePromise;
      try {
        await pendingGenerate;
      } catch {
        // ignore abort/cleanup errors from in-flight generation before disposing backend
      }
    }
    try {
      await this.backend.dispose();
    } catch {
      // ignore disposal failures during shutdown
    }
  }

  public postMessage(message: LocalLlmServiceMessage): void {
    if (!this.port) {
      return;
    }
    try {
      this.port.postMessage(message);
    } catch {
      // Port closed or process terminating
    }
  }

  private postError(
    requestId: string | undefined,
    code: LocalLlmErrorCode,
    message: string,
    extra?: { retryable?: boolean; fallbackToCpuSuggested?: boolean },
  ): void {
    this.postMessage({
      ...createEnvelope(),
      type: 'error',
      ...(requestId !== undefined ? { requestId } : {}),
      code,
      message,
      ...(extra?.retryable !== undefined ? { retryable: extra.retryable } : {}),
      ...(extra?.fallbackToCpuSuggested !== undefined
        ? { fallbackToCpuSuggested: extra.fallbackToCpuSuggested }
        : {}),
    });
  }

  private async handleMessage(msg: LocalLlmMainMessage): Promise<void> {
    if (!msg || typeof msg !== 'object' || !('type' in msg)) {
      return;
    }

    switch (msg.type) {
      case 'hello_ack': {
        if (this.handshakeTimer) {
          clearTimeout(this.handshakeTimer);
          this.handshakeTimer = null;
        }
        this.state = 'ready';
        const info = this.backend.getInfo();
        this.postMessage({
          ...createEnvelope(),
          type: 'ready',
          isMock: info.isMock,
          accelerator: info.accelerator,
          activeModelId: info.activeModelId,
        });
        break;
      }

      case 'load_model': {
        await this.handleLoadModel(msg);
        break;
      }

      case 'unload_model': {
        await this.handleUnloadModel(msg);
        break;
      }

      case 'generate': {
        await this.handleGenerate(msg);
        break;
      }

      case 'abort': {
        if (this.activeAbortController && this.activeAbortController.requestId === msg.requestId) {
          this.activeAbortController.controller.abort(msg.reason ?? 'aborted');
        }
        break;
      }

      case 'status': {
        const info = this.backend.getInfo();
        this.postMessage({
          ...createEnvelope(),
          type: 'status_result',
          requestId: msg.requestId,
          state: this.state,
          isMock: info.isMock,
          accelerator: info.accelerator,
          activeModelId: info.activeModelId,
          uptimeMs: Math.max(0, Math.round(performance.now() - this.startTime)),
        });
        break;
      }

      case 'shutdown': {
        await this.handleShutdown(msg);
        break;
      }

      default:
        break;
    }
  }

  private hasAbortingGeneration(): boolean {
    return (
      this.busy &&
      Boolean(this.activeAbortController?.controller.signal.aborted) &&
      this.activeGeneratePromise !== null
    );
  }

  /**
   * 若上一条生成已被显式 abort 但底层尚未完成异步退栈清理，等待其收尾后再承接新请求，
   * 避免超时/取消后紧随其后的下一条推理收到误报 BUSY。
   */
  private async waitForAbortingGenerationIfAny(): Promise<void> {
    while (this.hasAbortingGeneration()) {
      const pending = this.activeGeneratePromise;
      if (!pending) break;
      try {
        await pending;
      } catch {
        // ignore cleanup errors from the aborted operation
      }
    }
  }

  private async handleLoadModel(msg: LocalLlmLoadModelMessage): Promise<void> {
    if (this.hasAbortingGeneration()) {
      await this.waitForAbortingGenerationIfAny();
    }
    if (this.busy) {
      this.postError(msg.requestId, 'BUSY', 'Local LLM service is busy with another operation', {
        retryable: true,
      });
      return;
    }

    this.busy = true;
    this.state = 'loading';
    try {
      const result = await this.backend.loadModel({
        modelId: msg.modelId,
        modelPath: msg.modelPath,
        gpuPreference: msg.gpuPreference,
        contextSize: msg.contextSize,
      });
      this.state = 'ready';
      this.postMessage({
        ...createEnvelope(),
        type: 'model_loaded',
        requestId: msg.requestId,
        modelId: result.modelId,
        accelerator: result.accelerator,
        loadTimeMs: result.loadTimeMs,
        isMock: this.backend.isMock,
      });
    } catch (err) {
      this.state = 'ready';
      if (err instanceof LocalLlmBackendError) {
        this.postError(msg.requestId, err.code, err.message, {
          retryable: err.retryable,
          fallbackToCpuSuggested: err.fallbackToCpuSuggested,
        });
      } else {
        this.postError(
          msg.requestId,
          'MODEL_LOAD_FAILED',
          err instanceof Error ? err.message : 'Failed to load model',
        );
      }
    } finally {
      this.busy = false;
    }
  }

  private async handleUnloadModel(msg: LocalLlmUnloadModelMessage): Promise<void> {
    if (this.hasAbortingGeneration()) {
      await this.waitForAbortingGenerationIfAny();
    }
    if (this.busy) {
      this.postError(msg.requestId, 'BUSY', 'Cannot unload model while service is busy', {
        retryable: true,
      });
      return;
    }

    this.busy = true;
    try {
      const previousModelId = await this.backend.unloadModel();
      this.postMessage({
        ...createEnvelope(),
        type: 'model_unloaded',
        requestId: msg.requestId,
        previousModelId,
      });
    } catch (err) {
      this.postError(
        msg.requestId,
        'GENERATION_FAILED',
        err instanceof Error ? err.message : 'Failed to unload model',
      );
    } finally {
      this.busy = false;
    }
  }

  private async handleGenerate(msg: LocalLlmGenerateMessage): Promise<void> {
    if (this.hasAbortingGeneration()) {
      await this.waitForAbortingGenerationIfAny();
    }
    if (this.busy) {
      this.postError(msg.requestId, 'BUSY', 'Local LLM service is already handling a request', {
        retryable: true,
      });
      return;
    }

    this.busy = true;
    this.state = 'generating';
    const controller = new AbortController();
    this.activeAbortController = { requestId: msg.requestId, controller };

    const run = this.executeGenerate(msg, controller);
    this.activeGeneratePromise = run;
    try {
      await run;
    } finally {
      if (this.activeGeneratePromise === run) {
        this.activeGeneratePromise = null;
      }
    }
  }

  private async executeGenerate(
    msg: LocalLlmGenerateMessage,
    controller: AbortController,
  ): Promise<void> {
    let seq = 0;

    try {
      const result = await this.backend.generate({
        systemPrompt: msg.systemPrompt,
        userPrompt: msg.userPrompt,
        temperature: msg.temperature,
        maxTokens: msg.maxTokens,
        disableThinking: msg.disableThinking,
        jsonSchema: msg.jsonSchema,
        stream: msg.stream,
        signal: controller.signal,
        onChunk:
          msg.stream === false
            ? undefined
            : (delta) => {
                this.postMessage({
                  ...createEnvelope(),
                  type: 'chunk',
                  requestId: msg.requestId,
                  delta,
                  seq: seq++,
                });
              },
      });

      if (controller.signal.aborted) {
        this.postMessage({
          ...createEnvelope(),
          type: 'aborted',
          requestId: msg.requestId,
          reason:
            typeof controller.signal.reason === 'string' ? controller.signal.reason : undefined,
        });
      } else {
        this.postMessage({
          ...createEnvelope(),
          type: 'done',
          requestId: msg.requestId,
          text: result.text,
          accelerator: result.accelerator,
          elapsedMs: result.elapsedMs,
          finishReason: result.finishReason,
        });
      }
    } catch (err) {
      if (
        controller.signal.aborted ||
        (err instanceof LocalLlmBackendError && err.code === 'ABORTED')
      ) {
        this.postMessage({
          ...createEnvelope(),
          type: 'aborted',
          requestId: msg.requestId,
          reason:
            typeof controller.signal.reason === 'string' ? controller.signal.reason : undefined,
        });
      } else if (err instanceof LocalLlmBackendError) {
        this.postError(msg.requestId, err.code, err.message, {
          retryable: err.retryable,
          fallbackToCpuSuggested: err.fallbackToCpuSuggested,
        });
      } else {
        this.postError(
          msg.requestId,
          'GENERATION_FAILED',
          err instanceof Error ? err.message : 'Local LLM generation failed',
        );
      }
    } finally {
      if (this.activeAbortController?.requestId === msg.requestId) {
        this.activeAbortController = null;
      }
      if (this.state === 'generating') {
        this.state = 'ready';
      }
      this.busy = false;
    }
  }

  private async handleShutdown(msg: LocalLlmShutdownMessage): Promise<void> {
    await this.stop();
    this.postMessage({
      ...createEnvelope(),
      type: 'shutdown_ack',
      requestId: msg.requestId,
    });
    if (this.exitOnShutdown) {
      setTimeout(() => {
        process.exit(0);
      }, 10);
    }
  }
}
