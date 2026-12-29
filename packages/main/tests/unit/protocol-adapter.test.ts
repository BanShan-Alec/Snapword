import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ErrorCode } from '@app/shared/constants/error-codes';
import type { DictEntry } from '@app/shared/schemas/translate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfigStore } from '../../src/modules/config.module';
import * as logModule from '../../src/modules/log.module';
import { ConfigService } from '../../src/services/config.service';
import {
  getProtocolAdapter,
  protocolSupportsCapability,
} from '../../src/services/protocol-adapter.service';
import { SecretStorageService } from '../../src/services/secret-storage.service';
import { TranslationService, WORD_JUDGE_JSON_SCHEMA } from '../../src/services/translation.service';

vi.mock('@app/main/modules/tray.module', () => ({
  getTrayManager: () => ({ updateLanguage: vi.fn() }),
}));

vi.mock('@app/main/modules/capture-supervisor.module', () => ({
  getCaptureSupervisorModule: () => ({ setDotAppearance: vi.fn() }),
}));

vi.mock('@app/main/services/auto-launch.service', () => ({
  autoLaunchService: { setAutoLaunch: vi.fn() },
}));

/**
 * ADR-0013（工单 #64）协议适配器与零调参请求路由测试：
 * 只断言公开契约可见行为 —— 发出的 URL / Payload / Header 与返回值。
 * fake SafeStorageAdapter 模拟 Windows DPAPI（XOR 可逆变换）。
 */
const fakeAdapter = {
  isEncryptionAvailable: () => true,
  encryptString: (plainText: string) =>
    Buffer.from(plainText, 'utf8').map((b) => b ^ 0x5a) as Buffer,
  decryptString: (encrypted: Buffer) =>
    Buffer.from(encrypted.map((b) => b ^ 0x5a)).toString('utf-8'),
};

const createMockSseStream = (chunks: string[]): ReadableStream<Uint8Array> => {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        const sseLine = `data: ${JSON.stringify({
          choices: [{ delta: { content: chunk } }],
        })}\n\n`;
        controller.enqueue(encoder.encode(sseLine));
      }
      controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      controller.close();
    },
  });
};

const mockWordJson = JSON.stringify({
  word: 'test',
  phonetic_us: 'test',
  phonetic_uk: null,
  context_sense: '测试',
  context_snippet: null,
  senses: [{ pos: 'n.', def: '测试', example: 'This is a test.' }],
});

const sampleEntry: DictEntry = {
  word: 'thread',
  phoneticUs: 'θred',
  senses: [
    { pos: 'n.', def: '线；细丝' },
    { pos: '[计]', def: '线程；线索' },
    { pos: 'v.', def: '穿线；穿过' },
  ],
};

// ---------- 协议能力表与适配器分发 ----------

describe('协议适配器与零调参请求路由（ADR-0013 / #64）', () => {
  describe('协议能力表分发', () => {
    it('MODEL_PROTOCOL_CAPABILITIES：openai-compatible 具备 translate+judge，typesafe-systemone 仅 judge', () => {
      expect(protocolSupportsCapability('openai-compatible', 'translate')).toBe(true);
      expect(protocolSupportsCapability('openai-compatible', 'judge')).toBe(true);
      expect(protocolSupportsCapability('typesafe-systemone', 'translate')).toBe(false);
      expect(protocolSupportsCapability('typesafe-systemone', 'judge')).toBe(true);
    });

    it('typesafe-systemone 适配器被误用于主翻译时直接抛校验错误', async () => {
      const adapter = getProtocolAdapter('typesafe-systemone');
      const endpoint = {
        providerId: 'p1',
        protocol: 'typesafe-systemone' as const,
        baseUrl: 'https://api.typesafe.ai',
        modelId: 'jev-latest',
        apiKey: 'k',
      };
      await expect(
        adapter.translateStream(
          { endpoint, messages: [{ role: 'user', content: 'hi' }] },
          { fetchFn: vi.fn(), quirks: new Map() },
        ),
      ).rejects.toMatchObject({ code: ErrorCode.INVALID_ARGUMENT });
    });
  });

  // ---------- 零调参与静默降级（fetchFn 测试桩） ----------

  describe('零调参与静默降级（fetchFn 测试桩）', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('主翻译载荷零调参：temperature 恒 0、流式 stream=true、默认携带思考链关闭参数、无 max_tokens', async () => {
      let capturedUrl: unknown;
      let capturedHeaders: Record<string, string> | undefined;
      let capturedBody: Record<string, unknown> | undefined;
      const mockFetch = vi.fn().mockImplementation((url, init) => {
        capturedUrl = url;
        capturedHeaders = init.headers as Record<string, string>;
        capturedBody = JSON.parse(init.body as string) as Record<string, unknown>;
        return Promise.resolve({
          ok: true,
          status: 200,
          body: createMockSseStream(['好的']),
        });
      });

      const service = new TranslationService({ fetchFn: mockFetch });
      const result = await service.translate({
        mode: 'sentence',
        text: 'Hello world',
      });

      expect(result.mode).toBe('sentence');
      if (result.mode === 'sentence') {
        expect(result.data.text).toBe('好的');
      }
      expect(capturedUrl).toBe('http://127.0.0.1:9/v1/chat/completions');
      expect(capturedBody?.model).toBe('mock-test-model');
      expect(capturedBody?.temperature).toBe(0);
      expect(capturedBody?.stream).toBe(true);
      expect(capturedBody?.thinking).toEqual({ type: 'disabled' });
      expect(capturedBody?.max_tokens).toBeUndefined();
      expect(capturedBody?.response_format).toBeUndefined();
      expect(capturedHeaders?.Authorization).toBe('Bearer mock-test-key');
    });

    it('思考链 400 静默降级：自动去掉 thinking 重试成功，且记忆仅本次运行内有效（新请求重新尝试）', async () => {
      const calls: Array<Record<string, unknown>> = [];
      const mockFetch = vi.fn().mockImplementation((_url, init) => {
        const body = JSON.parse(init.body as string) as Record<string, unknown>;
        calls.push(body);
        if (calls.length === 1) {
          // 第一次请求默认携带思考链关闭参数，上游报不支持
          expect(body.thinking).toEqual({ type: 'disabled' });
          return Promise.resolve({
            ok: false,
            status: 400,
            text: async () => 'Unsupported parameter: thinking',
          });
        }
        if (calls.length === 2) {
          // 降级重试：本次运行内自动去掉 thinking，静默成功
          expect(body.thinking).toBeUndefined();
          return Promise.resolve({
            ok: true,
            status: 200,
            body: createMockSseStream([mockWordJson]),
          });
        }
        if (calls.length === 3) {
          // 新的一次运行（新请求）：重新尝试携带 thinking（非实例级永久记忆）
          expect(body.thinking).toEqual({ type: 'disabled' });
          return Promise.resolve({
            ok: true,
            status: 200,
            body: createMockSseStream([mockWordJson]),
          });
        }
        throw new Error(`unexpected extra fetch call #${calls.length}`);
      });

      const service = new TranslationService({ fetchFn: mockFetch });
      const r1 = await service.translate(
        { mode: 'word', text: 'test' },
        { lookupMode: 'legacy-llm' },
      );
      expect(r1.mode).toBe('word');
      const r2 = await service.translate(
        { mode: 'word', text: 'test' },
        { lookupMode: 'legacy-llm' },
      );
      expect(r2.mode).toBe('word');
      expect(mockFetch).toHaveBeenCalledTimes(3);
    });

    it('JSON Schema 400 降级仅限错误明确指向 response_format：无关 400（如 temperature）不降级直接抛错', async () => {
      const calls: number[] = [];
      const mockFetch = vi.fn().mockImplementation((_url, init) => {
        calls.push(1);
        const body = JSON.parse(init.body as string) as Record<string, unknown>;
        // 首次请求携带 JSON Schema 约束；上游报的是无关字段错误
        expect(body.response_format).toBeDefined();
        return Promise.resolve({
          ok: false,
          status: 400,
          text: async () => 'Unrecognized request argument: temperature',
        });
      });

      const service = new TranslationService({
        fetchFn: mockFetch,
        dictService: { lookup: vi.fn().mockReturnValue(sampleEntry) },
      });
      const onDecided = vi.fn();
      const result = await service.translate(
        { mode: 'word', text: 'thread', context: 'The runtime spawns a thread.' },
        { onDecided },
      );
      // 无关 400 不触发静默降级重试：仅一次请求即放弃远端，优雅降级为离线词典兜底；
      // JSON Schema 约束不被误丢（上游错误与 response_format 无关时不应降级）
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(result.mode).toBe('word');
      if (result.mode === 'word') {
        expect(result.data).toBeDefined();
      }
    });

    it('word-judge-v1 语境决策载荷：非流式 stream=false、temperature=0、JSON Schema 约束、无 max_tokens', async () => {
      const mockDict = { lookup: vi.fn().mockReturnValue(sampleEntry) };
      const mockFetch = vi.fn().mockImplementation((_url, init) => {
        const body = JSON.parse(init.body as string) as Record<string, unknown>;
        expect(body.stream).toBe(false);
        expect(body.temperature).toBe(0);
        expect(body.max_tokens).toBeUndefined();
        expect(body.model).toBe('mock-test-model');
        const responseFormat = body.response_format as Record<string, unknown>;
        expect(responseFormat.type).toBe('json_schema');
        const jsonSchema = responseFormat.json_schema as Record<string, unknown>;
        expect(jsonSchema.name).toBe('snapword_word_judge');
        expect(jsonSchema.schema).toEqual(WORD_JUDGE_JSON_SCHEMA);
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    context_sense: '线程；线索',
                    matched_index: 2,
                  }),
                },
              },
            ],
          }),
        });
      });

      const service = new TranslationService({
        fetchFn: mockFetch,
        dictService: mockDict,
      });
      const onDecided = vi.fn();
      const result = await service.translate(
        {
          mode: 'word',
          text: 'thread',
          context: 'The runtime spawns a thread.',
        },
        { onDecided },
      );

      expect(mockFetch).toHaveBeenCalledOnce(); // 命中词典，不触发主翻译请求
      expect(onDecided).toHaveBeenCalledWith(
        expect.objectContaining({
          matchedIndex: 2,
          offline: false,
          contextSense: '线程；线索',
        }),
      );
      expect(result.mode).toBe('word');
    });

    it('modelOverride 仅本次请求生效：payload.model 切换为 override 模型，后续请求回落全局指派', async () => {
      const bodies: Array<Record<string, unknown>> = [];
      const mockFetch = vi.fn().mockImplementation((_url, init) => {
        bodies.push(JSON.parse(init.body as string) as Record<string, unknown>);
        return Promise.resolve({
          ok: true,
          status: 200,
          body: createMockSseStream(['好的']),
        });
      });

      const service = new TranslationService({ fetchFn: mockFetch });
      await service.translate({
        mode: 'sentence',
        text: 'Hello world',
        modelOverride: { providerId: 'prov-b', modelId: 'model-b' },
      });
      await service.translate({ mode: 'sentence', text: 'Hello world' });

      expect(bodies[0].model).toBe('model-b');
      expect(bodies[1].model).toBe('mock-test-model');
    });

    it('主翻译超时锁定 30s：20s 时仍等待，30s 超时后报 TRANSLATION_TIMEOUT', async () => {
      vi.useFakeTimers();
      const mockFetch = vi.fn().mockImplementation(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            (init.signal as AbortSignal).addEventListener('abort', () =>
              reject(new Error('aborted')),
            );
          }),
      );

      const service = new TranslationService({ fetchFn: mockFetch });
      let settled = false;
      const p = service
        .translate({ mode: 'word', text: 'test' }, { lookupMode: 'legacy-llm' })
        .then(
          (r) => {
            settled = true;
            return r;
          },
          (e) => {
            settled = true;
            throw e;
          },
        );

      await vi.advanceTimersByTimeAsync(10_001);
      await vi.advanceTimersByTimeAsync(9_999); // 20s：若误用 10s 超时此刻应已失败
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(10_000); // 30s：主翻译超时，word-v1 自动重试 1 次
      await vi.advanceTimersByTimeAsync(30_000); // 重试再次 30s 超时 → 最终失败
      await expect(p).rejects.toMatchObject({
        code: ErrorCode.TRANSLATION_TIMEOUT,
      });
    });

    it('语境决策超时锁定 10s：超时后优雅降级为离线词典只读态，不抛错', async () => {
      vi.useFakeTimers();
      const mockDict = { lookup: vi.fn().mockReturnValue(sampleEntry) };
      const mockFetch = vi.fn().mockImplementation(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            (init.signal as AbortSignal).addEventListener('abort', () =>
              reject(new Error('aborted')),
            );
          }),
      );

      const service = new TranslationService({
        fetchFn: mockFetch,
        dictService: mockDict,
      });
      const onDecided = vi.fn();
      const p = service.translate(
        { mode: 'word', text: 'thread', context: 'Spawn a new thread.' },
        { onDecided },
      );
      await vi.advanceTimersByTimeAsync(10_001);

      // 语境决策 10s 超时 → 捕获并降级为离线态（若误用 30s 超时此处将挂起）
      await p;
      expect(onDecided).toHaveBeenCalledWith(
        expect.objectContaining({
          offline: true,
          contextSense: null,
          matchedIndex: null,
        }),
      );
      expect(mockFetch).toHaveBeenCalledOnce(); // 仅语境决策一次请求
    });
  });

  // ---------- 运行时目标解析与 modelOverride（ConfigService 网关） ----------

  describe('运行时目标解析与 modelOverride（ConfigService 网关）', () => {
    let dataDir: string;
    let store: ConfigStore;
    let secrets: SecretStorageService;
    let gateway: ConfigService;
    let providerA: { id: string };
    let providerB: { id: string };
    let providerC: { id: string };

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

    const mkProvider = (
      name: string,
      protocol: 'openai-compatible' | 'typesafe-systemone',
      baseUrl: string,
      models: string[],
    ) => {
      const cfg = gateway.createProvider({ name, protocol, baseUrl, models });
      return cfg.providers[cfg.providers.length - 1];
    };

    beforeEach(() => {
      dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'protocol-adapter-'));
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
        adapter: fakeAdapter,
        customDir: dataDir,
      });
      gateway = new ConfigService({ store, secrets });

      providerA = mkProvider('甲', 'openai-compatible', 'https://a.example.com/v1', ['model-a']);
      gateway.setProviderApiKey({
        providerId: providerA.id,
        apiKey: 'sk-a-123456',
      });
      providerB = mkProvider('乙', 'openai-compatible', 'https://b.example.com/v1', ['model-b']);
      gateway.setProviderApiKey({
        providerId: providerB.id,
        apiKey: 'sk-b-654321',
      });
      providerC = mkProvider('丙', 'typesafe-systemone', 'https://c.typesafe.ai', ['jev-latest']);
      gateway.setProviderApiKey({
        providerId: providerC.id,
        apiKey: 'apikey_c_123456',
      });
      gateway.updateModelAssignments({
        primaryModel: { providerId: providerA.id, modelId: 'model-a' },
        judgeModel: null,
      });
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

    interface SentenceCapture {
      url?: unknown;
      headers?: Record<string, string>;
      body?: Record<string, unknown>;
    }

    const sentenceOkFetch = (capture: SentenceCapture) =>
      vi.fn().mockImplementation((url, init) => {
        capture.url = url;
        capture.headers = init.headers as Record<string, string>;
        capture.body = JSON.parse(init.body as string) as Record<string, unknown>;
        return Promise.resolve({
          ok: true,
          status: 200,
          body: createMockSseStream(['你好，世界']),
        });
      });

    it('主翻译走场景指派：命中 A 服务商端点与已保存密钥', async () => {
      const capture: SentenceCapture = {};
      const service = new TranslationService({
        fetchFn: sentenceOkFetch(capture),
        configGateway: gateway,
      });
      const result = await service.translate({
        mode: 'sentence',
        text: 'Hello world',
      });

      expect(result.mode).toBe('sentence');
      expect(capture.url).toBe('https://a.example.com/v1/chat/completions');
      expect(capture.body?.model).toBe('model-a');
      expect(capture.body?.temperature).toBe(0);
      expect(capture.headers?.Authorization).toBe('Bearer sk-a-123456');
    });

    it('modelOverride 切换到 B：仅本次请求走 B 端点，持久化 primaryModel 不变', async () => {
      const calls: Array<{
        url: unknown;
        headers: Record<string, string>;
        body: Record<string, unknown>;
      }> = [];
      const mockFetch = vi.fn().mockImplementation((url, init) => {
        calls.push({
          url,
          headers: init.headers as Record<string, string>,
          body: JSON.parse(init.body as string) as Record<string, unknown>,
        });
        return Promise.resolve({
          ok: true,
          status: 200,
          body: createMockSseStream(['你好，世界']),
        });
      });
      const service = new TranslationService({
        fetchFn: mockFetch,
        configGateway: gateway,
      });

      await service.translate({
        mode: 'sentence',
        text: 'Hello world',
        modelOverride: { providerId: providerB.id, modelId: 'model-b' },
      });
      await service.translate({ mode: 'sentence', text: 'Hello world' });

      expect(calls).toHaveLength(2);
      expect(calls[0].url).toBe('https://b.example.com/v1/chat/completions');
      expect(calls[0].body.model).toBe('model-b');
      expect(calls[0].headers.Authorization).toBe('Bearer sk-b-654321');
      expect(calls[1].url).toBe('https://a.example.com/v1/chat/completions');
      expect(calls[1].body.model).toBe('model-a');
      // 持久化场景指派不被 modelOverride 改写
      expect(gateway.getConfig().primaryModel).toEqual({
        providerId: providerA.id,
        modelId: 'model-a',
      });
    });

    it('modelOverride 指向 typesafe-systemone 服务商：主进程拒绝并抛校验错误', async () => {
      const service = new TranslationService({
        fetchFn: vi.fn(),
        configGateway: gateway,
      });
      await expect(
        service.translate({
          mode: 'sentence',
          text: 'Hello world',
          modelOverride: { providerId: providerC.id, modelId: 'jev-latest' },
        }),
      ).rejects.toMatchObject({ code: ErrorCode.INVALID_ARGUMENT });
    });

    it('modelOverride 指向服务商列表外模型：拒绝并抛校验错误', async () => {
      const service = new TranslationService({
        fetchFn: vi.fn(),
        configGateway: gateway,
      });
      await expect(
        service.translate({
          mode: 'sentence',
          text: 'Hello world',
          modelOverride: { providerId: providerA.id, modelId: 'model-x' },
        }),
      ).rejects.toMatchObject({ code: ErrorCode.INVALID_ARGUMENT });
    });

    it('环境变量目标激活时优先于 modelOverride', async () => {
      process.env.SNAPWORD_API_BASE_URL = 'https://env.example.com/v1';
      process.env.SNAPWORD_API_MODEL = 'env-model';
      const capture: SentenceCapture = {};
      const service = new TranslationService({
        fetchFn: sentenceOkFetch(capture),
        configGateway: gateway,
      });
      await service.translate({
        mode: 'sentence',
        text: 'Hello world',
        modelOverride: { providerId: providerB.id, modelId: 'model-b' },
      });

      expect(capture.url).toBe('https://env.example.com/v1/chat/completions');
      expect(capture.body?.model).toBe('env-model');
    });

    it('环境变量仅覆盖凭据时：modelOverride 端点生效，Key 用环境变量', async () => {
      process.env.SNAPWORD_API_KEY = 'sk-env-999999';
      const capture: SentenceCapture = {};
      const service = new TranslationService({
        fetchFn: sentenceOkFetch(capture),
        configGateway: gateway,
      });
      await service.translate({
        mode: 'sentence',
        text: 'Hello world',
        modelOverride: { providerId: providerB.id, modelId: 'model-b' },
      });

      expect(capture.url).toBe('https://b.example.com/v1/chat/completions');
      expect(capture.body?.model).toBe('model-b');
      expect(capture.headers?.Authorization).toBe('Bearer sk-env-999999');
    });

    it('本地回环端点（Ollama）无 Key：免鉴权直连，不携带 Authorization 头', async () => {
      const local = mkProvider('本地', 'openai-compatible', 'http://127.0.0.1:11434/v1', [
        'llama3.1',
      ]);
      gateway.updateModelAssignments({
        primaryModel: { providerId: local.id, modelId: 'llama3.1' },
      });
      const capture: SentenceCapture = {};
      const service = new TranslationService({
        fetchFn: sentenceOkFetch(capture),
        configGateway: gateway,
      });
      await service.translate({ mode: 'sentence', text: 'Hello world' });

      expect(capture.url).toBe('http://127.0.0.1:11434/v1/chat/completions');
      expect(capture.headers?.Authorization).toBeUndefined();
    });

    it('未配置服务商指派时：主翻译给出明确未配置错误（MODEL_NOT_CONFIGURED）', async () => {
      fs.mkdirSync(path.join(dataDir, 'empty'), { recursive: true });
      const emptyGateway = new ConfigService({
        store: new ConfigStore(path.join(dataDir, 'empty')),
        secrets,
      });
      const mockFetch = vi.fn();
      const service = new TranslationService({
        fetchFn: mockFetch,
        configGateway: emptyGateway,
      });

      await expect(
        service.translate({ mode: 'sentence', text: 'Hello world' }),
      ).rejects.toMatchObject({ code: ErrorCode.MODEL_NOT_CONFIGURED });
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('配置网关抛出非 AppError 异常：降级为未配置态但必须记录错误日志（不静默吞没）', async () => {
      const warn = vi.fn();
      const error = vi.fn();
      vi.spyOn(logModule, 'getLogManager').mockReturnValue({
        scoped: () => ({ warn, info: vi.fn(), error, debug: vi.fn() }),
      } as unknown as logModule.LogManager);

      const brokenGateway = {
        getConfig: () => gateway.getConfig(),
        getProviderApiKey: (id: string) => gateway.getProviderApiKey(id),
        getEffectiveModelRuntimeConfig: () => {
          throw new TypeError('配置损坏：providers 字段类型错误');
        },
      } as unknown as ConfigService;
      const mockFetch = vi.fn();
      const service = new TranslationService({
        fetchFn: mockFetch,
        configGateway: brokenGateway,
      });

      await expect(
        service.translate({ mode: 'sentence', text: 'Hello world' }),
      ).rejects.toMatchObject({ code: ErrorCode.MODEL_NOT_CONFIGURED });
      expect(mockFetch).not.toHaveBeenCalled();
      // 非 AppError 不得静默吞没：必须落一条可追溯的错误日志
      const logged = [...error.mock.calls, ...warn.mock.calls].flat().join(' ');
      expect(logged).toContain('配置损坏');
    });

    it('judgeModel 未指派：语境决策跟随主翻译模型（A 端点、word-judge-v1 载荷）', async () => {
      const mockDict = { lookup: vi.fn().mockReturnValue(sampleEntry) };
      const mockFetch = vi.fn().mockImplementation((url, init) => {
        expect(url).toBe('https://a.example.com/v1/chat/completions');
        const body = JSON.parse(init.body as string) as Record<string, unknown>;
        expect(body.model).toBe('model-a');
        expect(body.stream).toBe(false);
        expect(body.temperature).toBe(0);
        expect((body.response_format as Record<string, unknown>).type).toBe('json_schema');
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    context_sense: '线程；线索',
                    matched_index: 1,
                  }),
                },
              },
            ],
          }),
        });
      });
      const service = new TranslationService({
        fetchFn: mockFetch,
        configGateway: gateway,
        dictService: mockDict,
      });
      const result = await service.translate({
        mode: 'word',
        text: 'thread',
        context: 'The runtime spawns a thread.',
      });

      expect(result.mode).toBe('word');
      if (result.mode === 'word') {
        expect(result.data.matched_index).toBe(1);
        expect(result.data.context_sense).toBe('线程；线索');
      }
    });

    it('judgeModel 指派 typesafe-systemone：POST /v1/systemone 并高亮对应义项', async () => {
      gateway.updateModelAssignments({
        judgeModel: { providerId: providerC.id, modelId: 'jev-latest' },
      });
      const mockDict = { lookup: vi.fn().mockReturnValue(sampleEntry) };
      const mockFetch = vi.fn().mockImplementation((url, init) => {
        expect(url).toBe('https://c.typesafe.ai/v1/systemone');
        expect((init.headers as Record<string, string>).Authorization).toBe(
          'Bearer apikey_c_123456',
        );
        const body = JSON.parse(init.body as string) as Record<string, unknown>;
        expect(body.model).toBe('jev-latest');
        const questions = body.questions as Record<string, Record<string, unknown>>;
        expect(questions.matched_sense.type).toBe('choice');
        expect((questions.matched_sense.criteria as Record<string, string>)['1']).toBe(
          '[计] 线程；线索',
        );
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            answers: {
              matched_sense: { type: 'choice', choice: '1', confidence: 0.9 },
            },
          }),
        });
      });
      const service = new TranslationService({
        fetchFn: mockFetch,
        configGateway: gateway,
        dictService: mockDict,
      });
      const onDecided = vi.fn();
      const result = await service.translate(
        { mode: 'word', text: 'thread', context: 'Spawn a new thread.' },
        { onDecided },
      );

      expect(onDecided).toHaveBeenCalledWith(
        expect.objectContaining({
          matchedIndex: 1,
          contextSense: '线程；线索',
          confidence: 0.9,
        }),
      );
      expect(result.mode).toBe('word');
    });

    it('场景指派校验：typesafe-systemone 不能被指派为主翻译模型，可指派为语境决策模型', async () => {
      let rejected: unknown = null;
      try {
        gateway.updateModelAssignments({
          primaryModel: { providerId: providerC.id, modelId: 'jev-latest' },
        });
      } catch (err) {
        rejected = err;
      }
      expect(rejected).toMatchObject({ code: ErrorCode.INVALID_ARGUMENT });

      const cfg = gateway.updateModelAssignments({
        judgeModel: { providerId: providerC.id, modelId: 'jev-latest' },
      });
      expect(cfg.judgeModel).toEqual({
        providerId: providerC.id,
        modelId: 'jev-latest',
      });
    });
  });

  // ---------- 连通性测试与模型拉取（双协议，providerId 或草稿） ----------

  describe('连通性测试与模型拉取（双协议）', () => {
    let dataDir: string;
    let store: ConfigStore;
    let secrets: SecretStorageService;
    let gateway: ConfigService;
    let providerA: { id: string };
    let providerC: { id: string };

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

    const mkProvider = (
      name: string,
      protocol: 'openai-compatible' | 'typesafe-systemone',
      baseUrl: string,
      models: string[],
    ) => {
      const cfg = gateway.createProvider({ name, protocol, baseUrl, models });
      return cfg.providers[cfg.providers.length - 1];
    };

    beforeEach(() => {
      dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'protocol-connect-'));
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
        adapter: fakeAdapter,
        customDir: dataDir,
      });
      gateway = new ConfigService({ store, secrets });

      providerA = mkProvider('甲', 'openai-compatible', 'https://a.example.com/v1', ['model-a']);
      gateway.setProviderApiKey({
        providerId: providerA.id,
        apiKey: 'sk-a-123456',
      });
      providerC = mkProvider('丙', 'typesafe-systemone', 'https://c.typesafe.ai', ['jev-latest']);
      gateway.setProviderApiKey({
        providerId: providerC.id,
        apiKey: 'apikey_c_123456',
      });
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

    it('providerId（openai-compatible）：chat/completions 最小 1-token ping，自动取首个模型', async () => {
      const mockFetch = vi.fn().mockImplementation((url, init) => {
        expect(url).toBe('https://a.example.com/v1/chat/completions');
        const body = JSON.parse(init.body as string) as Record<string, unknown>;
        expect(body.model).toBe('model-a');
        expect(body.messages).toEqual([{ role: 'user', content: 'ping' }]);
        expect(body.temperature).toBe(0);
        expect(body.max_tokens).toBe(1);
        expect(body.stream).toBe(false);
        expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-a-123456');
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            model: 'model-a-served',
            choices: [{ message: { content: 'x' } }],
          }),
        });
      });
      const service = new TranslationService({
        fetchFn: mockFetch,
        configGateway: gateway,
      });

      const res = await service.testConnection({ providerId: providerA.id });
      expect(res.ok).toBe(true);
      expect(res.resolvedModel).toBe('model-a-served');
    });

    it('providerId（typesafe-systemone）：GET /v1/models 用已保存密钥', async () => {
      const mockFetch = vi.fn().mockImplementation((url, init) => {
        expect(url).toBe('https://c.typesafe.ai/v1/models');
        expect((init.headers as Record<string, string>).Authorization).toBe(
          'Bearer apikey_c_123456',
        );
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ data: [] }),
        });
      });
      const service = new TranslationService({
        fetchFn: mockFetch,
        configGateway: gateway,
      });

      const res = await service.testConnection({ providerId: providerC.id });
      expect(res.ok).toBe(true);
      expect(res.resolvedModel).toBe('jev-latest');
    });

    it('providerId：仅环境变量配密钥时 testConnection 回落 env 密钥（与运行态口径一致）', async () => {
      const local = mkProvider('丁', 'openai-compatible', 'https://d.example.com/v1', ['model-d']);
      gateway.updateModelAssignments({
        primaryModel: { providerId: local.id, modelId: 'model-d' },
      });
      process.env.SNAPWORD_API_KEY = 'sk-env-d-777777';
      const mockFetch = vi.fn().mockImplementation((_url, init) => {
        expect((init.headers as Record<string, string>).Authorization).toBe(
          'Bearer sk-env-d-777777',
        );
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            model: 'model-d-served',
            choices: [{ message: { content: 'x' } }],
          }),
        });
      });
      const service = new TranslationService({
        fetchFn: mockFetch,
        configGateway: gateway,
      });

      const res = await service.testConnection({ providerId: local.id });
      expect(res.ok).toBe(true);
    });

    it('providerId：仅环境变量配密钥时 fetchProviderModels 回落 env 密钥', async () => {
      const local = mkProvider('戊', 'openai-compatible', 'https://e.example.com/v1', ['model-e']);
      gateway.updateModelAssignments({
        primaryModel: { providerId: local.id, modelId: 'model-e' },
      });
      process.env.SNAPWORD_API_KEY = 'sk-env-e-888888';
      const mockFetch = vi.fn().mockImplementation((_url, init) => {
        expect((init.headers as Record<string, string>).Authorization).toBe(
          'Bearer sk-env-e-888888',
        );
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ data: [{ id: 'model-e' }] }),
        });
      });
      const service = new TranslationService({
        fetchFn: mockFetch,
        configGateway: gateway,
      });

      const models = await service.fetchProviderModels({ providerId: local.id });
      expect(models).toEqual(['model-e']);
    });

    it('providerId（openai-compatible）：拉取模型列表 GET {baseUrl}/models，去重保序', async () => {
      const mockFetch = vi.fn().mockImplementation((url, init) => {
        expect(url).toBe('https://a.example.com/v1/models');
        expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-a-123456');
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ data: [{ id: 'x' }, { id: 'y' }, { id: 'x' }] }),
        });
      });
      const service = new TranslationService({
        fetchFn: mockFetch,
        configGateway: gateway,
      });

      const models = await service.fetchProviderModels({
        providerId: providerA.id,
      });
      expect(models).toEqual(['x', 'y']);
    });

    it('拉取模型 404：优雅报错提示手动输入，而非抛裸异常', async () => {
      const mockFetch = vi.fn().mockResolvedValue({ ok: false, status: 404 });
      const service = new TranslationService({ fetchFn: mockFetch });

      await expect(
        service.fetchProviderModels({
          protocol: 'openai-compatible',
          baseUrl: 'https://a.example.com/v1',
          apiKey: 'k',
        }),
      ).rejects.toMatchObject({
        code: ErrorCode.INTERNAL_ERROR,
        message: expect.stringContaining('404'),
      });
    });

    it('拉取模型 401：认证失败', async () => {
      const mockFetch = vi.fn().mockResolvedValue({ ok: false, status: 401 });
      const service = new TranslationService({ fetchFn: mockFetch });

      await expect(
        service.fetchProviderModels({
          protocol: 'openai-compatible',
          baseUrl: 'https://a.example.com/v1',
          apiKey: 'bad-key',
        }),
      ).rejects.toMatchObject({ code: ErrorCode.INVALID_ARGUMENT });
    });

    it('决策模型（System One）401：认证失败（与 OpenAI 适配器错误码口径一致）', async () => {
      const mockFetch = vi.fn().mockResolvedValue({ ok: false, status: 401 });
      const service = new TranslationService({ fetchFn: mockFetch });

      const res = await service.testConnection({
        protocol: 'typesafe-systemone',
        baseUrl: 'https://api.typesafe.ai',
        apiKey: 'bad-key',
        modelId: 'jev-latest',
      });
      expect(res.ok).toBe(false);
      expect(res.message).toContain('认证失败');
    });

    it('决策模型（System One）429：限流（与 OpenAI 适配器错误码口径一致）', async () => {
      const mockFetch = vi.fn().mockResolvedValue({ ok: false, status: 429 });
      const service = new TranslationService({ fetchFn: mockFetch });

      const res = await service.testConnection({
        protocol: 'typesafe-systemone',
        baseUrl: 'https://api.typesafe.ai',
        apiKey: 'ok-key',
        modelId: 'jev-latest',
      });
      expect(res.ok).toBe(false);
      expect(res.message).toContain('限流');
    });

    it('本地回环端点（Ollama）无 Key：拉取模型免鉴权直连', async () => {
      const mockFetch = vi.fn().mockImplementation((url, init) => {
        expect(url).toBe('http://127.0.0.1:11434/v1/models');
        expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ data: [{ id: 'llama3.1' }] }),
        });
      });
      const service = new TranslationService({ fetchFn: mockFetch });

      const models = await service.fetchProviderModels({
        protocol: 'openai-compatible',
        baseUrl: 'http://127.0.0.1:11434/v1',
      });
      expect(models).toEqual(['llama3.1']);
    });

    it('伪回环域名（如 localhost.evil.com）无 Key 不得免鉴权放行，真回环端口/根路径仍可放行', async () => {
      const mockFetch = vi.fn().mockImplementation(() =>
        Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ data: [{ id: 'llama3.1' }] }),
        }),
      );
      const service = new TranslationService({ fetchFn: mockFetch });

      for (const baseUrl of [
        'http://localhost.evil.com/v1',
        'http://127.0.0.1.attacker.net/v1',
        'http://127.0.0.1:8080.evil.com/v1',
      ]) {
        await expect(
          service.fetchProviderModels({ protocol: 'openai-compatible', baseUrl }),
        ).rejects.toThrow('还没有配置 API Key');
      }
      expect(mockFetch).not.toHaveBeenCalled();

      for (const baseUrl of [
        'http://localhost:11434/v1',
        'http://localhost/v1',
        'http://[::1]:8080/v1',
      ]) {
        const models = await service.fetchProviderModels({
          protocol: 'openai-compatible',
          baseUrl,
        });
        expect(models).toEqual(['llama3.1']);
      }
      expect(mockFetch).toHaveBeenCalledTimes(3);
    });
  });
});
