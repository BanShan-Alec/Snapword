import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createLocalLlmBackend,
  type ILocalLlmBackend,
  LocalLlmBackendError,
  MockLocalLlmBackend,
  NodeLlamaCppBackend,
  type NodeLlamaCppModule,
  normalizeJsonSchemaForLlama,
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

  it('produces deterministic schema-valid word-judge-v1 and word-v1 JSON by default and supports delay/abort fault injection', async () => {
    const wordJudgeSchema = {
      type: 'object',
      additionalProperties: false,
      required: ['context_sense', 'matched_index'],
      properties: {
        context_sense: { type: 'string' },
        matched_index: { type: ['integer', 'null'] },
      },
    };
    const wordV1Schema = {
      type: 'object',
      additionalProperties: false,
      required: [
        'word',
        'phonetic_us',
        'phonetic_uk',
        'context_sense',
        'context_snippet',
        'senses',
      ],
      properties: {
        word: { type: 'string' },
        phonetic_us: { type: 'string' },
        phonetic_uk: { type: ['string', 'null'] },
        context_sense: { type: ['string', 'null'] },
        context_snippet: { type: ['string', 'null'] },
        senses: {
          type: 'array',
          minItems: 1,
          maxItems: 5,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['pos', 'def', 'example'],
            properties: {
              pos: { type: 'string' },
              def: { type: 'string' },
              example: { type: 'string' },
            },
          },
        },
      },
    };

    const backend = new MockLocalLlmBackend();
    await backend.loadModel({
      modelId: 'qwen3.5-2b',
      modelPath: '/models/qwen3.5-2b.gguf',
    });

    // 1. word-judge-v1 默认确定性输出：从候选列表提取语义并返回合法下标
    const judgeRes = await backend.generate({
      userPrompt:
        'Word: <<<TEXT>>>thread<<<END>>>\nContext: <<<CONTEXT>>>Spawn a worker thread.<<<END>>>\nCandidate senses:\n0: n. 线；细丝\n1: [计] 线程；线索\nPersona: 技术专家',
      jsonSchema: wordJudgeSchema,
      stream: false,
    });
    const judgeJson = JSON.parse(judgeRes.text) as Record<string, unknown>;
    expect(judgeJson.matched_index).toBe(0);
    expect(typeof judgeJson.context_sense).toBe('string');
    expect(judgeJson.context_sense).toBe('线；细丝');

    // 2. word-v1 带语境默认确定性输出：保留目标词、原句片段与非空例句
    const wordWithContextRes = await backend.generate({
      userPrompt:
        'Selected word:\n<<<TEXT>>>\nturbopack\n<<<END>>>\n\nContext (optional; may be empty):\n<<<CONTEXT>>>\nWe migrated to turbopack for faster builds.\n<<<END>>>',
      jsonSchema: wordV1Schema,
      stream: true,
    });
    const wordWithContext = JSON.parse(wordWithContextRes.text) as {
      word: string;
      phonetic_us: string;
      phonetic_uk: string | null;
      context_sense: string | null;
      context_snippet: string | null;
      senses: Array<{ pos: string; def: string; example: string }>;
    };
    expect(wordWithContext.word).toBe('turbopack');
    expect(wordWithContext.phonetic_us.length).toBeGreaterThan(0);
    expect(wordWithContext.context_sense).not.toBeNull();
    expect(wordWithContext.context_snippet).toBe('We migrated to turbopack for faster builds.');
    expect(wordWithContext.senses.length).toBeGreaterThanOrEqual(1);
    expect(wordWithContext.senses[0].example).toContain('turbopack');

    // 3. word-v1 无语境时 context_sense 与 context_snippet 均为 null
    const wordNoContextRes = await backend.generate({
      userPrompt:
        'Selected word:\n<<<TEXT>>>\nquxify\n<<<END>>>\n\nContext (optional; may be empty):\n<<<CONTEXT>>>\n\n<<<END>>>',
      jsonSchema: wordV1Schema,
      stream: false,
    });
    const wordNoContext = JSON.parse(wordNoContextRes.text) as Record<string, unknown>;
    expect(wordNoContext.word).toBe('quxify');
    expect(wordNoContext.context_sense).toBeNull();
    expect(wordNoContext.context_snippet).toBeNull();

    // 4. responseDelayMs 支持超时/中止注入（非流式亦可被 AbortSignal 立刻中断）
    const slowBackend = new MockLocalLlmBackend({ responseDelayMs: 200 });
    await slowBackend.loadModel({
      modelId: 'qwen3.5-2b',
      modelPath: '/models/qwen3.5-2b.gguf',
    });
    const ac = new AbortController();
    setTimeout(() => ac.abort('timeout'), 15);
    await expect(
      slowBackend.generate({
        userPrompt: 'slow judge',
        jsonSchema: wordJudgeSchema,
        stream: false,
        signal: ac.signal,
      }),
    ).rejects.toMatchObject({ code: 'ABORTED' });

    // 5. responder 支持异步注入越界 matched_index 或非法 JSON
    const faultyBackend = new MockLocalLlmBackend({
      responder: async (input) =>
        input.userPrompt.includes('oob')
          ? JSON.stringify({ context_sense: '越界测试', matched_index: 99 })
          : '{invalid-json',
    });
    await faultyBackend.loadModel({
      modelId: 'qwen3.5-2b',
      modelPath: '/models/qwen3.5-2b.gguf',
    });
    const oobRes = await faultyBackend.generate({
      userPrompt: 'oob',
      jsonSchema: wordJudgeSchema,
      stream: false,
    });
    expect(JSON.parse(oobRes.text)).toEqual({
      context_sense: '越界测试',
      matched_index: 99,
    });
    const badRes = await faultyBackend.generate({
      userPrompt: 'broken',
      jsonSchema: wordJudgeSchema,
      stream: false,
    });
    expect(badRes.text).toBe('{invalid-json');
  });
});

describe('@app/local-llm-service · NodeLlamaCppBackend dynamic ESM loader & contract', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  function createFakeNodeLlamaCppModule(options?: {
    gpu?: 'vulkan' | 'metal' | false;
    failGpuInit?: boolean;
    multiSequence?: boolean;
  }) {
    const calls = {
      getLlama: [] as unknown[],
      loadModel: [] as unknown[],
      createContext: [] as unknown[],
      createGrammarForJsonSchema: [] as unknown[],
      sessionConstructs: [] as Array<{
        contextSequence: unknown;
        systemPrompt?: string;
      }>,
      setChatHistory: [] as unknown[],
      prompts: [] as Array<{
        prompt: string;
        options: Record<string, unknown>;
      }>,
      disposed: [] as string[],
    };

    let sequenceCounter = 0;
    const makeSequence = () => {
      const id = `seq-${++sequenceCounter}`;
      return {
        id,
        dispose: vi.fn(async () => {
          calls.disposed.push(`sequence:${id}`);
        }),
      };
    };

    const sharedSequence = {
      id: 'seq-shared',
      dispose: vi.fn(async () => {
        calls.disposed.push('sequence');
      }),
    };

    const fakeContext = {
      getSequence: vi.fn(() => (options?.multiSequence ? makeSequence() : sharedSequence)),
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

    return { fakeModule, fakeLlama, calls };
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
    const { fakeModule, calls } = createFakeNodeLlamaCppModule({
      gpu: 'vulkan',
    });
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
    const { fakeModule, calls } = createFakeNodeLlamaCppModule({
      gpu: 'vulkan',
    });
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

  it('normalizes word-judge-v1, word-v1, anyOf, nullable, and composite object/array unions while rejecting invalid schemas', () => {
    const wordJudgeSchema = {
      type: 'object',
      additionalProperties: false,
      required: ['context_sense', 'matched_index'],
      properties: {
        context_sense: { type: 'string' },
        matched_index: { type: ['integer', 'null'] },
      },
    };
    expect(normalizeJsonSchemaForLlama(wordJudgeSchema)).toEqual(wordJudgeSchema);

    const wordV1Schema = {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      title: 'SnapwordWord',
      type: 'object',
      additionalProperties: false,
      required: [
        'word',
        'phonetic_us',
        'phonetic_uk',
        'context_sense',
        'context_snippet',
        'senses',
      ],
      properties: {
        word: { type: 'string' },
        phonetic_us: { type: 'string' },
        phonetic_uk: { type: ['string', 'null'] },
        context_sense: { type: ['string', 'null'] },
        context_snippet: { type: ['string', 'null'] },
        senses: {
          type: 'array',
          minItems: 1,
          maxItems: 5,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['pos', 'def', 'example'],
            properties: {
              pos: { type: 'string' },
              def: { type: 'string' },
              example: { type: 'string' },
            },
          },
        },
      },
    };
    const normalizedWord = normalizeJsonSchemaForLlama(wordV1Schema);
    expect(normalizedWord).not.toHaveProperty('$schema');
    expect(normalizedWord).not.toHaveProperty('title');
    expect(normalizedWord).toMatchObject({
      type: 'object',
      additionalProperties: false,
      required: [
        'word',
        'phonetic_us',
        'phonetic_uk',
        'context_sense',
        'context_snippet',
        'senses',
      ],
      properties: {
        phonetic_uk: { type: ['string', 'null'] },
        senses: { type: 'array', minItems: 1, maxItems: 5 },
      },
    });

    // anyOf、nullable: true 与 ['object', 'null'] 均归一化为 node-llama-cpp 原生可编译结构
    const compatSchema = {
      type: 'object',
      properties: {
        choice: { anyOf: [{ type: 'integer' }, { type: 'null' }] },
        note: { type: 'string', nullable: true },
        meta: {
          type: ['object', 'null'],
          properties: { tag: { type: 'string' } },
          additionalProperties: false,
        },
      },
    };
    expect(normalizeJsonSchemaForLlama(compatSchema)).toEqual({
      type: 'object',
      properties: {
        choice: { oneOf: [{ type: 'integer' }, { type: 'null' }] },
        note: { type: ['string', 'null'] },
        meta: {
          oneOf: [
            {
              type: 'object',
              properties: { tag: { type: 'string' } },
              additionalProperties: false,
            },
            { type: 'null' },
          ],
        },
      },
    });

    // 非法/空 Schema 必须在语法编译前被拦截为 INVALID_SCHEMA
    expect(() => normalizeJsonSchemaForLlama({})).toThrowError(LocalLlmBackendError);
    expect(() => normalizeJsonSchemaForLlama({ type: 'unknown_type' })).toThrowError(
      LocalLlmBackendError,
    );
  });

  it('caches compiled JSON schema grammars across repeated generations and clears cache on dispose', async () => {
    const { fakeModule, calls } = createFakeNodeLlamaCppModule({
      gpu: 'vulkan',
    });
    const backend = new NodeLlamaCppBackend({
      moduleLoader: async () => fakeModule,
    });

    await backend.loadModel({
      modelId: 'qwen3.5-2b',
      modelPath: '/models/qwen3.5-2b.gguf',
    });

    const wordJudgeSchema = {
      type: 'object',
      additionalProperties: false,
      required: ['context_sense', 'matched_index'],
      properties: {
        context_sense: { type: 'string' },
        matched_index: { type: ['integer', 'null'] },
      },
    };

    await backend.generate({
      systemPrompt: 'word-judge-v1',
      userPrompt: 'Word 1',
      jsonSchema: wordJudgeSchema,
      stream: false,
    });
    await backend.generate({
      systemPrompt: 'word-judge-v1',
      userPrompt: 'Word 2',
      jsonSchema: structuredClone(wordJudgeSchema),
      stream: false,
    });

    // 同结构 Schema 复用已编译 GBNF 语法对象，只编译一次
    expect(calls.createGrammarForJsonSchema).toHaveLength(1);
    expect(calls.prompts[0].options.temperature).toBe(0);
    expect(calls.prompts[0].options.budgets).toEqual({ thoughtTokens: 0 });
    expect(calls.prompts[1].options.grammar).toBe(calls.prompts[0].options.grammar);

    // 传入非法 Schema 抛出 INVALID_SCHEMA
    await expect(
      backend.generate({
        systemPrompt: 'word-judge-v1',
        userPrompt: 'Bad schema',
        jsonSchema: {},
        stream: false,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_SCHEMA' });

    await backend.dispose();
  });

  it('maintains isolated KV prefix sessions for alternating system prompts and applies LRU eviction beyond slot cap', async () => {
    const { fakeModule, calls } = createFakeNodeLlamaCppModule({
      gpu: 'vulkan',
      multiSequence: true,
    });
    const backend = new NodeLlamaCppBackend({
      moduleLoader: async () => fakeModule,
    });

    await backend.loadModel({
      modelId: 'qwen3.5-2b',
      modelPath: '/models/qwen3.5-2b.gguf',
      contextSize: 4096,
    });

    expect(calls.createContext[0]).toMatchObject({
      contextSize: 4096,
      sequences: 3,
    });

    // 交替调用 sentence-v1 / word-judge-v1 / word-v1：各自独占 sequence，互不销毁、无串话
    await backend.generate({
      systemPrompt: 'sentence-v1',
      userPrompt: 'S1',
      stream: false,
    });
    await backend.generate({
      systemPrompt: 'word-judge-v1',
      userPrompt: 'J1',
      stream: false,
    });
    await backend.generate({
      systemPrompt: 'sentence-v1',
      userPrompt: 'S2',
      stream: false,
    });
    await backend.generate({
      systemPrompt: 'word-judge-v1',
      userPrompt: 'J2',
      stream: false,
    });
    await backend.generate({
      systemPrompt: 'word-v1',
      userPrompt: 'W1',
      stream: false,
    });
    await backend.generate({
      systemPrompt: 'word-judge-v1',
      userPrompt: 'J3',
      stream: false,
    });

    expect(calls.sessionConstructs).toHaveLength(3);
    const seqIds = calls.sessionConstructs.map((c) => (c.contextSequence as { id: string }).id);
    expect(new Set(seqIds).size).toBe(3);
    expect(calls.disposed.filter((d) => d === 'session')).toHaveLength(0);
    // 每次复用都把各自会话历史复位回对应的固定 systemPrompt 初始历史（防上下文串话）
    expect(calls.setChatHistory).toEqual([
      [{ type: 'system', text: 'sentence-v1' }],
      [{ type: 'system', text: 'word-judge-v1' }],
      [{ type: 'system', text: 'word-judge-v1' }],
    ]);

    // 第 4 个不同 systemPrompt 到达：按 LRU 驱逐最久未用的 sentence-v1（seq-1），复用其 sequence 而不销毁 sequence
    await backend.generate({
      systemPrompt: 'sentence-v1-custom-persona',
      userPrompt: 'S3',
      stream: false,
    });
    expect(calls.sessionConstructs).toHaveLength(4);
    expect(calls.disposed.filter((d) => d === 'session')).toHaveLength(1);
    expect((calls.sessionConstructs[3].contextSequence as { id: string }).id).toBe(seqIds[0]);
    expect(calls.disposed.filter((d) => d.startsWith('sequence:'))).toHaveLength(0);

    // 卸载与释放时，全部活跃会话与全部 sequence 均被释放
    await backend.dispose();
    expect(calls.disposed.filter((d) => d === 'session')).toHaveLength(4);
    expect(calls.disposed.filter((d) => d.startsWith('sequence:'))).toHaveLength(3);
  });

  it('disposes llama instance when llama.loadModel fails so GPU context is not leaked', async () => {
    const { fakeModule, calls, fakeLlama } = createFakeNodeLlamaCppModule({ gpu: 'vulkan' });
    fakeLlama.loadModel.mockRejectedValueOnce(new Error('VRAM allocation failed'));

    const backend = new NodeLlamaCppBackend({
      moduleLoader: async () => fakeModule,
    });

    await expect(
      backend.loadModel({
        modelId: 'qwen3.5-4b',
        modelPath: '/models/qwen3.5-4b.gguf',
        gpuPreference: 'auto',
      }),
    ).rejects.toMatchObject({
      code: 'MODEL_LOAD_FAILED',
      fallbackToCpuSuggested: true,
    });

    expect(calls.disposed).toContain('llama');
    expect(backend.getInfo()).toEqual({
      isMock: false,
      accelerator: null,
      activeModelId: null,
    });
  });
});
