import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * apiBridge 契约透传测试（通道即键）：
 * 断言桥对象以通道字符串为扁平键，转发只做「正确通道 + 入参引用原样 + Result 原样返回」，
 * 推送通道订阅独立事件/粘性通道并成对释放。
 *
 * 期望键名用手写字面量（独立真源 = 线协议通道名），不复用 IPC_CHANNELS 常量，
 * 否则「键与通道错位」这类缺陷会被同源常量掩盖成恒真断言。
 */

const invoke = vi.fn();

/** 事件通道监听器登记表（createEventChannel 经 ipcRenderer.on 注册） */
const listeners = vi.hoisted(() => new Map<string, Set<(...args: unknown[]) => void>>());

vi.mock('electron', () => ({
  ipcRenderer: {
    invoke: (channel: string, payload: unknown) => invoke(channel, payload),
    on: vi.fn((channel: string, listener: (...args: unknown[]) => void) => {
      let set = listeners.get(channel);
      if (!set) {
        set = new Set();
        listeners.set(channel, set);
      }
      set.add(listener);
    }),
    removeListener: vi.fn((channel: string, listener: (...args: unknown[]) => void) => {
      listeners.get(channel)?.delete(listener);
    }),
  },
  contextBridge: { exposeInMainWorld: vi.fn() },
  webUtils: { getPathForFile: vi.fn() },
}));

vi.mock('@sentry/electron/preload', () => ({}));

/** 模拟主进程经 handleTraced 包装返回的 Result<T>（preload 不得剥壳或改写） */
const STUB_RESULT = { success: true as const, data: { providers: [] } };

interface TracedPayload {
  __trace_carrier: { traceparent: string };
  callOptions?: unknown;
  data: unknown;
}

let api: Record<string, (...args: never[]) => unknown> & {
  getPlatform: () => string;
  getPathForFile: (file: File) => string;
};

beforeAll(async () => {
  const mod = await import('../../src/index');
  api = mod.apiBridge as unknown as typeof api;
});

beforeEach(() => {
  invoke.mockReset();
  invoke.mockResolvedValue(STUB_RESULT);
});

function callBridge(key: string, ...args: unknown[]): Promise<unknown> {
  const fn = api[key] as (...a: unknown[]) => Promise<unknown>;
  return fn(...args);
}

function lastInvocation(): { channel: string; payload: TracedPayload } {
  const call = invoke.mock.calls.at(-1);
  if (!call) {
    throw new Error('ipcRenderer.invoke 未被调用');
  }
  return { channel: call[0] as string, payload: call[1] as TracedPayload };
}

/** 模拟主进程 push 事件（preload 不得改写载荷） */
function emitPush(channel: string, data: unknown) {
  for (const listener of [...(listeners.get(channel) ?? [])]) {
    listener({}, data);
  }
}

describe('apiBridge 扁平通道键形状', () => {
  it('键集合恰为 80 个通道常量 + 2 个同步本地桥，无嵌套域对象', () => {
    const keys = Object.keys(api);
    expect(keys).toHaveLength(82);
    expect(keys).toContain('getPlatform');
    expect(keys).toContain('getPathForFile');
    expect('system' in api).toBe(false);
    expect('config' in api).toBe(false);
    expect('modelProvider' in api).toBe(false);
    expect('pageTranslationHistory' in api).toBe(false);
    expect('deepLink' in api).toBe(false);
    expect(api.getPlatform()).toBe(process.platform);
  });

  it('modelProvider 六通道键各自指向唯一线协议通道且入参引用原样透传', async () => {
    const cases: Array<[string, unknown]> = [
      [
        'config:provider:create',
        {
          name: 'OpenRouter',
          protocol: 'openai-compatible',
          baseUrl: 'https://openrouter.ai/api/v1',
          models: ['qwen/qwen3-8b'],
        },
      ],
      [
        'config:provider:update',
        {
          id: 'provider-1',
          name: '中转站',
          protocol: 'openai-compatible',
          baseUrl: 'https://relay.example.com/v1',
          models: ['gpt-4.1-mini'],
        },
      ],
      ['config:provider:delete', { providerId: 'provider-1' }],
      ['config:provider:set-api-key', { providerId: 'provider-1', apiKey: 'sk-xxx' }],
      [
        'config:update-model-assignments',
        { primaryModel: { providerId: 'provider-1', modelId: 'gpt-4.1-mini' }, judgeModel: null },
      ],
      ['config:fetch-models', { providerId: 'provider-1' }],
    ];

    for (const [key, input] of cases) {
      invoke.mockClear();
      const result = await callBridge(key, input);

      expect(invoke).toHaveBeenCalledTimes(1);
      const { channel, payload } = lastInvocation();
      expect(channel).toBe(key);
      // 引用相等：preload 不克隆、不剥离、不改写任何字段
      expect(payload.data).toBe(input);
      expect(Object.keys(payload).sort()).toEqual(['__trace_carrier', 'callOptions', 'data']);
      expect(result).toBe(STUB_RESULT);
    }
  });

  it('fetchModels 草稿入参（未保存服务商）同样原样透传', async () => {
    const input = { protocol: 'openai-compatible', baseUrl: 'http://127.0.0.1:11434/v1' };
    await callBridge('config:fetch-models', input);
    expect(lastInvocation().payload.data).toBe(input);
  });
});

describe('apiBridge invoke 参数封装与真实 schema 对齐', () => {
  it('config:test-connection 联合入参原样透传', async () => {
    const input = {
      protocol: 'openai-compatible',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-draft',
      modelId: 'gpt-4.1-mini',
    };
    const result = await callBridge('config:test-connection', input);
    const { channel, payload } = lastInvocation();
    expect(channel).toBe('config:test-connection');
    expect(payload.data).toBe(input);
    expect(result).toBe(STUB_RESULT);
  });

  it('三个原包装参数通道改由调用方直接传 Zod schema 对象，preload 零加工转发', async () => {
    const pin = { pin: true };
    await callBridge('card:pin-toggle', pin);
    expect(lastInvocation().channel).toBe('card:pin-toggle');
    expect(lastInvocation().payload.data).toBe(pin);

    const copy = { text: 'hello' };
    await callBridge('card:copy-text', copy);
    expect(lastInvocation().channel).toBe('card:copy-text');
    expect(lastInvocation().payload.data).toBe(copy);

    const byWord = { word: 'hello' };
    await callBridge('vocabulary:get-by-word', byWord);
    expect(lastInvocation().channel).toBe('vocabulary:get-by-word');
    expect(lastInvocation().payload.data).toBe(byWord);
  });

  it('translation:translate 携带 modelOverride 的入参原样透传', async () => {
    const input = {
      mode: 'sentence' as const,
      text: 'The quick brown fox.',
      modelOverride: { providerId: 'provider-2', modelId: 'gpt-4.1' },
    };
    const result = await callBridge('translation:translate', input);
    const { channel, payload } = lastInvocation();
    expect(channel).toBe('translation:translate');
    expect(payload.data).toBe(input);
    expect(result).toBe(STUB_RESULT);
  });

  it('card:read-clipboard 无入参调用载荷为 undefined 且 Result 原样透传', async () => {
    const result = await callBridge('card:read-clipboard');
    expect(invoke).toHaveBeenCalledTimes(1);
    const { channel, payload } = lastInvocation();
    expect(channel).toBe('card:read-clipboard');
    expect(payload.data).toBeUndefined();
    expect(result).toBe(STUB_RESULT);
  });

  it('page-translation-history 只暴露 list 与 open-source 两条只读通道', async () => {
    const input = { limit: 20, offset: 0 };
    await callBridge('page-translation-history:list', input);
    expect(lastInvocation().channel).toBe('page-translation-history:list');
    expect(lastInvocation().payload.data).toBe(input);

    await callBridge('page-translation-history:list');
    expect(lastInvocation().payload.data).toBeUndefined();

    const url = 'https://example.com/article';
    await callBridge('page-translation-history:open-source', url);
    expect(lastInvocation().channel).toBe('page-translation-history:open-source');
    expect(lastInvocation().payload.data).toBe(url);
  });
});

describe('apiBridge 事件通道订阅（保留 invoke 与事件通道拆分）', () => {
  it('translation:event:aborted 原样透传 requestId + reason 且取消即释放', () => {
    const received: Array<{ requestId: string; reason: string }> = [];
    const subscriber = api['translation:event:aborted'] as unknown as (
      cb: (event: { requestId: string; reason: string }) => void,
    ) => () => void;
    const unsubscribe = subscriber((event) => received.push(event));

    emitPush('translation:event:aborted', { requestId: 'req-7', reason: 'superseded' });
    expect(received).toEqual([{ requestId: 'req-7', reason: 'superseded' }]);

    unsubscribe();
    expect(listeners.get('translation:event:aborted')?.size ?? 0).toBe(0);
  });

  it('不监听同名的请求侧通道 translation:abort', () => {
    const subscriber = api['translation:event:aborted'] as unknown as (
      cb: () => void,
    ) => () => void;
    const unsubscribe = subscriber(() => {});
    expect(listeners.get('translation:abort')?.size ?? 0).toBe(0);
    unsubscribe();
  });

  it('card:event:open-in-home 与 invoke 通道 card:open-in-home 严格分离', async () => {
    const received: Array<{ text?: string }> = [];
    const subscriber = api['card:event:open-in-home'] as unknown as (
      cb: (data: { text?: string }) => void,
    ) => () => void;
    const unsubscribe = subscriber((data) => received.push(data));

    emitPush('card:open-in-home', { text: 'invoke-channel' });
    emitPush('card:event:open-in-home', { text: 'event-channel' });
    expect(received).toEqual([{ text: 'event-channel' }]);

    unsubscribe();
    expect(listeners.get('card:event:open-in-home')?.size ?? 0).toBe(0);
  });

  it('config:event:changed 为粘性通道：重放缓存给迟到的订阅者', async () => {
    emitPush('config:event:changed', { language: 'en-US-sticky-test' });
    const subscriber = api['config:event:changed'] as unknown as (
      cb: (data: { language: string }) => void,
    ) => () => void;
    const received: string[] = [];
    const unsubscribe = subscriber((cfg) => received.push(cfg.language));
    await Promise.resolve();
    expect(received).toEqual(['en-US-sticky-test']);
    unsubscribe();
  });
});

describe('apiBridge[deep-link:action]（自定义协议深链粘性通道，#155 / ADR-0019 / ADR-0005）', () => {
  it('以扁平键 deep-link:action 暴露粘性订阅器，支持迟到订阅微任务重放与解绑', async () => {
    expect(typeof api['deep-link:action']).toBe('function');

    const action = { type: 'translate' as const, text: 'hello snapword' };
    // createStickyChannel 在模块加载时即通过 ipcRenderer.on('deep-link:action', ...) 注册；
    // 清空监听器登记表后重载模块，验证真实通道注册行为（不依赖嵌套 deepLink 属性）。
    listeners.clear();
    vi.resetModules();
    const { apiBridge: reloadedApi } = await import('../../src/index');
    expect(listeners.get('deep-link:action')?.size).toBe(1);
    expect(reloadedApi).not.toHaveProperty('deepLink');

    // 模拟主进程在渲染层挂载前提前发出深链事件
    emitPush('deep-link:action', action);

    const received: unknown[] = [];
    const subscribe = reloadedApi['deep-link:action'] as unknown as (
      cb: (payload: unknown) => void,
    ) => () => void;
    const unsubscribe = subscribe((payload) => {
      received.push(payload);
    });
    expect(invoke).not.toHaveBeenCalled();

    // 尚未经历微任务周期时未投递
    expect(received).toEqual([]);
    await new Promise<void>((resolve) => queueMicrotask(() => resolve()));
    expect(received).toEqual([action]);

    // 实时推送同样可达
    const nextAction = { type: 'settings' as const, section: 'models' as const };
    emitPush('deep-link:action', nextAction);
    expect(received).toEqual([action, nextAction]);

    // 解绑后不再接收新事件
    unsubscribe();
    emitPush('deep-link:action', { type: 'vocabulary' as const });
    expect(received).toEqual([action, nextAction]);
  });
});
