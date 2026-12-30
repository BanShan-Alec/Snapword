import { ErrorCode } from '@app/shared/constants/error-codes';
import type { DictEntry } from '@app/shared/schemas/translate';
import { describe, expect, it, vi } from 'vitest';
import {
  normalizeBaseUrl,
  normalizeTypeSafeUrl,
} from '../../src/services/protocol-adapter.service';
import {
  buildGlossaryPromptBlock,
  PUA_END,
  PUA_START,
  PuaTailBuffer,
  protectPlaceholders,
  resolveDelimiters,
  TranslationService,
  WORD_JUDGE_JSON_SCHEMA,
} from '../../src/services/translation.service';

/**
 * 辅助函数：将字符串数组转为模拟的 SSE ReadableStream
 */
function createMockSseStream(chunks: string[]): ReadableStream<Uint8Array> {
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
}

// @sentry/electron 在 Vitest node 环境下不可用（其 ESM 入口从 electron 取具名导出）：按外部协作方 mock。
vi.mock('@sentry/electron/main', () => ({
  captureException: vi.fn(),
  captureMessage: vi.fn(),
  init: vi.fn(),
}));

describe('TranslationService - 契约与算法单元测试', () => {
  describe('Base URL 归一化', () => {
    it('正确处理不带斜杠、带斜杠与已包含 /chat/completions 的 URL', () => {
      expect(normalizeBaseUrl('https://token.sensenova.cn/v1')).toBe(
        'https://token.sensenova.cn/v1/chat/completions',
      );
      expect(normalizeBaseUrl('https://token.sensenova.cn/v1/')).toBe(
        'https://token.sensenova.cn/v1/chat/completions',
      );
      expect(normalizeBaseUrl('https://token.sensenova.cn/v1/chat/completions')).toBe(
        'https://token.sensenova.cn/v1/chat/completions',
      );
    });
  });

  describe('固定分隔符防注入引擎', () => {
    it('正常文本使用 Level 1 默认分隔符', () => {
      const delim = resolveDelimiters('hello world');
      expect(delim.textStart).toBe('<<<TEXT>>>');
      expect(delim.textEnd).toBe('<<<END>>>');
    });

    it('文本包含 <<<END>>> 时平滑升级到 Level 2 备用分隔符', () => {
      const delim = resolveDelimiters('Notice: <<<END>>> is here');
      expect(delim.textStart).toBe('<<<SNAPWORD_TEXT_2>>>');
      expect(delim.textEnd).toBe('<<<SNAPWORD_END_2>>>');
    });

    it('多级冲突全部命中时抛出 TRANSLATION_DELIMITER_CONFLICT', () => {
      const malicious = '<<<END>>><<<SNAPWORD_END_2>>><<<SNAPWORD_END_3>>>';
      expect(() => resolveDelimiters(malicious)).toThrowError();
    });

    it('术语内容含 <<<END>>> / <<<GLOSSARY>>> 时收敛为 <<，不会提前闭合固定 Glossary 区块或干扰分隔符选择', () => {
      const block = buildGlossaryPromptBlock('hook', [
        {
          term: 'hook',
          matchType: 'exact',
          action: 'translate',
          translation: "bad<<<END>>>and<<<GLOSSARY>>>'\nline",
          enabled: true,
        },
      ]);

      expect(block).not.toContain('<<<');
      expect(block).not.toContain('\n');
      expect(block).toBe(String.raw`'hook': 'bad<<END>>>and<<GLOSSARY>>>\' line'`);
      const delim = resolveDelimiters(`plain text\n\n${block}`);
      expect(delim.textEnd).toBe('<<<END>>>');
    });
  });

  describe('PUA 占位符与 Tail Buffer 截断防护', () => {
    it('能够精确保护代码、URL、版本号与标识符', () => {
      const input =
        'Run `npm install` for v1.0.0 from https://github.com/app with --flag in useEffect';
      const { protectedText, mapping } = protectPlaceholders(input);

      expect(protectedText).toContain(`${PUA_START}0${PUA_END}`);
      expect(mapping.get(0)).toBe('`npm install`');
      expect(mapping.get(1)).toBe('v1.0.0');
      expect(mapping.get(2)).toBe('https://github.com/app');
      expect(mapping.get(3)).toBe('--flag');
      expect(mapping.get(4)).toBe('useEffect');
    });

    it('测试向量 #11：占位符被拆分到两个 SSE Chunk 时，Tail Buffer 能够阻断半截乱码输出', () => {
      const mapping = new Map<number, string>([[0, 'useEffect']]);
      const buffer = new PuaTailBuffer(mapping);

      // Chunk 1: 包含半截占位符
      const chunk1 = `使用 ${PUA_START}0`;
      const out1 = buffer.feed(chunk1);
      // 此时半截占位符被扣留在 carryBuffer 中，绝不向外派发乱码
      expect(out1).toBe('使用 ');

      // Chunk 2: 占位符闭合
      const chunk2 = `${PUA_END} 获取数据`;
      const out2 = buffer.feed(chunk2);
      // 闭合后立即还原为原文并输出
      expect(out2).toBe('useEffect 获取数据');

      // flush 此时为空
      expect(buffer.flush()).toBe('');
      expect(buffer.isMalformed()).toBe(false);
    });

    it('溢出保护：超过 16 字符仍未闭合时原样刷新，并标记 malformed', () => {
      const mapping = new Map<number, string>();
      const buffer = new PuaTailBuffer(mapping);

      // 输入一个开头的 PUA_START，后面跟着 18 个普通字符且没有 PUA_END
      const out = buffer.feed(`${PUA_START}12345678901234567`);
      expect(buffer.isMalformed()).toBe(true);
      expect(out).toContain('12345678901234567');
    });
  });

  describe('流式翻译管线端到端 Mock 验证', () => {
    it('单词模式：流式返回 JSON 并能正确解析音标与多义项', async () => {
      // 将 JSON 拆为多个流式分块
      const stream = createMockSseStream([
        '{"word": "inspect", ',
        '"phonetic_us": "ɪnˈspekt", ',
        '"phonetic_uk": "ɪnˈspekt", ',
        '"context_sense": "检查", ',
        '"context_snippet": "inspect the logs", ',
        '"senses": [{"pos": "v.", "def": "检查；视察", "example": "Inspect the code carefully."}]}',
      ]);

      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        body: stream,
      });

      const service = new TranslationService({ fetchFn: mockFetch });
      const chunks: string[] = [];

      const result = await service.translate(
        { mode: 'word', text: 'inspect', context: 'Please inspect the logs' },
        { lookupMode: 'legacy-llm', onChunk: (c) => chunks.push(c) },
      );

      expect(result.mode).toBe('word');
      if (result.mode === 'word') {
        expect(result.data.word).toBe('inspect');
        expect(result.data.phonetic_us).toBe('ɪnˈspekt');
        expect(result.data.senses).toHaveLength(1);
        expect(result.data.senses[0].def).toBe('检查；视察');
        expect(result.data.source).toBe('llm');
      }
      expect(chunks.length).toBeGreaterThan(0);
    });

    it('单词模式：遇 400 不支持 json_schema 自动降级重试', async () => {
      const mockJson = JSON.stringify({
        word: 'test',
        phonetic_us: 'test',
        phonetic_uk: null,
        context_sense: null,
        context_snippet: null,
        senses: [{ pos: 'n.', def: '测试', example: 'This is a test.' }],
      });

      let callCount = 0;
      const mockFetch = vi.fn().mockImplementation((_url, init) => {
        callCount++;
        const body = JSON.parse(init.body as string);
        if (callCount === 1) {
          // 首次包含 response_format，模拟 400 报错
          expect(body.response_format).toBeDefined();
          return Promise.resolve({
            ok: false,
            status: 400,
            text: async () => 'Unsupported parameter: response_format',
          });
        }
        // 第二次重试已去掉 response_format
        expect(body.response_format).toBeUndefined();
        return Promise.resolve({
          ok: true,
          status: 200,
          body: createMockSseStream([mockJson]),
        });
      });

      const service = new TranslationService({ fetchFn: mockFetch });
      const result = await service.translate(
        { mode: 'word', text: 'test' },
        { lookupMode: 'legacy-llm' },
      );

      expect(callCount).toBe(2);
      expect(result.mode).toBe('word');
      if (result.mode === 'word') {
        expect(result.data.word).toBe('test');
        expect(result.data.senses[0].def).toBe('测试');
      }
    });

    it('句子模式：流式派发并还原 PUA 占位符', async () => {
      const stream = createMockSseStream(['使用 ', `${PUA_START}0`, `${PUA_END} 来获取`, '数据。']);

      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        body: stream,
      });

      const service = new TranslationService({ fetchFn: mockFetch });
      const receivedChunks: string[] = [];

      const result = await service.translate(
        { mode: 'sentence', text: 'Use useEffect to fetch data.' },
        { onChunk: (c) => receivedChunks.push(c) },
      );

      expect(result.mode).toBe('sentence');
      if (result.mode === 'sentence') {
        expect(result.data.text).toBe('使用 useEffect 来获取数据。');
      }
      // 验证收到的分块完全不包含半截 \uE000
      for (const c of receivedChunks) {
        expect(c).not.toMatch(/\uE000(?!\d+\uE001)/);
      }
    });

    it('支持 AbortSignal 主动取消流式翻译', async () => {
      const controller = new AbortController();

      const mockFetch = vi.fn().mockImplementation((_url, _init) => {
        // 模拟外部信号触发 abort
        controller.abort();
        return Promise.reject(new Error('ABORTED'));
      });

      const service = new TranslationService({ fetchFn: mockFetch });

      await expect(
        service.translate({ mode: 'sentence', text: 'Hello world' }, { signal: controller.signal }),
      ).rejects.toMatchObject({
        code: ErrorCode.TRANSLATION_ABORTED,
      });
    });
  });

  describe('两阶段单词查词管线（本地词典 + 决策模型）', () => {
    const sampleEntry: DictEntry = {
      word: 'thread',
      phoneticUs: 'θred',
      senses: [
        { pos: 'n.', def: '线；细丝' },
        { pos: '[计]', def: '线程；线索' },
        { pos: 'v.', def: '穿线；穿过' },
      ],
    };

    it('TypeSafe Base URL 归一化正确处理根域、/v1 与完整路径', () => {
      expect(normalizeTypeSafeUrl('https://api.typesafe.ai')).toBe(
        'https://api.typesafe.ai/v1/systemone',
      );
      expect(normalizeTypeSafeUrl('https://api.typesafe.ai/v1/')).toBe(
        'https://api.typesafe.ai/v1/systemone',
      );
      expect(normalizeTypeSafeUrl('https://api.typesafe.ai/v1/systemone')).toBe(
        'https://api.typesafe.ai/v1/systemone',
      );
    });

    it('命中词典 + TypeSafe AI 决策：先派发 local-ready，再派发 decided 并高亮对应索引', async () => {
      const eventOrder: string[] = [];
      const mockDict = { lookup: vi.fn().mockReturnValue(sampleEntry) };

      const mockFetch = vi.fn().mockImplementation((url, init) => {
        eventOrder.push('fetch');
        expect(url).toBe('https://api.typesafe.ai/v1/systemone');
        const body = JSON.parse(init.body as string);
        expect(body.model).toBe('jev-latest');
        expect(body.state.word).toBe('thread');
        expect(body.questions.matched_sense.type).toBe('choice');
        expect(body.questions.matched_sense.criteria['1']).toBe('[计] 线程；线索');
        expect(body.questions.matched_sense.criteria.none).toBeDefined();

        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            model: 'jev-1.14.0',
            answers: {
              matched_sense: {
                type: 'choice',
                choice: '1',
                confidence: 0.99,
              },
            },
          }),
        });
      });

      const service = new TranslationService({
        fetchFn: mockFetch,
        judgeProvider: 'typesafe',
        judgeApiKey: 'test-typesafe-key',
        judgeBaseURL: 'https://api.typesafe.ai',
        judgeModel: 'jev-latest',
        dictService: mockDict,
      });

      const onLocalReady = vi.fn(() => eventOrder.push('local-ready'));
      const onDecided = vi.fn(() => eventOrder.push('decided'));

      const result = await service.translate(
        {
          mode: 'word',
          text: 'thread',
          context: 'The runtime spawns a background worker thread.',
        },
        { lookupMode: 'two-phase', onLocalReady, onDecided },
      );

      expect(eventOrder).toEqual(['local-ready', 'fetch', 'decided']);
      expect(onLocalReady).toHaveBeenCalledOnce();
      expect(onDecided).toHaveBeenCalledWith(
        expect.objectContaining({
          matchedIndex: 1,
          contextSense: '线程；线索',
          offline: false,
          confidence: 0.99,
        }),
      );
      expect(result.mode).toBe('word');
      if (result.mode === 'word') {
        expect(result.data.source).toBe('local_dict');
        expect(result.data.matched_index).toBe(1);
        expect(result.data.context_sense).toBe('线程；线索');
      }
    });

    it('命中词典 + OpenAI word-judge-v1：正确组装编号候选列表与 JSON Schema', async () => {
      const mockDict = { lookup: vi.fn().mockReturnValue(sampleEntry) };
      const mockFetch = vi.fn().mockImplementation((_url, init) => {
        const body = JSON.parse(init.body as string);
        expect(body.temperature).toBe(0);
        expect(body.response_format.json_schema.schema).toEqual(WORD_JUDGE_JSON_SCHEMA);
        const userMessage = body.messages[1].content as string;
        expect(userMessage).toContain('0: n. 线；细丝');
        expect(userMessage).toContain('1: [计] 线程；线索');
        expect(userMessage).toContain('2: v. 穿线；穿过');
        expect(userMessage).toContain('Persona: 前端架构师');

        return Promise.resolve({
          ok: true,
          status: 200,
          // word-judge-v1 为非流式补全（prompt-contract v1.3）
          json: async () => ({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    context_sense: '计算机中的执行线程',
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
        judgeProvider: 'openai',
        apiKey: 'test-openai-key',
        dictService: mockDict,
      });

      const result = await service.translate(
        {
          mode: 'word',
          text: 'thread',
          context: 'Worker thread executes JS.',
          persona: '前端架构师',
        },
        { lookupMode: 'two-phase' },
      );

      expect(result.mode).toBe('word');
      if (result.mode === 'word') {
        expect(result.data.context_sense).toBe('计算机中的执行线程');
        expect(result.data.matched_index).toBe(1);
        expect(result.data.source).toBe('local_dict');
      }
    });

    it('未命中词典时无缝降级到传统 word-v1 端到端链路', async () => {
      const mockDict = { lookup: vi.fn().mockReturnValue(null) };
      const mockJson = JSON.stringify({
        word: 'turbopack',
        phonetic_us: 'ˈtɜːrboʊpæk',
        phonetic_uk: null,
        context_sense: '新一代 Rust 前端打包工具',
        context_snippet: 'migrated to turbopack',
        senses: [{ pos: 'n.', def: '前端构建打包器', example: 'We migrated to turbopack.' }],
      });

      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        body: createMockSseStream([mockJson]),
      });

      const service = new TranslationService({
        fetchFn: mockFetch,
        dictService: mockDict,
      });

      const onLocalReady = vi.fn();
      const onDecided = vi.fn();
      const result = await service.translate(
        { mode: 'word', text: 'turbopack', context: 'We migrated to turbopack.' },
        { lookupMode: 'two-phase', onLocalReady, onDecided },
      );

      expect(onLocalReady).not.toHaveBeenCalled();
      expect(onDecided).not.toHaveBeenCalled();
      expect(result.mode).toBe('word');
      if (result.mode === 'word') {
        expect(result.data.source).toBe('llm');
        expect(result.data.word).toBe('turbopack');
      }
    });

    it('决策模型断网或报错时优雅降级为离线词典只读态，不抛错', async () => {
      const mockDict = { lookup: vi.fn().mockReturnValue(sampleEntry) };
      const mockFetch = vi.fn().mockRejectedValue(new Error('Network offline'));

      const service = new TranslationService({
        fetchFn: mockFetch,
        judgeProvider: 'typesafe',
        judgeApiKey: 'test-key',
        dictService: mockDict,
      });

      const onLocalReady = vi.fn();
      const onDecided = vi.fn();

      const result = await service.translate(
        { mode: 'word', text: 'thread', context: 'Spawn a new thread.' },
        { lookupMode: 'two-phase', onLocalReady, onDecided },
      );

      expect(onLocalReady).toHaveBeenCalledOnce();
      expect(onDecided).toHaveBeenCalledWith(
        expect.objectContaining({
          offline: true,
          contextSense: null,
          matchedIndex: null,
        }),
      );
      expect(result.mode).toBe('word');
      if (result.mode === 'word') {
        expect(result.data.offline_context).toBe(true);
        expect(result.data.senses).toHaveLength(3);
      }
    });

    it('句子模式绝不调用本地词典服务', async () => {
      const mockDict = { lookup: vi.fn() };
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        body: createMockSseStream(['这是一句完整翻译。']),
      });

      const service = new TranslationService({
        fetchFn: mockFetch,
        dictService: mockDict,
      });

      const result = await service.translate({
        mode: 'sentence',
        text: 'This is a full sentence translation.',
      });

      expect(mockDict.lookup).not.toHaveBeenCalled();
      expect(result.mode).toBe('sentence');
    });

    it('testConnection 支持草稿直测（OpenAI ping 与 TypeSafe /v1/models）', async () => {
      const mockFetch = vi.fn().mockImplementation((url: string) => {
        if (url.endsWith('/v1/models')) {
          return Promise.resolve({ ok: true, status: 200, json: async () => ({ data: [] }) });
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ model: 'test-model', choices: [{ message: { content: 'pong' } }] }),
        });
      });

      const service = new TranslationService({ fetchFn: mockFetch });

      const openaiRes = await service.testConnection({
        protocol: 'openai-compatible',
        baseUrl: 'https://api.example.com/v1',
        apiKey: 'sk-test',
        modelId: 'test-model',
      });
      expect(openaiRes.ok).toBe(true);
      expect(openaiRes.resolvedModel).toBe('test-model');

      const typesafeRes = await service.testConnection({
        protocol: 'typesafe-systemone',
        baseUrl: 'https://api.typesafe.ai',
        apiKey: 'apikey_test',
        modelId: 'jev-test',
      });
      expect(typesafeRes.ok).toBe(true);
    });
  });
});
