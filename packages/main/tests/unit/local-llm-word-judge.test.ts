import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  type LocalLlmGenerateInput,
  type LocalLlmMainMessage,
  LocalLlmService,
  type MessagePortLike,
  type MockLocalLlmBackendOptions,
} from '@app/local-llm-service';
import type { UtilityProcessLike } from '@app/main/modules/capture-supervisor.module';
import { ConfigStore } from '@app/main/modules/config.module';
import { LocalLlmSupervisorModule } from '@app/main/modules/local-llm-supervisor.module';
import * as logModule from '@app/main/modules/log.module';
import { ConfigService } from '@app/main/services/config.service';
import {
  getProtocolAdapter,
  JUDGE_TIMEOUT_MS,
  TRANSLATE_TIMEOUT_MS,
} from '@app/main/services/protocol-adapter.service';
import { SecretStorageService } from '@app/main/services/secret-storage.service';
import {
  TranslationService,
  WORD_JSON_SCHEMA,
  WORD_JUDGE_JSON_SCHEMA,
} from '@app/main/services/translation.service';
import { ErrorCode } from '@app/shared/constants/error-codes';
import { LOCAL_LLM_PROVIDER_ID } from '@app/shared/constants/model-presets';
import type { DictEntry } from '@app/shared/schemas/translate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/main/modules/tray.module', () => ({
  getTrayManager: () => ({ updateLanguage: vi.fn() }),
}));

vi.mock('@app/main/modules/capture-supervisor.module', () => ({
  getCaptureSupervisorModule: () => ({ setDotAppearance: vi.fn() }),
}));

vi.mock('@app/main/services/auto-launch.service', () => ({
  autoLaunchService: { setAutoLaunch: vi.fn() },
}));

const fakeSecretAdapter = {
  isEncryptionAvailable: () => true,
  encryptString: (plainText: string) =>
    Buffer.from(plainText, 'utf8').map((b) => b ^ 0x5a) as Buffer,
  decryptString: (encrypted: Buffer) =>
    Buffer.from(encrypted.map((b) => b ^ 0x5a)).toString('utf8'),
};

const sampleThreadEntry: DictEntry = {
  word: 'thread',
  phoneticUs: 'θred',
  phoneticUk: 'θred',
  senses: [
    { pos: 'n.', def: '线；细丝' },
    { pos: '[计]', def: '线程；线索' },
    { pos: 'v.', def: '穿线；穿过' },
  ],
};

function createMockSseStream(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({ choices: [{ delta: { content: chunk } }] })}\n\n`,
          ),
        );
      }
      controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      controller.close();
    },
  });
}

function createInMemoryLocalLlmFork(mockOptions?: MockLocalLlmBackendOptions) {
  const mainToChildMessages: LocalLlmMainMessage[] = [];
  const forkFn = vi.fn(() => {
    const childPortEmitter = new EventEmitter();
    const parentProcess = new EventEmitter() as EventEmitter &
      UtilityProcessLike & {
        pid: number;
        killed: boolean;
      };
    parentProcess.pid = 41414;
    parentProcess.killed = false;

    const childPort: MessagePortLike = {
      postMessage(message: unknown) {
        if (parentProcess.killed) return;
        queueMicrotask(() => {
          if (!parentProcess.killed) {
            parentProcess.emit('message', message);
          }
        });
      },
      on(event, listener) {
        childPortEmitter.on(event, listener);
        return this;
      },
      off(event, listener) {
        childPortEmitter.off(event, listener);
        return this;
      },
      removeListener(event, listener) {
        childPortEmitter.removeListener(event, listener);
        return this;
      },
    };

    const service = new LocalLlmService({
      port: childPort,
      mockOptions,
      forceMock: true,
      exitOnShutdown: false,
    });

    parentProcess.postMessage = (message: unknown) => {
      if (parentProcess.killed) return;
      mainToChildMessages.push(message as LocalLlmMainMessage);
      queueMicrotask(() => {
        if (!parentProcess.killed) {
          childPortEmitter.emit('message', { data: message });
        }
      });
    };

    parentProcess.kill = () => {
      if (parentProcess.killed) return false;
      parentProcess.killed = true;
      void service.stop();
      queueMicrotask(() => parentProcess.emit('exit', 0));
      return true;
    };

    queueMicrotask(() => service.start());
    return parentProcess;
  });

  return { forkFn, mainToChildMessages };
}

describe('端侧离线单词语境决策与本地词典未命中兜底（#109）', () => {
  let dataDir: string;
  let store: ConfigStore;
  let secrets: SecretStorageService;

  const savedEnv: Record<string, string | undefined> = {};
  const envKeys = [
    'SNAPWORD_API_KEY',
    'OPENAI_API_KEY',
    'SNAPWORD_API_BASE_URL',
    'SNAPWORD_API_MODEL',
    'SNAPWORD_JUDGE_API_KEY',
    'SNAPWORD_JUDGE_BASE_URL',
    'SNAPWORD_JUDGE_MODEL',
    'SNAPWORD_JUDGE_PROVIDER',
  ] as const;

  beforeEach(() => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'local-llm-word-judge-'));
    for (const k of envKeys) {
      savedEnv[k] = process.env[k];
      delete process.env[k];
    }
    vi.spyOn(logModule, 'getLogManager').mockReturnValue({
      scoped: () => ({
        warn: vi.fn(),
        info: vi.fn(),
        error: vi.fn(),
        debug: vi.fn(),
      }),
    } as unknown as logModule.LogManager);

    store = new ConfigStore(dataDir);
    secrets = new SecretStorageService({
      adapter: fakeSecretAdapter,
      customDir: dataDir,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    for (const k of envKeys) {
      if (savedEnv[k] === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = savedEnv[k];
      }
    }
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('离线仅配置端侧模型（judgeModel=null 跟随主模型）：两阶段查词与句子翻译共用常驻模型，零 HTTP 请求', async () => {
    const receivedInputs: LocalLlmGenerateInput[] = [];
    const { forkFn, mainToChildMessages } = createInMemoryLocalLlmFork({
      responder: (input) => {
        receivedInputs.push(input);
        if (input.jsonSchema) {
          return JSON.stringify({
            context_sense: '计算机中的后台执行线程',
            matched_index: 1,
          });
        }
        return '运行时派生一个后台工作线程。';
      },
    });

    const supervisor = new LocalLlmSupervisorModule({
      servicePath: '/virtual/local-llm-service/dist/index.cjs',
      forkFn,
      resolveModelPath: (id) => (id === 'qwen3.5-2b' ? '/models/qwen3.5-2b.gguf' : null),
      listInstalledModels: () => ['qwen3.5-2b'],
    });
    const gateway = new ConfigService({
      store,
      secrets,
      listInstalledLocalModels: () => supervisor.listInstalledModels(),
    });
    gateway.updateModelAssignments({
      primaryModel: {
        providerId: LOCAL_LLM_PROVIDER_ID,
        modelId: 'qwen3.5-2b',
      },
      judgeModel: null,
    });

    const mockFetch = vi.fn();
    const mockDict = { lookup: vi.fn().mockReturnValue(sampleThreadEntry) };
    const service = new TranslationService({
      fetchFn: mockFetch,
      dictService: mockDict,
      configGateway: gateway,
      localLlm: supervisor,
    });

    const eventOrder: string[] = [];
    const onLocalReady = vi.fn(() => eventOrder.push('local-ready'));
    const onDecided = vi.fn(() => eventOrder.push('decided'));

    const wordRes = await service.translate(
      {
        mode: 'word',
        text: 'thread',
        context: 'The runtime spawns a background worker thread.',
        persona: '系统架构师',
      },
      { lookupMode: 'two-phase', onLocalReady, onDecided },
    );

    expect(mockFetch).not.toHaveBeenCalled();
    expect(eventOrder).toEqual(['local-ready', 'decided']);
    expect(onLocalReady).toHaveBeenCalledWith(
      expect.objectContaining({ entry: sampleThreadEntry }),
    );
    expect(onDecided).toHaveBeenCalledWith(
      expect.objectContaining({
        contextSense: '计算机中的后台执行线程',
        matchedIndex: 1,
        offline: false,
      }),
    );
    expect(wordRes.mode).toBe('word');
    if (wordRes.mode === 'word') {
      expect(wordRes.data.source).toBe('local_dict');
      expect(wordRes.data.context_sense).toBe('计算机中的后台执行线程');
      expect(wordRes.data.matched_index).toBe(1);
      expect(wordRes.data.senses).toHaveLength(3);
      expect(wordRes.data.offline_context).toBeUndefined();
    }

    // 验证 word-judge-v1 请求锁定非流式、temperature=0、禁思考链与 WORD_JUDGE_JSON_SCHEMA
    expect(receivedInputs).toHaveLength(1);
    expect(receivedInputs[0].stream).toBe(false);
    expect(receivedInputs[0].temperature).toBe(0);
    expect(receivedInputs[0].disableThinking).toBe(true);
    expect(receivedInputs[0].jsonSchema).toEqual(WORD_JUDGE_JSON_SCHEMA);
    expect(receivedInputs[0].userPrompt).toContain('0: n. 线；细丝');
    expect(receivedInputs[0].userPrompt).toContain('1: [计] 线程；线索');
    expect(receivedInputs[0].userPrompt).toContain('Persona: 系统架构师');

    // 紧接着调用句子模式，应复用同一子进程与同一常驻模型（load_model 只触发一次）
    const sentenceRes = await service.translate({
      mode: 'sentence',
      text: 'The runtime spawns a background worker thread.',
    });
    expect(sentenceRes.mode).toBe('sentence');
    if (sentenceRes.mode === 'sentence') {
      expect(sentenceRes.data.text).toBe('运行时派生一个后台工作线程。');
    }
    expect(mockFetch).not.toHaveBeenCalled();
    expect(forkFn).toHaveBeenCalledTimes(1);
    expect(mainToChildMessages.filter((m) => m.type === 'load_model')).toHaveLength(1);

    await supervisor.shutdown();
  });

  it('默认 MockLocalLlmBackend（无自定义 responder）端到端打通 word-judge-v1 与词典未命中 word-v1 兜底', async () => {
    const { forkFn } = createInMemoryLocalLlmFork();
    const supervisor = new LocalLlmSupervisorModule({
      servicePath: '/virtual/local-llm-service/dist/index.cjs',
      forkFn,
      resolveModelPath: () => '/models/qwen3.5-2b.gguf',
      listInstalledModels: () => ['qwen3.5-2b'],
    });
    const gateway = new ConfigService({
      store,
      secrets,
      listInstalledLocalModels: () => ['qwen3.5-2b'],
    });
    gateway.updateModelAssignments({
      primaryModel: {
        providerId: LOCAL_LLM_PROVIDER_ID,
        modelId: 'qwen3.5-2b',
      },
      judgeModel: null,
    });

    const mockDict = {
      lookup: vi.fn((word: string) => (word === 'thread' ? sampleThreadEntry : null)),
    };
    const service = new TranslationService({
      fetchFn: vi.fn(),
      dictService: mockDict,
      configGateway: gateway,
      localLlm: supervisor,
    });

    // 1. 命中本地词典 -> 默认 Mock 返回合法 word-judge-v1 JSON
    const hit = await service.translate({
      mode: 'word',
      text: 'thread',
      context: 'A thin silk thread.',
    });
    expect(hit.mode).toBe('word');
    if (hit.mode === 'word') {
      expect(hit.data.source).toBe('local_dict');
      expect(hit.data.matched_index).toBe(0);
      expect(hit.data.context_sense).toBe('线；细丝');
      expect(hit.data.offline_context).toBeUndefined();
    }

    // 2. 未命中本地词典 -> 默认 Mock 返回合法 word-v1 词典卡片 JSON
    const miss = await service.translate({
      mode: 'word',
      text: 'turbopack',
      context: 'We migrated to turbopack for faster builds.',
    });
    expect(miss.mode).toBe('word');
    if (miss.mode === 'word') {
      expect(miss.data.source).toBe('llm');
      expect(miss.data.word).toBe('turbopack');
      expect(miss.data.phonetic_us.length).toBeGreaterThan(0);
      expect(miss.data.context_sense).not.toBeNull();
      expect(miss.data.senses.length).toBeGreaterThanOrEqual(1);
      expect(miss.data.senses[0].example).toContain('turbopack');
    }

    await supervisor.shutdown();
  });

  it('越界 matched_index 安全降级为无高亮但不覆盖阶段 1 释义；非法或非对象 JSON 安全降级为离线只读', async () => {
    const responses = [
      JSON.stringify({ context_sense: '越界正下标语境义', matched_index: 99 }),
      JSON.stringify({ context_sense: '越界负下标语境义', matched_index: -1 }),
      '{broken-json',
      '[1, 2, 3]',
      'null',
    ];
    let idx = 0;

    const { forkFn } = createInMemoryLocalLlmFork({
      responder: () => responses[idx++] ?? '{}',
    });
    const supervisor = new LocalLlmSupervisorModule({
      servicePath: '/virtual/local-llm-service/dist/index.cjs',
      forkFn,
      resolveModelPath: () => '/models/qwen3.5-2b.gguf',
      listInstalledModels: () => ['qwen3.5-2b'],
    });
    const gateway = new ConfigService({
      store,
      secrets,
      listInstalledLocalModels: () => ['qwen3.5-2b'],
    });
    gateway.updateModelAssignments({
      primaryModel: {
        providerId: LOCAL_LLM_PROVIDER_ID,
        modelId: 'qwen3.5-2b',
      },
      judgeModel: null,
    });

    const service = new TranslationService({
      fetchFn: vi.fn(),
      dictService: { lookup: vi.fn().mockReturnValue(sampleThreadEntry) },
      configGateway: gateway,
      localLlm: supervisor,
    });

    // 1. 正越界下标 99：保留语境义，matched_index 置 null，阶段 1 基础释义完好
    const posOob = await service.translate({
      mode: 'word',
      text: 'thread',
      context: 'Spawn a thread.',
    });
    expect(posOob.mode).toBe('word');
    if (posOob.mode === 'word') {
      expect(posOob.data.source).toBe('local_dict');
      expect(posOob.data.context_sense).toBe('越界正下标语境义');
      expect(posOob.data.matched_index).toBeNull();
      expect(posOob.data.offline_context).toBeUndefined();
      expect(posOob.data.senses).toEqual(sampleThreadEntry.senses);
    }

    // 2. 负越界下标 -1：同样安全降级
    const negOob = await service.translate({
      mode: 'word',
      text: 'thread',
      context: 'Spawn a thread.',
    });
    if (negOob.mode === 'word') {
      expect(negOob.data.context_sense).toBe('越界负下标语境义');
      expect(negOob.data.matched_index).toBeNull();
      expect(negOob.data.senses).toEqual(sampleThreadEntry.senses);
    }

    // 3. 非法 JSON / 数组 JSON / null JSON：一律不崩溃、安全降级离线只读且保留阶段 1 基础释义
    for (let i = 0; i < 3; i++) {
      const onDecided = vi.fn();
      const degraded = await service.translate(
        { mode: 'word', text: 'thread', context: 'Spawn a thread.' },
        { onDecided },
      );
      expect(onDecided).toHaveBeenCalledWith(
        expect.objectContaining({
          offline: true,
          contextSense: null,
          matchedIndex: null,
        }),
      );
      if (degraded.mode === 'word') {
        expect(degraded.data.source).toBe('local_dict');
        expect(degraded.data.offline_context).toBe(true);
        expect(degraded.data.matched_index).toBeNull();
        expect(degraded.data.senses).toEqual(sampleThreadEntry.senses);
      }
    }

    await supervisor.shutdown();
  });

  it('本地词典未命中自动回退端侧 word-v1：透传 WORD_JSON_SCHEMA、流式输出并生成完整词典卡片', async () => {
    const receivedInputs: LocalLlmGenerateInput[] = [];
    const wordPayload = JSON.stringify({
      word: 'rolldown',
      phonetic_us: 'ˈroʊldaʊn',
      phonetic_uk: 'ˈrəʊldaʊn',
      context_sense: '基于 Rust 的新一代 JavaScript 打包器',
      context_snippet: 'Vite 8 uses rolldown under the hood',
      senses: [
        {
          pos: 'n.',
          def: 'Rust 编写的高性能前端打包器',
          example: 'Vite 8 uses rolldown to accelerate production builds.',
        },
        {
          pos: 'v.',
          def: '向下滚动或逐步降级',
          example: 'They planned a gradual rolldown of legacy endpoints.',
        },
      ],
    });

    const { forkFn } = createInMemoryLocalLlmFork({
      chunkSize: 16,
      chunkDelayMs: 1,
      responder: (input) => {
        receivedInputs.push(input);
        return wordPayload;
      },
    });
    const supervisor = new LocalLlmSupervisorModule({
      servicePath: '/virtual/local-llm-service/dist/index.cjs',
      forkFn,
      resolveModelPath: () => '/models/qwen3.5-4b.gguf',
      listInstalledModels: () => ['qwen3.5-4b'],
    });
    const gateway = new ConfigService({
      store,
      secrets,
      listInstalledLocalModels: () => ['qwen3.5-4b'],
    });
    gateway.updateModelAssignments({
      primaryModel: {
        providerId: LOCAL_LLM_PROVIDER_ID,
        modelId: 'qwen3.5-4b',
      },
      judgeModel: null,
    });

    const mockFetch = vi.fn();
    const service = new TranslationService({
      fetchFn: mockFetch,
      dictService: { lookup: vi.fn().mockReturnValue(null) },
      configGateway: gateway,
      localLlm: supervisor,
    });

    const chunks: string[] = [];
    const onLocalReady = vi.fn();
    const onDecided = vi.fn();

    const res = await service.translate(
      {
        mode: 'word',
        text: 'rolldown',
        context: 'Vite 8 uses rolldown under the hood.',
      },
      {
        lookupMode: 'two-phase',
        onChunk: (c) => chunks.push(c),
        onLocalReady,
        onDecided,
      },
    );

    expect(mockFetch).not.toHaveBeenCalled();
    expect(onLocalReady).not.toHaveBeenCalled();
    expect(onDecided).not.toHaveBeenCalled();
    expect(chunks.length).toBeGreaterThan(1);
    expect(receivedInputs).toHaveLength(1);
    expect(receivedInputs[0].stream).toBe(true);
    expect(receivedInputs[0].temperature).toBe(0);
    expect(receivedInputs[0].disableThinking).toBe(true);
    expect(receivedInputs[0].jsonSchema).toEqual(WORD_JSON_SCHEMA);

    expect(res.mode).toBe('word');
    if (res.mode === 'word') {
      expect(res.data.source).toBe('llm');
      expect(res.data.word).toBe('rolldown');
      expect(res.data.phonetic_us).toBe('ˈroʊldaʊn');
      expect(res.data.phonetic_uk).toBe('ˈrəʊldaʊn');
      expect(res.data.context_sense).toBe('基于 Rust 的新一代 JavaScript 打包器');
      expect(res.data.context_snippet).toBe('Vite 8 uses rolldown under the hood');
      expect(res.data.senses).toHaveLength(2);
      expect(res.data.senses[0].example).toContain('rolldown');
    }

    await supervisor.shutdown();
  });

  it('端侧超时锁定（word-judge-v1=10s / word-v1=30s）与 AbortSignal 实时中止透传', async () => {
    vi.useFakeTimers();

    // 1. 阶段 2 word-judge-v1 10s 超时 -> 发 abort 并优雅降级为离线词典只读，后续请求正常完成
    let slowFirst = true;
    const { forkFn: judgeFork, mainToChildMessages: judgeMessages } = createInMemoryLocalLlmFork({
      responder: async (input) => {
        if (slowFirst) {
          slowFirst = false;
          await new Promise<void>((resolve, reject) => {
            const t = setTimeout(resolve, 60_000);
            input.signal?.addEventListener(
              'abort',
              () => {
                clearTimeout(t);
                reject(new Error('aborted'));
              },
              { once: true },
            );
          });
        }
        return JSON.stringify({
          context_sense: '恢复后的语境义',
          matched_index: 1,
        });
      },
    });
    const judgeSupervisor = new LocalLlmSupervisorModule({
      servicePath: '/virtual/local-llm-service/dist/index.cjs',
      forkFn: judgeFork,
      resolveModelPath: () => '/models/qwen3.5-2b.gguf',
      listInstalledModels: () => ['qwen3.5-2b'],
    });
    const gateway = new ConfigService({
      store,
      secrets,
      listInstalledLocalModels: () => ['qwen3.5-2b'],
    });
    gateway.updateModelAssignments({
      primaryModel: {
        providerId: LOCAL_LLM_PROVIDER_ID,
        modelId: 'qwen3.5-2b',
      },
      judgeModel: null,
    });

    const judgeService = new TranslationService({
      fetchFn: vi.fn(),
      dictService: { lookup: vi.fn().mockReturnValue(sampleThreadEntry) },
      configGateway: gateway,
      localLlm: judgeSupervisor,
    });

    const onDecidedTimeout = vi.fn();
    const timeoutPromise = judgeService.translate(
      { mode: 'word', text: 'thread', context: 'Spawn a thread.' },
      { onDecided: onDecidedTimeout },
    );

    await vi.advanceTimersByTimeAsync(JUDGE_TIMEOUT_MS + 50);
    const timedOutRes = await timeoutPromise;
    expect(judgeMessages.some((m) => m.type === 'abort' && m.reason === 'timeout')).toBe(true);
    expect(onDecidedTimeout).toHaveBeenCalledWith(
      expect.objectContaining({
        offline: true,
        contextSense: null,
        matchedIndex: null,
      }),
    );
    if (timedOutRes.mode === 'word') {
      expect(timedOutRes.data.offline_context).toBe(true);
      expect(timedOutRes.data.senses).toEqual(sampleThreadEntry.senses);
    }

    // 超时恢复后紧接着的新查词不报 BUSY，正常返回决策结果
    const recovered = await judgeService.translate({
      mode: 'word',
      text: 'thread',
      context: 'Spawn a thread.',
    });
    if (recovered.mode === 'word') {
      expect(recovered.data.matched_index).toBe(1);
      expect(recovered.data.context_sense).toBe('恢复后的语境义');
    }

    // 2. 单词模式 word-v1 兜底超时锁定 30s（20s 未超时，30s 报 TRANSLATION_TIMEOUT）
    const adapter = getProtocolAdapter('local-llama');
    const { forkFn: wordTimeoutFork, mainToChildMessages: wordTimeoutMessages } =
      createInMemoryLocalLlmFork({ responseDelayMs: 60_000 });
    const wordTimeoutSupervisor = new LocalLlmSupervisorModule({
      servicePath: '/virtual/local-llm-service/dist/index.cjs',
      forkFn: wordTimeoutFork,
      resolveModelPath: () => '/models/qwen3.5-2b.gguf',
      listInstalledModels: () => ['qwen3.5-2b'],
    });

    let settled = false;
    const wordStreamPromise = adapter
      .translateStream(
        {
          endpoint: {
            providerId: LOCAL_LLM_PROVIDER_ID,
            protocol: 'local-llama',
            baseUrl: '',
            modelId: 'qwen3.5-2b',
            apiKey: '',
          },
          messages: [
            { role: 'system', content: 'word-v1' },
            { role: 'user', content: 'rolldown' },
          ],
          jsonSchema: { name: 'snapword_word', schema: WORD_JSON_SCHEMA },
        },
        {
          fetchFn: vi.fn(),
          quirks: new Map(),
          localLlm: wordTimeoutSupervisor,
        },
      )
      .then(
        (v) => {
          settled = true;
          return v;
        },
        (e) => {
          settled = true;
          throw e;
        },
      );
    // Attach catch handler immediately to avoid unhandled rejection warning while advancing timers
    const wordStreamOutcome = wordStreamPromise.catch((err) => err);

    await vi.advanceTimersByTimeAsync(20_000);
    expect(settled).toBe(false);

    await vi.advanceTimersByTimeAsync(TRANSLATE_TIMEOUT_MS - 20_000 + 50);
    const wordTimeoutErr = await wordStreamOutcome;
    expect(wordTimeoutErr).toMatchObject({
      code: ErrorCode.TRANSLATION_TIMEOUT,
    });
    expect(wordTimeoutMessages.some((m) => m.type === 'abort' && m.reason === 'timeout')).toBe(
      true,
    );

    // 3. AbortSignal 在阶段 2 word-judge-v1 中途取消：必须透传 TRANSLATION_ABORTED 而非吞成离线
    const abortController = new AbortController();
    const { forkFn: abortFork, mainToChildMessages: abortMessages } = createInMemoryLocalLlmFork({
      responseDelayMs: 5_000,
    });
    const abortSupervisor = new LocalLlmSupervisorModule({
      servicePath: '/virtual/local-llm-service/dist/index.cjs',
      forkFn: abortFork,
      resolveModelPath: () => '/models/qwen3.5-2b.gguf',
      listInstalledModels: () => ['qwen3.5-2b'],
    });
    const abortService = new TranslationService({
      fetchFn: vi.fn(),
      dictService: { lookup: vi.fn().mockReturnValue(sampleThreadEntry) },
      configGateway: gateway,
      localLlm: abortSupervisor,
    });

    const abortedPromise = abortService
      .translate(
        { mode: 'word', text: 'thread', context: 'Spawn a thread.' },
        { signal: abortController.signal },
      )
      .catch((err) => err);

    await vi.advanceTimersByTimeAsync(50);
    abortController.abort('user_stopped');
    await vi.advanceTimersByTimeAsync(10);

    const abortedErr = await abortedPromise;
    expect(abortedErr).toMatchObject({ code: ErrorCode.TRANSLATION_ABORTED });
    expect(abortMessages.some((m) => m.type === 'abort')).toBe(true);

    // 4. AbortSignal 在未命中词典 word-v1 兜底流式生成中途取消：同样发 abort 并透传 TRANSLATION_ABORTED
    const wordAbortController = new AbortController();
    const wordAbortService = new TranslationService({
      fetchFn: vi.fn(),
      dictService: { lookup: vi.fn().mockReturnValue(null) },
      configGateway: gateway,
      localLlm: abortSupervisor,
    });
    const wordAbortedPromise = wordAbortService
      .translate(
        { mode: 'word', text: 'rolldown', context: 'Vite 8 uses rolldown.' },
        { signal: wordAbortController.signal },
      )
      .catch((err) => err);

    await vi.advanceTimersByTimeAsync(50);
    wordAbortController.abort('user_stopped');
    await vi.advanceTimersByTimeAsync(10);

    const wordAbortedErr = await wordAbortedPromise;
    expect(wordAbortedErr).toMatchObject({
      code: ErrorCode.TRANSLATION_ABORTED,
    });
    expect(abortMessages.filter((m) => m.type === 'abort').length).toBeGreaterThanOrEqual(2);

    vi.useRealTimers();
    await judgeSupervisor.shutdown();
    await wordTimeoutSupervisor.shutdown();
    await abortSupervisor.shutdown();
  });

  it('双向混搭场景指派：云端主翻译+端侧语境决策、端侧主翻译+云端 OpenAI/TypeSafe 语境决策均正常路由', async () => {
    const localInputs: LocalLlmGenerateInput[] = [];
    const { forkFn } = createInMemoryLocalLlmFork({
      responder: (input) => {
        localInputs.push(input);
        if (input.jsonSchema && 'matched_index' in (input.jsonSchema.properties as object)) {
          return JSON.stringify({
            context_sense: '端侧模型判定的线程义项',
            matched_index: 1,
          });
        }
        if (input.jsonSchema && 'senses' in (input.jsonSchema.properties as object)) {
          return JSON.stringify({
            word: 'turbopack',
            phonetic_us: 'ˈtɜːrboʊpæk',
            phonetic_uk: null,
            context_sense: '端侧模型兜底的 Rust 打包器',
            context_snippet: 'migrated to turbopack',
            senses: [
              {
                pos: 'n.',
                def: '前端增量打包器',
                example: 'We migrated to turbopack.',
              },
            ],
          });
        }
        return '端侧主翻译句译文。';
      },
    });

    const supervisor = new LocalLlmSupervisorModule({
      servicePath: '/virtual/local-llm-service/dist/index.cjs',
      forkFn,
      resolveModelPath: () => '/models/qwen3.5-2b.gguf',
      listInstalledModels: () => ['qwen3.5-2b'],
    });
    const gateway = new ConfigService({
      store,
      secrets,
      listInstalledLocalModels: () => ['qwen3.5-2b'],
    });

    const afterOpenAi = gateway.createProvider({
      name: '云端 OpenAI',
      protocol: 'openai-compatible',
      baseUrl: 'https://cloud.example.com/v1',
      models: ['gpt-4.1-mini'],
    });
    const openAiProvider = afterOpenAi.providers[afterOpenAi.providers.length - 1];
    gateway.setProviderApiKey({
      providerId: openAiProvider.id,
      apiKey: 'sk-cloud-1',
    });

    const afterTypeSafe = gateway.createProvider({
      name: 'TypeSafe System One',
      protocol: 'typesafe-systemone',
      baseUrl: 'https://api.typesafe.ai',
      models: ['jev-latest'],
    });
    const typeSafeProvider = afterTypeSafe.providers[afterTypeSafe.providers.length - 1];
    gateway.setProviderApiKey({
      providerId: typeSafeProvider.id,
      apiKey: 'ts-key-1',
    });

    let typeSafeReturnChoice: '1' | 'none' = '1';
    const mockFetch = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url.includes('/v1/systemone')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            answers: {
              matched_sense: {
                choice: typeSafeReturnChoice,
                confidence: 0.96,
              },
            },
          }),
        });
      }
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        stream?: boolean;
      };
      if (body.stream === false) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    context_sense: '云端 OpenAI 判定的线程义项',
                    matched_index: 1,
                  }),
                },
              },
            ],
          }),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        body: createMockSseStream(['云端主翻译句译文。']),
      });
    });

    const mockDict = {
      lookup: vi.fn((word: string) => (word === 'thread' ? sampleThreadEntry : null)),
    };
    const service = new TranslationService({
      fetchFn: mockFetch,
      dictService: mockDict,
      configGateway: gateway,
      localLlm: supervisor,
    });

    // ① 混搭 A：云端主翻译（openai-compatible）+ 端侧语境决策（local-llama）
    gateway.updateModelAssignments({
      primaryModel: { providerId: openAiProvider.id, modelId: 'gpt-4.1-mini' },
      judgeModel: { providerId: LOCAL_LLM_PROVIDER_ID, modelId: 'qwen3.5-2b' },
    });

    const mixAWord = await service.translate({
      mode: 'word',
      text: 'thread',
      context: 'Spawn a background thread.',
    });
    expect(mockFetch).not.toHaveBeenCalled(); // 语境决策走端侧，零 HTTP 请求
    expect(localInputs).toHaveLength(1);
    if (mixAWord.mode === 'word') {
      expect(mixAWord.data.context_sense).toBe('端侧模型判定的线程义项');
      expect(mixAWord.data.matched_index).toBe(1);
    }

    const mixASentence = await service.translate({
      mode: 'sentence',
      text: 'Cloud translates this sentence.',
    });
    expect(mockFetch).toHaveBeenCalledTimes(1); // 主翻译走云端
    if (mixASentence.mode === 'sentence') {
      expect(mixASentence.data.text).toBe('云端主翻译句译文。');
    }

    // ② 混搭 B：端侧主翻译（local-llama）+ 云端语境决策（openai-compatible）
    gateway.updateModelAssignments({
      primaryModel: {
        providerId: LOCAL_LLM_PROVIDER_ID,
        modelId: 'qwen3.5-2b',
      },
      judgeModel: { providerId: openAiProvider.id, modelId: 'gpt-4.1-mini' },
    });

    const mixBWord = await service.translate({
      mode: 'word',
      text: 'thread',
      context: 'Spawn a background thread.',
    });
    expect(mockFetch).toHaveBeenCalledTimes(2); // 语境决策走云端 OpenAI
    if (mixBWord.mode === 'word') {
      expect(mixBWord.data.context_sense).toBe('云端 OpenAI 判定的线程义项');
      expect(mixBWord.data.matched_index).toBe(1);
    }

    // 词典未命中时走端侧主翻译 word-v1（不再调云端 fetch）
    const mixBMiss = await service.translate({
      mode: 'word',
      text: 'turbopack',
      context: 'We migrated to turbopack.',
    });
    expect(mockFetch).toHaveBeenCalledTimes(2);
    if (mixBMiss.mode === 'word') {
      expect(mixBMiss.data.source).toBe('llm');
      expect(mixBMiss.data.context_sense).toBe('端侧模型兜底的 Rust 打包器');
    }

    // ③ 混搭 C：端侧主翻译（local-llama）+ 云端 TypeSafe System One 语境决策
    gateway.updateModelAssignments({
      primaryModel: {
        providerId: LOCAL_LLM_PROVIDER_ID,
        modelId: 'qwen3.5-2b',
      },
      judgeModel: { providerId: typeSafeProvider.id, modelId: 'jev-latest' },
    });

    // TypeSafe 选中候选 1
    typeSafeReturnChoice = '1';
    const mixCMatched = await service.translate({
      mode: 'word',
      text: 'thread',
      context: 'Worker thread.',
    });
    expect(mockFetch).toHaveBeenCalledTimes(3);
    if (mixCMatched.mode === 'word') {
      expect(mixCMatched.data.matched_index).toBe(1);
      expect(mixCMatched.data.context_sense).toBe('线程；线索');
      expect(mixCMatched.data.judge_confidence).toBe(0.96);
    }

    // TypeSafe 返回 none 时，自动由端侧主翻译模型补齐定制语境义，同时保持 matched_index=null
    typeSafeReturnChoice = 'none';
    const localCallsBeforeNone = localInputs.length;
    const mixCNone = await service.translate({
      mode: 'word',
      text: 'thread',
      context: 'A long forum thread about Rust.',
    });
    expect(mockFetch).toHaveBeenCalledTimes(4);
    expect(localInputs.length).toBe(localCallsBeforeNone + 1);
    if (mixCNone.mode === 'word') {
      expect(mixCNone.data.matched_index).toBeNull();
      expect(mixCNone.data.context_sense).toBe('端侧模型判定的线程义项');
      expect(mixCNone.data.judge_confidence).toBe(0.96);
    }

    await supervisor.shutdown();
  });
});
