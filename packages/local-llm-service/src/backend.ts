import type {
  LocalLlmAccelerator,
  LocalLlmErrorCode,
  LocalLlmFinishReason,
  LocalLlmGpuPreference,
} from './protocol.ts';

export interface LocalLlmLoadModelInput {
  modelId: string;
  modelPath: string;
  gpuPreference?: LocalLlmGpuPreference;
  contextSize?: number;
}

export interface LocalLlmLoadModelResult {
  modelId: string;
  accelerator: LocalLlmAccelerator;
  loadTimeMs: number;
}

export interface LocalLlmGenerateInput {
  systemPrompt?: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
  disableThinking?: boolean;
  jsonSchema?: Record<string, unknown>;
  stream?: boolean;
  signal?: AbortSignal;
  onChunk?: (delta: string) => void;
}

export interface LocalLlmGenerateResult {
  text: string;
  accelerator: LocalLlmAccelerator;
  elapsedMs: number;
  finishReason: LocalLlmFinishReason;
}

export interface LocalLlmBackendInfo {
  isMock: boolean;
  accelerator: LocalLlmAccelerator | null;
  activeModelId: string | null;
}

export interface ILocalLlmBackend {
  readonly isMock: boolean;
  getInfo(): LocalLlmBackendInfo;
  loadModel(input: LocalLlmLoadModelInput): Promise<LocalLlmLoadModelResult>;
  unloadModel(): Promise<string | null>;
  generate(input: LocalLlmGenerateInput): Promise<LocalLlmGenerateResult>;
  dispose(): Promise<void>;
}

export class LocalLlmBackendError extends Error {
  public readonly code: LocalLlmErrorCode;
  public readonly retryable: boolean;
  public readonly fallbackToCpuSuggested: boolean;

  constructor(
    code: LocalLlmErrorCode,
    message: string,
    options?: { retryable?: boolean; fallbackToCpuSuggested?: boolean; cause?: unknown },
  ) {
    super(message, options?.cause ? { cause: options.cause } : undefined);
    this.name = 'LocalLlmBackendError';
    this.code = code;
    this.retryable = options?.retryable ?? false;
    this.fallbackToCpuSuggested = options?.fallbackToCpuSuggested ?? false;
  }
}

export interface MockLocalLlmBackendOptions {
  chunkSize?: number;
  chunkDelayMs?: number;
  responder?: (input: LocalLlmGenerateInput) => string;
}

function buildDeterministicJsonFromSchema(schema: Record<string, unknown>): unknown {
  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    return schema.enum[0];
  }
  if ('const' in schema) {
    return schema.const;
  }
  if (Array.isArray(schema.oneOf) && schema.oneOf.length > 0) {
    const first = schema.oneOf[0];
    if (first && typeof first === 'object') {
      return buildDeterministicJsonFromSchema(first as Record<string, unknown>);
    }
  }

  const rawType = schema.type;
  const type = Array.isArray(rawType) ? rawType[0] : rawType;

  switch (type) {
    case 'object': {
      const properties =
        schema.properties && typeof schema.properties === 'object'
          ? (schema.properties as Record<string, unknown>)
          : {};
      const result: Record<string, unknown> = {};
      for (const [key, propSchema] of Object.entries(properties)) {
        if (propSchema && typeof propSchema === 'object') {
          result[key] = buildDeterministicJsonFromSchema(propSchema as Record<string, unknown>);
        } else {
          result[key] = null;
        }
      }
      return result;
    }
    case 'array': {
      const items = schema.items;
      if (items && typeof items === 'object') {
        return [buildDeterministicJsonFromSchema(items as Record<string, unknown>)];
      }
      return [];
    }
    case 'integer':
      return 0;
    case 'number':
      return 0.5;
    case 'boolean':
      return true;
    case 'null':
      return null;
    default:
      return 'mock';
  }
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    if (signal?.aborted) {
      return Promise.reject(
        new LocalLlmBackendError('ABORTED', 'Generation aborted', { cause: signal.reason }),
      );
    }
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new LocalLlmBackendError('ABORTED', 'Generation aborted', { cause: signal.reason }));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(new LocalLlmBackendError('ABORTED', 'Generation aborted', { cause: signal?.reason }));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export class MockLocalLlmBackend implements ILocalLlmBackend {
  public readonly isMock = true;

  private readonly chunkSize: number;
  private readonly chunkDelayMs: number;
  private readonly responder?: (input: LocalLlmGenerateInput) => string;

  private activeModelId: string | null = null;

  constructor(options?: MockLocalLlmBackendOptions) {
    this.chunkSize = Math.max(1, options?.chunkSize ?? 6);
    this.chunkDelayMs = Math.max(0, options?.chunkDelayMs ?? 0);
    this.responder = options?.responder;
  }

  public getInfo(): LocalLlmBackendInfo {
    return {
      isMock: true,
      accelerator: 'mock',
      activeModelId: this.activeModelId,
    };
  }

  public async loadModel(input: LocalLlmLoadModelInput): Promise<LocalLlmLoadModelResult> {
    const start = performance.now();
    this.activeModelId = input.modelId;
    return {
      modelId: input.modelId,
      accelerator: 'mock',
      loadTimeMs: Math.max(0, Math.round(performance.now() - start)),
    };
  }

  public async unloadModel(): Promise<string | null> {
    const previous = this.activeModelId;
    this.activeModelId = null;
    return previous;
  }

  public async generate(input: LocalLlmGenerateInput): Promise<LocalLlmGenerateResult> {
    if (!this.activeModelId) {
      throw new LocalLlmBackendError('MODEL_NOT_LOADED', 'No local model is currently loaded');
    }

    if (input.signal?.aborted) {
      throw new LocalLlmBackendError('ABORTED', 'Generation aborted before start', {
        cause: input.signal.reason,
      });
    }

    const start = performance.now();
    const fullText = this.buildOutputText(input);

    if (input.stream !== false && input.onChunk) {
      for (let offset = 0; offset < fullText.length; offset += this.chunkSize) {
        if (input.signal?.aborted) {
          throw new LocalLlmBackendError('ABORTED', 'Generation aborted during streaming', {
            cause: input.signal.reason,
          });
        }
        if (this.chunkDelayMs > 0) {
          await sleepWithAbort(this.chunkDelayMs, input.signal);
        }
        const delta = fullText.slice(offset, offset + this.chunkSize);
        input.onChunk(delta);
      }
    } else if (this.chunkDelayMs > 0) {
      await sleepWithAbort(this.chunkDelayMs, input.signal);
    }

    return {
      text: fullText,
      accelerator: 'mock',
      elapsedMs: Math.max(0, Math.round(performance.now() - start)),
      finishReason: 'stop',
    };
  }

  public async dispose(): Promise<void> {
    this.activeModelId = null;
  }

  private buildOutputText(input: LocalLlmGenerateInput): string {
    if (this.responder) {
      return this.responder(input);
    }
    if (input.jsonSchema) {
      return JSON.stringify(buildDeterministicJsonFromSchema(input.jsonSchema));
    }
    const trimmed = input.userPrompt.trim();
    return `[mock:${this.activeModelId ?? 'none'}] ${trimmed}`;
  }
}

export interface NodeLlamaCppGrammarLike {
  [key: string]: unknown;
}

export interface NodeLlamaCppSequenceLike {
  dispose?(): Promise<void> | void;
}

export interface NodeLlamaCppContextLike {
  getSequence(): NodeLlamaCppSequenceLike;
  dispose(): Promise<void> | void;
}

export interface NodeLlamaCppModelLike {
  createContext(options?: { contextSize?: number }): Promise<NodeLlamaCppContextLike>;
  dispose(): Promise<void> | void;
}

export interface NodeLlamaCppInstanceLike {
  readonly gpu: 'vulkan' | 'metal' | 'cuda' | false;
  loadModel(options: { modelPath: string }): Promise<NodeLlamaCppModelLike>;
  createGrammarForJsonSchema(schema: Record<string, unknown>): Promise<NodeLlamaCppGrammarLike>;
  dispose(): Promise<void> | void;
}

export interface NodeLlamaCppChatSessionLike {
  getChatHistory(): unknown[];
  setChatHistory(history: unknown[]): void;
  prompt(
    prompt: string,
    options?: {
      temperature?: number;
      maxTokens?: number;
      grammar?: NodeLlamaCppGrammarLike;
      signal?: AbortSignal;
      onTextChunk?: (chunk: string) => void;
      budgets?: { thoughtTokens?: number };
    },
  ): Promise<string>;
  dispose?(): void;
}

export interface NodeLlamaCppModule {
  getLlama(options?: {
    gpu?:
      | 'auto'
      | 'metal'
      | 'cuda'
      | 'vulkan'
      | false
      | { type: 'auto'; exclude?: Array<'metal' | 'cuda' | 'vulkan'> };
    build?: 'auto' | 'never' | 'forceRebuild' | 'try' | 'autoAttempt';
    skipDownload?: boolean;
  }): Promise<NodeLlamaCppInstanceLike>;
  LlamaChatSession: new (options: {
    contextSequence: NodeLlamaCppSequenceLike;
    systemPrompt?: string;
  }) => NodeLlamaCppChatSessionLike;
}

export interface NodeLlamaCppBackendOptions {
  moduleLoader?: () => Promise<NodeLlamaCppModule>;
}

async function defaultLoadNodeLlamaCppModule(): Promise<NodeLlamaCppModule> {
  // 动态 ESM 导入外部依赖 node-llama-cpp，不内联打包以保留预编译二进制目录结构（ADR-0015）
  const mod = await import('node-llama-cpp');
  return mod as unknown as NodeLlamaCppModule;
}

function mapLlamaGpuToAccelerator(gpu: 'vulkan' | 'metal' | 'cuda' | false): LocalLlmAccelerator {
  if (gpu === false) {
    return 'cpu';
  }
  return gpu;
}

function isAbortLikeError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) {
    return true;
  }
  if (err instanceof Error && err.name === 'AbortError') {
    return true;
  }
  return false;
}

export class NodeLlamaCppBackend implements ILocalLlmBackend {
  public readonly isMock = false;

  private readonly moduleLoader: () => Promise<NodeLlamaCppModule>;

  private loadedModule: NodeLlamaCppModule | null = null;
  private llama: NodeLlamaCppInstanceLike | null = null;
  private currentGpuPreference: LocalLlmGpuPreference | null = null;
  private model: NodeLlamaCppModelLike | null = null;
  private context: NodeLlamaCppContextLike | null = null;
  private sequence: NodeLlamaCppSequenceLike | null = null;
  private session: NodeLlamaCppChatSessionLike | null = null;
  private sessionSystemPrompt: string | undefined = undefined;
  private sessionInitialHistory: unknown[] | null = null;
  private activeModelId: string | null = null;
  private accelerator: LocalLlmAccelerator | null = null;

  constructor(options?: NodeLlamaCppBackendOptions) {
    this.moduleLoader = options?.moduleLoader ?? defaultLoadNodeLlamaCppModule;
  }

  public getInfo(): LocalLlmBackendInfo {
    return {
      isMock: false,
      accelerator: this.accelerator,
      activeModelId: this.activeModelId,
    };
  }

  public async loadModel(input: LocalLlmLoadModelInput): Promise<LocalLlmLoadModelResult> {
    const start = performance.now();
    const gpuPreference: LocalLlmGpuPreference = input.gpuPreference ?? 'auto';

    await this.unloadModel();

    if (!this.loadedModule) {
      try {
        this.loadedModule = await this.moduleLoader();
      } catch (err) {
        throw new LocalLlmBackendError(
          'BACKEND_UNAVAILABLE',
          err instanceof Error ? err.message : 'Failed to dynamically import node-llama-cpp',
          { cause: err },
        );
      }
    }

    if (!this.llama || this.currentGpuPreference !== gpuPreference) {
      if (this.llama) {
        await this.llama.dispose();
        this.llama = null;
      }
      try {
        // 打包裁剪排除 *-cuda-ext，自动探测时显式排除 cuda（Windows 走 Vulkan、macOS 走 Metal）
        const gpuOption: false | { type: 'auto'; exclude: Array<'metal' | 'cuda' | 'vulkan'> } =
          gpuPreference === 'cpu' ? false : { type: 'auto', exclude: ['cuda'] };
        this.llama = await this.loadedModule.getLlama({
          gpu: gpuOption,
          build: 'never',
          skipDownload: true,
        });
        this.currentGpuPreference = gpuPreference;
        this.accelerator = mapLlamaGpuToAccelerator(this.llama.gpu);
      } catch (err) {
        throw new LocalLlmBackendError(
          gpuPreference === 'cpu' ? 'BACKEND_UNAVAILABLE' : 'GPU_INIT_FAILED',
          err instanceof Error ? err.message : 'Failed to initialize llama backend',
          {
            cause: err,
            retryable: gpuPreference !== 'cpu',
            fallbackToCpuSuggested: gpuPreference !== 'cpu',
          },
        );
      }
    }

    try {
      this.model = await this.llama.loadModel({ modelPath: input.modelPath });
      this.context = await this.model.createContext(
        input.contextSize ? { contextSize: input.contextSize } : undefined,
      );
      this.sequence = this.context.getSequence();
      this.activeModelId = input.modelId;
    } catch (err) {
      await this.unloadModel();
      throw new LocalLlmBackendError(
        'MODEL_LOAD_FAILED',
        err instanceof Error ? err.message : `Failed to load local model: ${input.modelId}`,
        {
          cause: err,
          retryable: gpuPreference !== 'cpu',
          fallbackToCpuSuggested: gpuPreference !== 'cpu',
        },
      );
    }

    return {
      modelId: input.modelId,
      accelerator: this.accelerator ?? 'cpu',
      loadTimeMs: Math.max(0, Math.round(performance.now() - start)),
    };
  }

  public async unloadModel(): Promise<string | null> {
    const previous = this.activeModelId;
    this.activeModelId = null;
    this.sessionSystemPrompt = undefined;
    this.sessionInitialHistory = null;

    if (this.session) {
      try {
        this.session.dispose?.();
      } catch {
        // ignore session disposal errors
      }
      this.session = null;
    }
    if (this.sequence) {
      try {
        await this.sequence.dispose?.();
      } catch {
        // ignore sequence disposal errors
      }
      this.sequence = null;
    }
    if (this.context) {
      try {
        await this.context.dispose();
      } catch {
        // ignore context disposal errors
      }
      this.context = null;
    }
    if (this.model) {
      try {
        await this.model.dispose();
      } catch {
        // ignore model disposal errors
      }
      this.model = null;
    }
    return previous;
  }

  public async generate(input: LocalLlmGenerateInput): Promise<LocalLlmGenerateResult> {
    if (!this.activeModelId || !this.llama || !this.sequence || !this.loadedModule) {
      throw new LocalLlmBackendError('MODEL_NOT_LOADED', 'No local model is currently loaded');
    }

    if (input.signal?.aborted) {
      throw new LocalLlmBackendError('ABORTED', 'Generation aborted before start', {
        cause: input.signal.reason,
      });
    }

    const start = performance.now();

    let grammar: NodeLlamaCppGrammarLike | undefined;
    if (input.jsonSchema) {
      try {
        grammar = await this.llama.createGrammarForJsonSchema(input.jsonSchema);
      } catch (err) {
        throw new LocalLlmBackendError(
          'INVALID_SCHEMA',
          err instanceof Error ? err.message : 'Invalid JSON schema for grammar generation',
          { cause: err },
        );
      }
    }

    // 复用同一 LlamaContextSequence 与同 systemPrompt 的会话，按初始历史复位以保留固定系统提示词 KV 前缀缓存
    if (!this.session || this.sessionSystemPrompt !== input.systemPrompt) {
      this.session?.dispose?.();
      this.session = new this.loadedModule.LlamaChatSession({
        contextSequence: this.sequence,
        systemPrompt: input.systemPrompt,
      });
      this.sessionSystemPrompt = input.systemPrompt;
      this.sessionInitialHistory = this.session.getChatHistory();
    } else if (this.sessionInitialHistory) {
      this.session.setChatHistory(this.sessionInitialHistory);
    }

    const disableThinking = input.disableThinking !== false;
    const stream = input.stream !== false;

    try {
      const text = await this.session.prompt(input.userPrompt, {
        temperature: input.temperature ?? 0,
        ...(input.maxTokens !== undefined ? { maxTokens: input.maxTokens } : {}),
        ...(grammar ? { grammar } : {}),
        ...(input.signal ? { signal: input.signal } : {}),
        ...(stream && input.onChunk ? { onTextChunk: input.onChunk } : {}),
        ...(disableThinking ? { budgets: { thoughtTokens: 0 } } : {}),
      });

      return {
        text,
        accelerator: this.accelerator ?? 'cpu',
        elapsedMs: Math.max(0, Math.round(performance.now() - start)),
        finishReason: 'stop',
      };
    } catch (err) {
      if (isAbortLikeError(err, input.signal)) {
        throw new LocalLlmBackendError('ABORTED', 'Generation aborted', { cause: err });
      }
      throw new LocalLlmBackendError(
        'GENERATION_FAILED',
        err instanceof Error ? err.message : 'Local LLM generation failed',
        { cause: err },
      );
    }
  }

  public async dispose(): Promise<void> {
    await this.unloadModel();
    if (this.llama) {
      try {
        await this.llama.dispose();
      } catch {
        // ignore llama disposal errors
      }
      this.llama = null;
    }
    this.currentGpuPreference = null;
    this.accelerator = null;
  }
}

export interface CreateLocalLlmBackendOptions {
  forceMock?: boolean;
  mockOptions?: MockLocalLlmBackendOptions;
  nodeLlamaCppLoader?: () => Promise<NodeLlamaCppModule>;
}

export function shouldUseMockLocalLlm(
  options?: Pick<CreateLocalLlmBackendOptions, 'forceMock'>,
): boolean {
  if (options?.forceMock) {
    return true;
  }
  if (process.env.SNAPWORD_LOCAL_LLM_MOCK === '1') {
    return true;
  }
  if (process.env.VITEST || process.env.NODE_ENV === 'test') {
    return true;
  }
  return false;
}

export function createLocalLlmBackend(options?: CreateLocalLlmBackendOptions): ILocalLlmBackend {
  if (shouldUseMockLocalLlm(options)) {
    return new MockLocalLlmBackend(options?.mockOptions);
  }
  return new NodeLlamaCppBackend({
    moduleLoader: options?.nodeLlamaCppLoader,
  });
}
