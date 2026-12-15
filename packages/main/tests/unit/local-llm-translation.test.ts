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
  CONNECTIVITY_TIMEOUT_MS,
  getProtocolAdapter,
  JUDGE_TIMEOUT_MS,
  protocolSupportsCapability,
  TRANSLATE_TIMEOUT_MS,
} from '@app/main/services/protocol-adapter.service';
import { SecretStorageService } from '@app/main/services/secret-storage.service';
import {
  buildGlossaryPromptBlock,
  PUA_END,
  PUA_START,
  TranslationService,
} from '@app/main/services/translation.service';
import { ErrorCode } from '@app/shared/constants/error-codes';
import { LOCAL_LLM_PROVIDER_ID } from '@app/shared/constants/model-presets';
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

function createInMemoryLocalLlmFork(mockOptions: MockLocalLlmBackendOptions) {
  const mainToChildMessages: LocalLlmMainMessage[] = [];
  const forkFn = vi.fn(() => {
    const childPortEmitter = new EventEmitter();
    const parentProcess = new EventEmitter() as EventEmitter &
      UtilityProcessLike & {
        pid: number;
        killed: boolean;
      };
    parentProcess.pid = 31337;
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

describe('端侧协议适配器与句子模式流式英译中闭环（#107 Tracer Bullet）', () => {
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
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'local-llm-e2e-'));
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
    secrets = new SecretStorageService({ adapter: fakeSecretAdapter, customDir: dataDir });
  });

  afterEach(() => {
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

  it('localLlamaAdapter 注册于协议分发层，支持 translate+judge，并锁定零调参参数与超时', async () => {
    expect(protocolSupportsCapability('local-llama', 'translate')).toBe(true);
    expect(protocolSupportsCapability('local-llama', 'judge')).toBe(true);

    const adapter = getProtocolAdapter('local-llama');
    expect(adapter.protocol).toBe('local-llama');

    const generateSpy = vi.fn(async (input) => {
      input.onChunk?.('你好');
      return {
        text: '你好',
        accelerator: 'mock' as const,
        elapsedMs: 5,
        finishReason: 'stop' as const,
      };
    });
    const testConnectionSpy = vi.fn(async () => ({
      ok: true,
      latencyMs: 12,
      message: '端侧引擎就绪（12ms · 后端：Mock 测试后端）',
      resolvedModel: 'qwen3.5-2b',
    }));

    const endpoint = {
      providerId: LOCAL_LLM_PROVIDER_ID,
      protocol: 'local-llama' as const,
      baseUrl: '',
      modelId: 'qwen3.5-2b',
      apiKey: '',
    };

    const chunks: string[] = [];
    const text = await adapter.translateStream(
      {
        endpoint,
        messages: [
          { role: 'system', content: 'Sys prompt' },
          { role: 'user', content: 'Hello world' },
        ],
        onDelta: (d) => chunks.push(d),
      },
      {
        fetchFn: vi.fn(),
        quirks: new Map(),
        localLlm: { generate: generateSpy, testConnection: testConnectionSpy },
      },
    );

    expect(text).toBe('你好');
    expect(chunks).toEqual(['你好']);
    expect(generateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        modelId: 'qwen3.5-2b',
        systemPrompt: 'Sys prompt',
        userPrompt: 'Hello world',
        temperature: 0,
        disableThinking: true,
        stream: true,
        timeoutMs: TRANSLATE_TIMEOUT_MS,
      }),
    );

    await adapter.completion(
      {
        endpoint,
        messages: [
          { role: 'system', content: 'Judge sys' },
          { role: 'user', content: 'Judge user' },
        ],
        jsonSchema: { name: 'judge', schema: { type: 'object' } },
      },
      {
        fetchFn: vi.fn(),
        quirks: new Map(),
        localLlm: { generate: generateSpy, testConnection: testConnectionSpy },
      },
    );
    expect(generateSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        modelId: 'qwen3.5-2b',
        temperature: 0,
        disableThinking: true,
        stream: false,
        timeoutMs: JUDGE_TIMEOUT_MS,
        jsonSchema: { type: 'object' },
      }),
    );

    const conn = await adapter.testConnection(
      { endpoint },
      {
        fetchFn: vi.fn(),
        quirks: new Map(),
        localLlm: { generate: generateSpy, testConnection: testConnectionSpy },
      },
    );
    expect(conn.ok).toBe(true);
    expect(testConnectionSpy).toHaveBeenCalledWith('qwen3.5-2b', CONNECTIVITY_TIMEOUT_MS);
  });

  it('端到端句子模式流式英译中：占位符保护、术语表注入、翻译角色透传、无需 Base URL 与 API Key', async () => {
    const receivedInputs: LocalLlmGenerateInput[] = [];
    const { forkFn } = createInMemoryLocalLlmFork({
      chunkSize: 3,
      chunkDelayMs: 1,
      responder: (input) => {
        receivedInputs.push(input);
        return `使用 ${PUA_START}0${PUA_END} 钩子获取数据。`;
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
      primaryModel: { providerId: LOCAL_LLM_PROVIDER_ID, modelId: 'qwen3.5-2b' },
    });

    const mockFetch = vi.fn();
    const translationService = new TranslationService({
      fetchFn: mockFetch,
      configGateway: gateway,
      localLlm: supervisor,
      termsProvider: () => [
        {
          term: 'hook',
          matchType: 'exact',
          action: 'translate',
          translation: '钩子',
          enabled: true,
        },
        {
          term: 'React',
          matchType: 'exact',
          action: 'keep',
          translation: null,
          enabled: true,
        },
        {
          term: 'disabledTerm',
          matchType: 'contains',
          action: 'translate',
          translation: '不应出现',
          enabled: false,
        },
        {
          term: '^use[A-Z]\\w+$',
          matchType: 'regex',
          action: 'keep',
          translation: null,
          enabled: true,
        },
      ],
    });

    const chunks: string[] = [];
    const result = await translationService.translate(
      {
        mode: 'sentence',
        text: 'Use the useEffect hook in React to fetch data.',
        persona: '前端框架内核专家',
      },
      { onChunk: (c) => chunks.push(c) },
    );

    // 全程走本地 utilityProcess，零 HTTP 请求
    expect(mockFetch).not.toHaveBeenCalled();
    expect(result.mode).toBe('sentence');
    if (result.mode === 'sentence') {
      expect(result.data.text).toBe('使用 useEffect 钩子获取数据。');
    }
    expect(chunks.join('')).toBe('使用 useEffect 钩子获取数据。');

    // 验证系统提示词透传翻译角色，用户提示词注入命中的术语表且不含禁用项或原始正则
    expect(receivedInputs).toHaveLength(1);
    expect(receivedInputs[0].systemPrompt).toContain('前端框架内核专家');
    expect(receivedInputs[0].userPrompt).toContain("'hook': '钩子'");
    expect(receivedInputs[0].userPrompt).toContain("'React': 'React'");
    expect(receivedInputs[0].userPrompt).not.toContain('不应出现');
    expect(receivedInputs[0].userPrompt).not.toContain('^use[A-Z]');
    expect(receivedInputs[0].temperature).toBe(0);
    expect(receivedInputs[0].disableThinking).toBe(true);

    await supervisor.shutdown();
  });

  it('端侧句子模式：占位符丢失时触发未保护回退重试并标记 placeholder_mismatch', async () => {
    const receivedInputs: LocalLlmGenerateInput[] = [];
    const { forkFn } = createInMemoryLocalLlmFork({
      chunkSize: 4,
      chunkDelayMs: 0,
      responder: (input) => {
        receivedInputs.push(input);
        if (receivedInputs.length === 1) {
          // 首次漏掉占位符 token，触发回退重试
          return '调用某个函数来获取数据。';
        }
        return '调用 useEffect 来获取数据。';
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
    gateway.updateModelAssignments({
      primaryModel: { providerId: LOCAL_LLM_PROVIDER_ID, modelId: 'qwen3.5-2b' },
    });

    const service = new TranslationService({
      fetchFn: vi.fn(),
      configGateway: gateway,
      localLlm: supervisor,
    });

    const res = await service.translate({
      mode: 'sentence',
      text: 'Call useEffect to fetch data.',
    });

    expect(receivedInputs).toHaveLength(2);
    expect(receivedInputs[0].userPrompt).toContain(`${PUA_START}0${PUA_END}`);
    expect(receivedInputs[1].userPrompt).not.toContain(PUA_START);
    expect(receivedInputs[1].userPrompt).toContain('useEffect');
    expect(res.mode).toBe('sentence');
    if (res.mode === 'sentence') {
      expect(res.data.text).toBe('调用 useEffect 来获取数据。');
      expect(res.data.placeholder_mismatch).toBe(true);
    }

    await supervisor.shutdown();
  });

  it('重译 modelOverride 混搭（端侧 ⇄ 云端）仅对本次生效，且支持流式 AbortSignal 中断与 testConnection 引导', async () => {
    const { forkFn, mainToChildMessages } = createInMemoryLocalLlmFork({
      chunkSize: 2,
      chunkDelayMs: 25,
      responder: () => '端侧流式翻译结果很长以便测试取消',
    });

    let installed = false;
    const supervisor = new LocalLlmSupervisorModule({
      servicePath: '/virtual/local-llm-service/dist/index.cjs',
      forkFn,
      resolveModelPath: (id) =>
        installed && id === 'qwen3.5-2b' ? '/models/qwen3.5-2b.gguf' : null,
      listInstalledModels: () => (installed ? ['qwen3.5-2b'] : []),
    });
    const gateway = new ConfigService({
      store,
      secrets,
      listInstalledLocalModels: () => supervisor.listInstalledModels(),
    });

    const cloudCfg = gateway.createProvider({
      name: '云端精翻',
      protocol: 'openai-compatible',
      baseUrl: 'https://cloud.example.com/v1',
      models: ['gpt-4.1-mini'],
    });
    const cloudProvider = cloudCfg.providers[cloudCfg.providers.length - 1];
    gateway.setProviderApiKey({ providerId: cloudProvider.id, apiKey: 'sk-cloud-123456' });

    const mockFetch = vi.fn().mockImplementation(async () => ({
      ok: true,
      status: 200,
      body: createMockSseStream(['云端精翻结果。']),
    }));

    const service = new TranslationService({
      fetchFn: mockFetch,
      configGateway: gateway,
      localLlm: supervisor,
    });

    // 1. 未安装本地模型时 testConnection 返回明确中文下载引导（不报缺少 Base URL）
    const unready = await service.testConnection({ providerId: LOCAL_LLM_PROVIDER_ID });
    expect(unready.ok).toBe(false);
    expect(unready.message).toContain('下载');

    // 2. 安装后 testConnection 唤醒成功并汇报耗时与后端
    installed = true;
    const ready = await service.testConnection({ providerId: LOCAL_LLM_PROVIDER_ID });
    expect(ready.ok).toBe(true);
    expect(ready.resolvedModel).toBe('qwen3.5-2b');
    expect(ready.message).toContain('Mock');

    // 3. 将端侧引擎指派为主翻译模型；重译 modelOverride 临时切云端仅本次生效
    gateway.updateModelAssignments({
      primaryModel: { providerId: LOCAL_LLM_PROVIDER_ID, modelId: 'qwen3.5-2b' },
    });

    const cloudOverrideRes = await service.translate({
      mode: 'sentence',
      text: 'Complex technical paragraph.',
      modelOverride: { providerId: cloudProvider.id, modelId: 'gpt-4.1-mini' },
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(cloudOverrideRes.mode).toBe('sentence');
    if (cloudOverrideRes.mode === 'sentence') {
      expect(cloudOverrideRes.data.text).toBe('云端精翻结果。');
    }
    // 全局 primaryModel 仍为 snapword-local
    expect(gateway.getConfig().primaryModel).toEqual({
      providerId: LOCAL_LLM_PROVIDER_ID,
      modelId: 'qwen3.5-2b',
    });

    // 4. 随后一次常规翻译自动走回端侧，并验证 AbortSignal 实时发 abort 中止
    const controller = new AbortController();
    const abortedPromise = service.translate(
      { mode: 'sentence', text: 'Local streaming sentence.' },
      {
        signal: controller.signal,
        onChunk: () => {
          controller.abort();
        },
      },
    );

    await expect(abortedPromise).rejects.toMatchObject({
      code: ErrorCode.TRANSLATION_ABORTED,
    });
    expect(mainToChildMessages.some((m) => m.type === 'abort')).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(1);

    await supervisor.shutdown();
  });

  it('buildGlossaryPromptBlock 按 exact 优先与词条长度降序排序，并转义单引号与换行防止提示词结构错位', () => {
    const block = buildGlossaryPromptBlock("Don't break React Hook state in React.", [
      {
        term: 'React',
        matchType: 'contains',
        action: 'translate',
        translation: '含匹配-短词',
        enabled: true,
      },
      {
        term: 'React Hook',
        matchType: 'contains',
        action: 'translate',
        translation: 'React 钩子',
        enabled: true,
      },
      {
        term: "don't",
        matchType: 'exact',
        action: 'translate',
        translation: "不要'换行\n注入",
        enabled: true,
      },
      {
        term: 'React',
        matchType: 'exact',
        action: 'keep',
        translation: null,
        enabled: true,
      },
    ]);

    expect(block).toBe(
      "'don\\'t': '不要\\'换行 注入', 'React': 'React', 'React Hook': 'React 钩子'",
    );
  });
});
