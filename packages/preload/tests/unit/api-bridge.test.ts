import type { ElectronApi } from '@app/shared/types/api';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * apiBridge 契约透传测试（ADR-0013 / 工单 #66）：
 * 断言 modelProvider 六方法与 testConnection / translate 桥接只做「透明转发」——
 * 正确通道 + 入参引用原样（零解析、零剥离、零业务逻辑）+ Result 原样返回。
 *
 * 期望通道名用手写字面量（独立真源 = 工单 #66 正文），不复用 IPC_CHANNELS 常量，
 * 否则「桥接映射错通道」这类缺陷会被同源常量掩盖成恒真断言。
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

let api: ElectronApi;
/** 模块求值期由 createStickyChannel 注册的常驻底层监听器快照（不随 beforeEach 清空） */
const stickyChannelsSnapshot = new Map<string, Set<(...args: unknown[]) => void>>();

beforeAll(async () => {
  ({ apiBridge: api } = await import('../../src/index'));
  for (const [channel, set] of listeners.entries()) {
    stickyChannelsSnapshot.set(channel, new Set(set));
  }
});

beforeEach(() => {
  invoke.mockReset();
  invoke.mockResolvedValue(STUB_RESULT);
  listeners.clear();
  for (const [channel, set] of stickyChannelsSnapshot.entries()) {
    listeners.set(channel, new Set(set));
  }
});

function lastInvocation(): { channel: string; payload: TracedPayload } {
  const call = invoke.mock.calls.at(-1);
  if (!call) {
    throw new Error('ipcRenderer.invoke 未被调用');
  }
  return { channel: call[0] as string, payload: call[1] as TracedPayload };
}

/** 模拟主进程 push 事件（preload 不得改写载荷） */
function emitPush(channel: string, data: unknown) {
  for (const listener of listeners.get(channel) ?? []) {
    listener({}, data);
  }
}

describe('apiBridge.modelProvider（服务商池与场景指派桥接）', () => {
  it.each([
    [
      'create',
      {
        name: 'OpenRouter',
        protocol: 'openai-compatible',
        baseUrl: 'https://openrouter.ai/api/v1',
        models: ['qwen/qwen3-8b'],
      },
      'config:provider:create',
    ],
    [
      'update',
      {
        id: 'provider-1',
        name: '中转站',
        protocol: 'openai-compatible',
        baseUrl: 'https://relay.example.com/v1',
        models: ['gpt-4.1-mini'],
      },
      'config:provider:update',
    ],
    ['delete', { providerId: 'provider-1' }, 'config:provider:delete'],
    ['setApiKey', { providerId: 'provider-1', apiKey: 'sk-xxx' }, 'config:provider:set-api-key'],
    [
      'updateModelAssignments',
      {
        primaryModel: { providerId: 'provider-1', modelId: 'gpt-4.1-mini' },
        judgeModel: null,
      },
      'config:update-model-assignments',
    ],
    ['fetchModels', { providerId: 'provider-1' }, 'config:fetch-models'],
  ])('%s：转发到正确通道且入参零加工', async (method, input, expectedChannel) => {
    const result = await (api.modelProvider as Record<string, (input: unknown) => unknown>)[method](
      input,
    );

    expect(invoke).toHaveBeenCalledTimes(1);
    const { channel, payload } = lastInvocation();
    expect(channel).toBe(expectedChannel);
    // 引用相等：preload 不克隆、不剥离、不改写任何字段
    expect(payload.data).toBe(input);
    // 载体结构固定：除 invokeTraced 的追踪三键外无附加字段（无求值期缓存、无旁路 IPC）
    expect(Object.keys(payload).sort()).toEqual(['__trace_carrier', 'callOptions', 'data']);
    // Result<T> 原样透传，不剥壳
    expect(result).toBe(STUB_RESULT);
  });

  it('fetchModels 草稿入参（未保存服务商）同样原样透传', async () => {
    const input = {
      protocol: 'openai-compatible',
      baseUrl: 'http://127.0.0.1:11434/v1',
    };

    await api.modelProvider.fetchModels(input);

    const { channel, payload } = lastInvocation();
    expect(channel).toBe('config:fetch-models');
    expect(payload.data).toBe(input);
  });

  it('域形状与契约一一对应：恰为六个方法，无额外暴露', () => {
    expect(Object.keys(api.modelProvider).sort()).toEqual([
      'create',
      'delete',
      'fetchModels',
      'setApiKey',
      'update',
      'updateModelAssignments',
    ]);
  });
});

describe('apiBridge.config.testConnection（连通性测试联合入参透传）', () => {
  it('新版面向服务商的草稿入参原样透传', async () => {
    const input = {
      protocol: 'openai-compatible',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-draft',
      modelId: 'gpt-4.1-mini',
    };

    const result = await api.config.testConnection(input);

    const { channel, payload } = lastInvocation();
    expect(channel).toBe('config:test-connection');
    expect(payload.data).toBe(input);
    expect(result).toBe(STUB_RESULT);
  });

  it('按 providerId 测试已保存服务商的入参原样透传', async () => {
    const input = { providerId: 'provider-1' };

    await api.config.testConnection(input);

    const { channel, payload } = lastInvocation();
    expect(channel).toBe('config:test-connection');
    expect(payload.data).toBe(input);
  });
});

describe('apiBridge.translation.translate（modelOverride 透传）', () => {
  it('携带 modelOverride 的翻译入参原样透传，不解析不剥离', async () => {
    const input = {
      mode: 'sentence' as const,
      text: 'The quick brown fox.',
      modelOverride: { providerId: 'provider-2', modelId: 'gpt-4.1' },
    };

    const result = await api.translation.translate(input);

    const { channel, payload } = lastInvocation();
    expect(channel).toBe('translation:translate');
    expect(payload.data).toBe(input);
    expect((payload.data as typeof input).modelOverride).toEqual({
      providerId: 'provider-2',
      modelId: 'gpt-4.1',
    });
    expect(result).toBe(STUB_RESULT);
  });
});

describe('apiBridge.card.readClipboard（剪贴板兜底单次读取，spec #93）', () => {
  it('转发到 card:read-clipboard，无入参载荷且 Result 原样透传', async () => {
    const result = await api.card.readClipboard();

    expect(invoke).toHaveBeenCalledTimes(1);
    const { channel, payload } = lastInvocation();
    expect(channel).toBe('card:read-clipboard');
    expect(payload.data).toBeUndefined();
    expect(Object.keys(payload).sort()).toEqual(['__trace_carrier', 'callOptions', 'data']);
    expect(result).toBe(STUB_RESULT);
  });
});

describe('apiBridge.translation.onAborted（一停全停广播，spec #93）', () => {
  it('订阅 translation:event:aborted 并原样透传 requestId + reason', () => {
    const received: Array<{ requestId: string; reason: string }> = [];
    const unsubscribe = api.translation.onAborted((event) => {
      received.push(event);
    });

    emitPush('translation:event:aborted', { requestId: 'req-7', reason: 'superseded' });

    expect(received).toEqual([{ requestId: 'req-7', reason: 'superseded' }]);

    unsubscribe();
    expect(listeners.get('translation:event:aborted')?.size ?? 0).toBe(0);
  });

  it('不监听同名的请求侧通道 translation:abort（避免停止操作被误当广播）', () => {
    const unsubscribe = api.translation.onAborted(() => {});
    expect(listeners.get('translation:abort')?.size ?? 0).toBe(0);
    unsubscribe();
  });
});

describe('apiBridge.localModel（端侧模型下载与管理桥接，#108）', () => {
  it('list 转发到 local-model:list，无入参载荷且 Result 原样透传', async () => {
    const result = await api.localModel.list();

    expect(invoke).toHaveBeenCalledTimes(1);
    const { channel, payload } = lastInvocation();
    expect(channel).toBe('local-model:list');
    expect(payload.data).toBeUndefined();
    expect(Object.keys(payload).sort()).toEqual(['__trace_carrier', 'callOptions', 'data']);
    expect(result).toBe(STUB_RESULT);
  });

  it.each([
    ['download', { modelId: 'qwen3.5-2b' }, 'local-model:download'],
    ['cancel', { modelId: 'qwen3.5-2b' }, 'local-model:cancel'],
    ['delete', { modelId: 'qwen3.5-4b' }, 'local-model:delete'],
  ])('%s：转发到正确通道且入参零加工', async (method, input, expectedChannel) => {
    const result = await (api.localModel as Record<string, (input: unknown) => unknown>)[method](
      input,
    );

    expect(invoke).toHaveBeenCalledTimes(1);
    const { channel, payload } = lastInvocation();
    expect(channel).toBe(expectedChannel);
    expect(payload.data).toBe(input);
    expect(Object.keys(payload).sort()).toEqual(['__trace_carrier', 'callOptions', 'data']);
    expect(result).toBe(STUB_RESULT);
  });

  it('onProgress 订阅 local-model:event:progress 并成对释放监听', () => {
    const received: unknown[] = [];
    const unsubscribe = api.localModel.onProgress((event) => {
      received.push(event);
    });

    const sample = {
      modelId: 'qwen3.5-2b',
      phase: 'downloading',
      source: 'primary',
      percent: 50,
      transferredBytes: 512,
      totalBytes: 1024,
      bytesPerSecond: 128,
    };
    emitPush('local-model:event:progress', sample);

    expect(received).toEqual([sample]);

    unsubscribe();
    expect(listeners.get('local-model:event:progress')?.size ?? 0).toBe(0);
  });

  it('getRuntimeStatus 转发到 local-model:get-runtime-status，无入参载荷且 Result 原样透传', async () => {
    const result = await api.localModel.getRuntimeStatus();

    expect(invoke).toHaveBeenCalledTimes(1);
    const { channel, payload } = lastInvocation();
    expect(channel).toBe('local-model:get-runtime-status');
    expect(payload.data).toBeUndefined();
    expect(Object.keys(payload).sort()).toEqual(['__trace_carrier', 'callOptions', 'data']);
    expect(result).toBe(STUB_RESULT);
  });

  it('releaseRuntime 转发到 local-model:release-runtime，无入参载荷且 Result 原样透传', async () => {
    const result = await api.localModel.releaseRuntime();

    expect(invoke).toHaveBeenCalledTimes(1);
    const { channel, payload } = lastInvocation();
    expect(channel).toBe('local-model:release-runtime');
    expect(payload.data).toBeUndefined();
    expect(Object.keys(payload).sort()).toEqual(['__trace_carrier', 'callOptions', 'data']);
    expect(result).toBe(STUB_RESULT);
  });

  it('onRuntimeStatus 声明为粘性通道订阅 local-model:event:runtime-status 并对晚订阅者重放最新状态', async () => {
    const sample = {
      state: 'ready' as const,
      activeModelId: 'qwen3.5-2b',
      backend: 'vulkan' as const,
      degradedToCpu: false,
      errorMessage: null,
    };
    const firstReceived: unknown[] = [];
    const unsub1 = api.localModel.onRuntimeStatus((status) => {
      firstReceived.push(status);
    });
    emitPush('local-model:event:runtime-status', sample);
    expect(firstReceived).toEqual([sample]);
    unsub1();

    // 粘性重放：晚挂载的订阅者通过微任务拿到最新状态
    const lateReceived: unknown[] = [];
    const unsub2 = api.localModel.onRuntimeStatus((status) => {
      lateReceived.push(status);
    });
    await Promise.resolve();
    expect(lateReceived).toEqual([sample]);
    unsub2();
  });

  it('域形状与契约一一对应：恰为八个成员，无额外暴露', () => {
    expect(Object.keys(api.localModel).sort()).toEqual([
      'cancel',
      'delete',
      'download',
      'getRuntimeStatus',
      'list',
      'onProgress',
      'onRuntimeStatus',
      'releaseRuntime',
    ]);
  });
});

describe('apiBridge.pageTranslationHistory（网页翻译记录只读列表桥接，工单 #125）', () => {
  it('转发到 page-translation-history:list，入参引用与 Result 原样透传', async () => {
    const input = { limit: 20, offset: 0 };

    const result = await api.pageTranslationHistory.list(input);

    expect(invoke).toHaveBeenCalledTimes(1);
    const { channel, payload } = lastInvocation();
    expect(channel).toBe('page-translation-history:list');
    // 引用相等：preload 不克隆、不剥离、不改写任何字段
    expect(payload.data).toBe(input);
    expect(Object.keys(payload).sort()).toEqual(['__trace_carrier', 'callOptions', 'data']);
    expect(result).toBe(STUB_RESULT);
  });

  it('无入参调用不携带业务载荷（主进程按 schema 缺省处理）', async () => {
    const result = await api.pageTranslationHistory.list();

    const { channel, payload } = lastInvocation();
    expect(channel).toBe('page-translation-history:list');
    expect(payload.data).toBeUndefined();
    expect(result).toBe(STUB_RESULT);
  });

  it('openSource 转发到 page-translation-history:open-source，入参引用与 Result 原样透传', async () => {
    const url = 'https://example.com/article';

    const result = await api.pageTranslationHistory.openSource(url);

    expect(invoke).toHaveBeenCalledTimes(1);
    const { channel, payload } = lastInvocation();
    expect(channel).toBe('page-translation-history:open-source');
    expect(payload.data).toBe(url);
    expect(Object.keys(payload).sort()).toEqual(['__trace_carrier', 'callOptions', 'data']);
    expect(result).toBe(STUB_RESULT);
  });

  it('域形状恰为只读 list + 只读导航 openSource：桌面端不承载网页翻译控制', () => {
    expect(Object.keys(api.pageTranslationHistory).sort()).toEqual(['list', 'openSource']);
  });
});

describe('apiBridge.deepLink（自定义协议深链粘性通道，#155 / ADR-0005）', () => {
  it('使用 deep-link:action 通道注册粘性监听器，支持迟到订阅微任务重放与解绑', async () => {
    const { apiBridge: freshApi } = await import('../../src/index');
    expect(Object.keys(freshApi.deepLink)).toEqual(['onAction']);

    const action = { type: 'translate' as const, text: 'hello snapword' };
    // 注意：createStickyChannel 在模块加载时即已通过 ipcRenderer.on('deep-link:action', ...) 注册；
    // beforeEach 会恢复快照监听，这里在模块重载前清空登记表，只验证本次重载模块实例的注册与投递行为。
    vi.resetModules();
    listeners.clear();
    const { apiBridge: reloadedApi } = await import('../../src/index');
    expect(listeners.get('deep-link:action')?.size).toBe(1);

    // 模拟主进程在渲染层挂载前提前发出深链事件
    emitPush('deep-link:action', action);

    const received: unknown[] = [];
    const unsubscribe = reloadedApi.deepLink.onAction((payload) => {
      received.push(payload);
    });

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
