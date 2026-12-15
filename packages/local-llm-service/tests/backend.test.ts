import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createLocalLlmBackend,
  type ILocalLlmBackend,
  LocalLlmBackendError,
  MockLocalLlmBackend,
  NodeLlamaCppBackend,
  type NodeLlamaCppModule,
} from '../src/index.ts';

describe('@app/local-llm-service · createLocalLlmBackend & MockLocalLlmBackend contract', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('falls back to MockLocalLlmBackend in the VITEST environment without touching node-llama-cpp', () => {
    const backend = createLocalLlmBackend();
    expect(backend).toBeInstanceOf(MockLocalLlmBackend);
    expect(backend.isMock).toBe(true);
    expect(backend.getInfo()).toEqual({
      isMock: true,
      accelerator: 'mock',
      activeModelId: null,
    });
  });

  it('honors SNAPWORD_LOCAL_LLM_MOCK=1 even when VITEST env is cleared', () => {
    vi.stubEnv('VITEST', '');
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('SNAPWORD_LOCAL_LLM_MOCK', '1');

    const backend = createLocalLlmBackend();
    expect(backend).toBeInstanceOf(MockLocalLlmBackend);
    expect(backend.isMock).toBe(true);
  });

  it('honors explicit forceMock option', () => {
    vi.stubEnv('VITEST', '');
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('SNAPWORD_LOCAL_LLM_MOCK', '');

    const backend = createLocalLlmBackend({ forceMock: true });
    expect(backend).toBeInstanceOf(MockLocalLlmBackend);
  });

  it('loads, streams deterministic chunks, enforces JSON schema output, supports abort, and unloads', async () => {
    const backend: ILocalLlmBackend = new MockLocalLlmBackend({
      chunkSize: 4,
      chunkDelayMs: 5,
    });

    const loaded = await backend.loadModel({
      modelId: 'qwen3.5-2b',
      modelPath: '/tmp/qwen3.5-2b.gguf',
      gpuPreference: 'auto',
    });
    expect(loaded.modelId).toBe('qwen3.5-2b');
    expect(loaded.accelerator).toBe('mock');
    expect(backend.getInfo().activeModelId).toBe('qwen3.5-2b');

    // 1. 流式分片输出
    const chunks: string[] = [];
    const streamRes = await backend.generate({
      systemPrompt: 'Translate English to Chinese.',
      userPrompt: 'Hello world',
      stream: true,
      onChunk: (delta) => chunks.push(delta),
    });
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.join('')).toBe(streamRes.text);
    expect(streamRes.accelerator).toBe('mock');
    expect(streamRes.finishReason).toBe('stop');

    // 2. JSON Schema 透传生成合法结构化 JSON
    const schema = {
      type: 'object',
      properties: {
        contextualMeaning: { type: 'string' },
        selectedIndex: { type: 'integer' },
        confidence: { type: 'number' },
        matched: { type: 'boolean' },
        tags: { type: 'array', items: { type: 'string' } },
      },
      required: ['contextualMeaning', 'selectedIndex'],
    };
    const jsonRes = await backend.generate({
      userPrompt: 'Pick meaning for run',
      jsonSchema: schema,
      stream: false,
    });
    const parsed = JSON.parse(jsonRes.text) as Record<string, unknown>;
    expect(typeof parsed.contextualMeaning).toBe('string');
    expect(typeof parsed.selectedIndex).toBe('number');
    expect(typeof parsed.confidence).toBe('number');
    expect(typeof parsed.matched).toBe('boolean');
    expect(Array.isArray(parsed.tags)).toBe(true);

    // 3. 中止信号拦截
    const controller = new AbortController();
    controller.abort(new Error('user_stopped'));
    await expect(
      backend.generate({
        userPrompt: 'This should abort immediately',
        signal: controller.signal,
      }),
    ).rejects.toThrow();

    // 4. 卸载模型清理 activeModelId
    const unloaded = await backend.unloadModel();
    expect(unloaded).toBe('qwen3.5-2b');
    expect(backend.getInfo().activeModelId).toBeNull();
  });
});

describe('@app/local-llm-service · NodeLlamaCppBackend dynamic ESM loader & contract', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  function createFakeNodeLlamaCppModule(options?: {
    gpu?: 'vulkan' | 'metal' | false;
    failGpuInit?: boolean;
  }) {
    const calls = {
      getLlama: [] as unknown[],
      loadModel: [] as unknown[],
      createContext: [] as unknown[],
      createGrammarForJsonSchema: [] as unknown[],
      sessionConstructs: [] as unknown[],
      setChatHistory: [] as unknown[],
      prompts: [] as Array<{ prompt: string; options: Record<string, unknown> }>,
      disposed: [] as string[],
    };

    const fakeSequence = {
      dispose: vi.fn(async () => {
        calls.disposed.push('sequence');
      }),
    };

    const fakeContext = {
      getSequence: vi.fn(() => fakeSequence),
      dispose: vi.fn(async () => {
        calls.disposed.push('context');
      }),
    };

    const fakeModel = {
      createContext: vi.fn(async (opts?: unknown) => {
        calls.createContext.push(opts);
        return fakeContext;
      }),
      dispose: vi.fn(async () => {
        calls.disposed.push('model');
      }),
    };

    const fakeLlama = {
      gpu: options?.gpu ?? 'vulkan',
      loadModel: vi.fn(async (opts: unknown) => {
        calls.loadModel.push(opts);
        return fakeModel;
      }),
      createGrammarForJsonSchema: vi.fn(async (schema: Record<string, unknown>) => {
        calls.createGrammarForJsonSchema.push(schema);
        return { __grammarFor: schema };
      }),
      dispose: vi.fn(async () => {
        calls.disposed.push('llama');
      }),
    };

    class FakeLlamaChatSession {
      public readonly initialHistory: unknown[];
      constructor(opts: { contextSequence: unknown; systemPrompt?: string }) {
        calls.sessionConstructs.push(opts);
        this.initialHistory = opts.systemPrompt
          ? [{ type: 'system', text: opts.systemPrompt }]
          : [];
      }
      public getChatHistory(): unknown[] {
        return [...this.initialHistory];
      }
      public setChatHistory(history: unknown[]): void {
        calls.setChatHistory.push(history);
      }
      public async prompt(
        promptText: string,
        promptOptions: Record<string, unknown> = {},
      ): Promise<string> {
        calls.prompts.push({ prompt: promptText, options: promptOptions });
        const signal = promptOptions.signal as AbortSignal | undefined;
        if (signal?.aborted) {
          throw signal.reason ?? new Error('aborted');
        }
        const onTextChunk = promptOptions.onTextChunk as ((chunk: string) => void) | undefined;
        const output = promptOptions.grammar ? '{"selectedIndex":0}' : '你好，世界';
        if (onTextChunk) {
          onTextChunk(output.slice(0, 2));
          onTextChunk(output.slice(2));
        }
        return output;
      }
      public dispose(): void {
        calls.disposed.push('session');
      }
    }

    const fakeModule: NodeLlamaCppModule = {
      getLlama: vi.fn(async (opts?: unknown) => {
        calls.getLlama.push(opts);
        if (options?.failGpuInit) {
          throw new Error('Vulkan device initialization failed');
        }
        return fakeLlama as never;
      }),
      LlamaChatSession: FakeLlamaChatSession as never,
    };

    return { fakeModule, calls };
  }

  it('selects NodeLlamaCppBackend when VITEST, NODE_ENV=test, and SNAPWORD_LOCAL_LLM_MOCK are inactive', () => {
    vi.stubEnv('VITEST', '');
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('SNAPWORD_LOCAL_LLM_MOCK', '');

    const { fakeModule } = createFakeNodeLlamaCppModule();
    const backend = createLocalLlmBackend({
      nodeLlamaCppLoader: async () => fakeModule,
    });
    expect(backend).toBeInstanceOf(NodeLlamaCppBackend);
    expect(backend.isMock).toBe(false);
  });

  it('loads model excluding cuda by default, reuses KV session for same systemPrompt, disables thinking, and passes JSON schema grammar', async () => {
    const { fakeModule, calls } = createFakeNodeLlamaCppModule({ gpu: 'vulkan' });
    const backend = new NodeLlamaCppBackend({
      moduleLoader: async () => fakeModule,
    });

    const loadRes = await backend.loadModel({
      modelId: 'qwen3.5-2b',
      modelPath: 'C:/models/qwen3.5-2b.gguf',
      gpuPreference: 'auto',
      contextSize: 4096,
    });
    expect(loadRes.accelerator).toBe('vulkan');
    expect(calls.getLlama[0]).toMatchObject({
      gpu: { type: 'auto', exclude: ['cuda'] },
      build: 'never',
      skipDownload: true,
    });

    // 首次生成：流式分片 + 禁用思考链 + 温度默认 0
    const chunks: string[] = [];
    const first = await backend.generate({
      systemPrompt: 'Fixed system prompt',
      userPrompt: 'Hello world',
      stream: true,
      onChunk: (c) => chunks.push(c),
    });
    expect(first.text).toBe('你好，世界');
    expect(chunks.join('')).toBe('你好，世界');
    expect(calls.prompts[0].options).toMatchObject({
      temperature: 0,
      budgets: { thoughtTokens: 0 },
    });

    // 同 systemPrompt 第二次生成：复用已有 LlamaChatSession + resetChatHistory（保留 KV 前缀）+ 透传 JSON Schema
    const schema = {
      type: 'object',
      properties: { selectedIndex: { type: 'integer' } },
      required: ['selectedIndex'],
    };
    const second = await backend.generate({
      systemPrompt: 'Fixed system prompt',
      userPrompt: 'Decide sense',
      jsonSchema: schema,
      stream: false,
    });
    expect(second.text).toBe('{"selectedIndex":0}');
    expect(calls.sessionConstructs).toHaveLength(1);
    expect(calls.setChatHistory).toHaveLength(1);
    expect(calls.createGrammarForJsonSchema).toEqual([schema]);
    expect(calls.prompts[1].options.grammar).toEqual({ __grammarFor: schema });

    // 卸载与释放
    expect(await backend.unloadModel()).toBe('qwen3.5-2b');
    await backend.dispose();
    expect(calls.disposed).toEqual(
      expect.arrayContaining(['session', 'context', 'model', 'llama']),
    );
  });

  it('recreates LlamaChatSession on same sequence when systemPrompt changes and respects disableThinking=false', async () => {
    const { fakeModule, calls } = createFakeNodeLlamaCppModule({ gpu: 'vulkan' });
    const backend = new NodeLlamaCppBackend({
      moduleLoader: async () => fakeModule,
    });

    await backend.loadModel({
      modelId: 'qwen3.5-2b',
      modelPath: '/models/qwen3.5-2b.gguf',
    });

    await backend.generate({
      systemPrompt: 'Prompt A',
      userPrompt: 'First',
      stream: false,
    });
    await backend.generate({
      systemPrompt: 'Prompt A',
      userPrompt: 'Second',
      stream: false,
    });
    // 同 systemPrompt 复用同一会话并按初始系统历史复位（KV 前缀缓存复用）
    expect(calls.sessionConstructs).toHaveLength(1);
    expect(calls.setChatHistory).toEqual([[{ type: 'system', text: 'Prompt A' }]]);
    expect(calls.prompts[0].options.budgets).toEqual({ thoughtTokens: 0 });
    expect(calls.prompts[1].options.budgets).toEqual({ thoughtTokens: 0 });

    // 切换 systemPrompt 时仅释放旧 session 并在同一 contextSequence 上重建
    await backend.generate({
      systemPrompt: 'Prompt B',
      userPrompt: 'Third',
      disableThinking: false,
      stream: false,
    });
    expect(calls.sessionConstructs).toHaveLength(2);
    expect(calls.disposed).toContain('session');
    expect(calls.disposed).not.toContain('sequence');
    expect(calls.prompts[2].options.budgets).toBeUndefined();

    await backend.dispose();
  });

  it('passes gpu: false when cpu preference is requested and suggests CPU fallback when GPU init fails', async () => {
    const cpuSetup = createFakeNodeLlamaCppModule({ gpu: false });
    const cpuBackend = new NodeLlamaCppBackend({
      moduleLoader: async () => cpuSetup.fakeModule,
    });
    const res = await cpuBackend.loadModel({
      modelId: 'qwen3.5-2b',
      modelPath: '/models/qwen3.5-2b.gguf',
      gpuPreference: 'cpu',
    });
    expect(res.accelerator).toBe('cpu');
    expect(cpuSetup.calls.getLlama[0]).toMatchObject({ gpu: false });

    const failSetup = createFakeNodeLlamaCppModule({ failGpuInit: true });
    const failBackend = new NodeLlamaCppBackend({
      moduleLoader: async () => failSetup.fakeModule,
    });
    await expect(
      failBackend.loadModel({
        modelId: 'qwen3.5-2b',
        modelPath: '/models/qwen3.5-2b.gguf',
        gpuPreference: 'auto',
      }),
    ).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof LocalLlmBackendError &&
        err.code === 'GPU_INIT_FAILED' &&
        err.fallbackToCpuSuggested === true
      );
    });
  });
});
