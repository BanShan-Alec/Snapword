import { ErrorCode } from '@app/shared/constants/error-codes';
import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import { TRANSLATION_CACHE_MAX_ITEMS } from '@app/shared/constants/preferences';
import type { TranslationHistoryItem } from '@app/shared/schemas/history';
import type { TranslationInput } from '@app/shared/schemas/translate';
import type { TranslationResult } from '@app/shared/types/translate';
import { describe, expect, it, vi } from 'vitest';
import {
  buildTranslationDedupeKey,
  type ResolvedTranslationTarget,
  TranslationCoordinator,
} from '../../src/controllers/translation-coordinator';
import { AppError } from '../../src/errors/app-error';
import type { StreamCallbacks } from '../../src/services/translation.service';

function target(overrides: Partial<ResolvedTranslationTarget> = {}): ResolvedTranslationTarget {
  return {
    persona: {
      id: 'sys-default',
      name: '通用技术',
      prompt: '精通计算机科学与主流软硬件开发的技术专家',
    },
    primaryModel: { providerId: 'prov-openai', modelId: 'gpt-4.1' },
    judgeModel: { providerId: 'prov-openai', modelId: 'gpt-4.1-mini' },
    lookupMode: 'two-phase',
    glossaryRevision: 0,
    ...overrides,
  };
}

const wordInput = { mode: 'word' as const, text: 'resilient', context: 'a resilient system' };
const sentenceInput = { mode: 'sentence' as const, text: 'Hello world' };

const wordResult = (word: string): TranslationResult => ({
  mode: 'word',
  data: {
    word,
    phonetic_us: 'rɪˈzɪliənt',
    phonetic_uk: null,
    context_sense: '有韧性的',
    context_snippet: 'a resilient system',
    senses: [{ pos: 'adj.', def: '有韧性的' }],
    source: 'llm',
  },
});

const sentenceResult = (text: string): TranslationResult => ({ mode: 'sentence', data: { text } });

/** 广播记录标记：`emit` 是 CARD + HOME 双播，单播记录携带发起方窗口名 */
const BROADCAST = '*';

interface EmitRecord {
  channel: string;
  payload: Record<string, unknown>;
  /** `BROADCAST` = 全窗口双播；其余为单一目标窗口（快照回放 / 缓存命中必须定向） */
  target: string;
  /** 广播记录携带的发起方标识：主进程据此兜底直投未注册窗口 */
  requester?: string;
}

/** 微任务冲刷：协调器用 queueMicrotask 回放快照、用 await 承接上游 Promise */
async function flush(): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await Promise.resolve();
  }
}

function createHarness(
  overrides: Partial<ConstructorParameters<typeof TranslationCoordinator>[0]> = {},
) {
  const emits: EmitRecord[] = [];
  const history: TranslationHistoryItem[] = [];
  const calls: Array<{ input: TranslationInput; callbacks: StreamCallbacks }> = [];
  const pending: Array<{
    resolve: (result: TranslationResult) => void;
    reject: (error: unknown) => void;
  }> = [];

  const translate = vi.fn((input: TranslationInput, callbacks: StreamCallbacks = {}) => {
    calls.push({ input, callbacks });
    return new Promise<TranslationResult>((resolve, reject) => {
      pending.push({ resolve, reject });
    });
  });

  const coordinator = new TranslationCoordinator({
    translate,
    resolveTarget: () => target(),
    emit: (channel, payload, requester) => {
      emits.push({
        channel,
        payload: payload as Record<string, unknown>,
        target: BROADCAST,
        requester,
      });
    },
    emitToRequester: (requester, channel, payload) => {
      emits.push({ channel, payload: payload as Record<string, unknown>, target: requester });
    },
    persistHistory: (item) => {
      history.push(item);
    },
    now: () => 1_700_000_000_000,
    ...overrides,
  });

  return {
    coordinator,
    emits,
    history,
    calls,
    translate,
    /** 抹掉投递范围的事件序列（既有断言用） */
    events: () => emits.map(({ channel, payload }) => ({ channel, payload })),
    channels: () => emits.map((record) => record.channel),
    broadcastChannels: () =>
      emits.filter((record) => record.target === BROADCAST).map((record) => record.channel),
    sentTo: (target: string) =>
      emits
        .filter((record) => record.target === target)
        .map(({ channel, payload }) => ({ channel, payload })),
    resolveNext: async (result: TranslationResult) => {
      pending.shift()?.resolve(result);
      await flush();
    },
    rejectNext: async (error: unknown) => {
      pending.shift()?.reject(error);
      await flush();
    },
  };
}

describe('buildTranslationDedupeKey 语义指纹', () => {
  it('指纹是固定 64 位 sha256 hex，不把原文与角色 prompt 内联进键', () => {
    const key = buildTranslationDedupeKey(wordInput, target());

    expect(key).toMatch(/^[0-9a-f]{64}$/);
    // 长文本 / 长 prompt 不再让 200 条 LRU 常驻数 MB 纯文本
    expect(key).not.toContain('resilient');
    expect(key.length).toBe(64);
  });

  it('同一语义输入产生同一个键（文本首尾空白归一化）', () => {
    const base = buildTranslationDedupeKey(wordInput, target());

    expect(buildTranslationDedupeKey({ ...wordInput, text: '  resilient  ' }, target())).toBe(base);
    expect(
      buildTranslationDedupeKey({ ...wordInput, context: ' a resilient system ' }, target()),
    ).toBe(base);
  });

  it('语境、角色、主模型、查词链路、术语表版本任一维度变化都不误命中', () => {
    const base = buildTranslationDedupeKey(wordInput, target());
    const variants = [
      buildTranslationDedupeKey(
        { ...wordInput, context: 'another surrounding sentence' },
        target(),
      ),
      buildTranslationDedupeKey(
        wordInput,
        target({ persona: { id: 'sys-academic', name: '学术', prompt: '学术润色专家' } }),
      ),
      buildTranslationDedupeKey(
        wordInput,
        target({ primaryModel: { providerId: 'prov-openai', modelId: 'gpt-4o' } }),
      ),
      buildTranslationDedupeKey(wordInput, target({ lookupMode: 'legacy-llm' })),
      buildTranslationDedupeKey(
        wordInput,
        target({ judgeModel: { providerId: 'p', modelId: 'j2' } }),
      ),
    ];

    for (const variant of variants) {
      expect(variant).not.toBe(base);
    }
    expect(new Set([base, ...variants]).size).toBe(variants.length + 1);
  });

  it('单词模式忽略术语表版本号，句子模式随版本号失效', () => {
    expect(buildTranslationDedupeKey(wordInput, target({ glossaryRevision: 7 }))).toBe(
      buildTranslationDedupeKey(wordInput, target({ glossaryRevision: 0 })),
    );
    expect(buildTranslationDedupeKey(sentenceInput, target({ glossaryRevision: 1 }))).not.toBe(
      buildTranslationDedupeKey(sentenceInput, target({ glossaryRevision: 0 })),
    );
  });

  it('句子模式忽略语境与 judge 模型', () => {
    const base = buildTranslationDedupeKey(sentenceInput, target());

    expect(buildTranslationDedupeKey({ ...sentenceInput, context: 'ignored' }, target())).toBe(
      base,
    );
    expect(
      buildTranslationDedupeKey(
        sentenceInput,
        target({ judgeModel: { providerId: 'x', modelId: 'y' } }),
      ),
    ).toBe(base);
  });

  it('单词模式仅在 two-phase 查词链路纳入 judge 模型', () => {
    const legacyBase = buildTranslationDedupeKey(wordInput, target({ lookupMode: 'legacy-llm' }));

    expect(
      buildTranslationDedupeKey(
        wordInput,
        target({ lookupMode: 'legacy-llm', judgeModel: { providerId: 'x', modelId: 'y' } }),
      ),
    ).toBe(legacyBase);
  });
});

describe('Single-Flight 在途合并', () => {
  it('同指纹并发触发只调一次上游，第二个调用方复用 requestId 并回放已累积快照', async () => {
    const harness = createHarness();
    harness.coordinator.start({ ...sentenceInput, requestId: 'req-1' }, 'card');

    harness.calls[0]?.callbacks.onChunk?.('Hello');
    harness.calls[0]?.callbacks.onChunk?.(' world');

    const emitsBefore = harness.emits.length;
    const second = harness.coordinator.start({ ...sentenceInput, text: ' Hello world ' }, 'home');
    expect(second.requestId).toBe('req-1');
    expect(harness.translate).toHaveBeenCalledTimes(1);

    await flush();
    expect(harness.sentTo('home')).toEqual([
      {
        channel: IPC_CHANNELS.TRANSLATION_EVENT_CHUNK,
        payload: { requestId: 'req-1', chunk: 'Hello world' },
      },
    ]);
    // 快照只回放给发起合并的窗口，原窗口不重复吃一遍历史片段
    expect(harness.events().slice(emitsBefore)).toHaveLength(1);

    // 回放后仍无缝续接实时流式事件
    harness.calls[0]?.callbacks.onChunk?.('!');
    expect(harness.events().at(-1)).toEqual({
      channel: IPC_CHANNELS.TRANSLATION_EVENT_CHUNK,
      payload: { requestId: 'req-1', chunk: '!' },
    });
  });

  it('合并方绑定 requestId 之前原任务被终止：回放快照后补发同 requestId 的 ABORTED', async () => {
    const harness = createHarness();
    harness.coordinator.start({ ...sentenceInput, requestId: 'req-1' }, 'card');
    harness.calls[0]?.callbacks.onChunk?.('Hello');

    harness.emits.length = 0;
    const merged = harness.coordinator.start({ ...sentenceInput }, 'home');
    expect(merged.requestId).toBe('req-1');

    // 合并方还没拿到 requestId（invoke 未返回）时原任务被「一停全停」中止：
    // 那条 ABORTED 广播早于合并方绑定 id，会被渲染层的 shouldHandleTranslationEvent 丢弃
    harness.coordinator.abort('req-1', 'user_stopped');

    await flush();

    // 快照先到，紧接着是补发的终态：合并方必然收敛，不会永久 Loading
    expect(harness.sentTo('home')).toEqual([
      {
        channel: IPC_CHANNELS.TRANSLATION_EVENT_CHUNK,
        payload: { requestId: 'req-1', chunk: 'Hello' },
      },
      {
        channel: IPC_CHANNELS.TRANSLATION_EVENT_ABORTED,
        payload: { requestId: 'req-1', reason: 'user_stopped' },
      },
    ]);
    // 补发是单播：另一个窗口只吃既有广播，不多拿一条
    expect(harness.sentTo('card')).toEqual([]);
  });

  it('原任务仍在途时不补发任何终态：只回放快照，避免重复渲染', async () => {
    const harness = createHarness();
    harness.coordinator.start({ ...sentenceInput, requestId: 'req-1' }, 'card');
    harness.calls[0]?.callbacks.onChunk?.('Hello');

    harness.emits.length = 0;
    harness.coordinator.start({ ...sentenceInput }, 'home');
    await flush();

    expect(harness.sentTo('home').map((event) => event.channel)).toEqual([
      IPC_CHANNELS.TRANSLATION_EVENT_CHUNK,
    ]);
  });

  it('单词模式回放 localReady → decided，且完成后只落一条历史', async () => {
    const harness = createHarness();
    harness.coordinator.start({ ...wordInput, requestId: 'req-word' });
    harness.calls[0]?.callbacks.onLocalReady?.({
      entry: {
        word: 'resilient',
        phoneticUs: 'rɪˈzɪliənt',
        senses: [{ pos: 'adj.', def: '有韧性的' }],
      },
      contextSnippet: 'a resilient system',
    });
    harness.calls[0]?.callbacks.onDecided?.({
      contextSense: '有韧性的',
      matchedIndex: 0,
      contextSnippet: 'a resilient system',
    });

    const emitsBefore = harness.emits.length;
    harness.coordinator.start({ ...wordInput }, 'home');
    await flush();

    expect(harness.sentTo('home').map((event) => event.channel)).toEqual([
      IPC_CHANNELS.TRANSLATION_EVENT_LOCAL_READY,
      IPC_CHANNELS.TRANSLATION_EVENT_DECIDED,
    ]);
    // 回放定向：原发起窗口（card）不再重吃一遍快照
    expect(harness.events().slice(emitsBefore)).toHaveLength(2);

    await harness.resolveNext(wordResult('resilient'));

    expect(harness.history).toHaveLength(1);
    expect(harness.history[0]).toMatchObject({
      id: 'req-word',
      mode: 'word',
      text: 'resilient',
      status: 'completed',
      personaId: 'sys-default',
    });
    expect(harness.events().at(-1)).toEqual({
      channel: IPC_CHANNELS.TRANSLATION_EVENT_FINISH,
      payload: { requestId: 'req-word', result: wordResult('resilient') },
    });
  });
});
describe('单播审计：快照回放与缓存命中不得跨窗口串台（spec #93 §5）', () => {
  it('缓存命中 FINISH 只发给发起方窗口，另一个窗口收不到任何事件', async () => {
    const harness = createHarness();
    harness.coordinator.start({ ...sentenceInput, requestId: 'req-1' }, 'card');
    await harness.resolveNext(sentenceResult('你好世界'));
    harness.emits.length = 0;

    const hit = harness.coordinator.start({ ...sentenceInput, requestId: 'req-2' }, 'home');
    expect(hit.requestId).toBe('req-2');

    await flush();
    expect(harness.sentTo('home')).toEqual([
      {
        channel: IPC_CHANNELS.TRANSLATION_EVENT_FINISH,
        payload: { requestId: 'req-2', result: sentenceResult('你好世界') },
      },
    ]);
    expect(harness.sentTo('card')).toEqual([]);
    expect(harness.broadcastChannels()).toEqual([]);
  });

  it('在途合并快照只回放给发起合并的窗口，发起窗口不重复收到', async () => {
    const harness = createHarness();
    harness.coordinator.start({ ...sentenceInput, requestId: 'req-1' }, 'card');
    harness.calls[0]?.callbacks.onChunk?.('Hello');

    // 主窗口发起同指纹请求 → 命中在途合并，快照必须只发给 home
    harness.emits.length = 0;
    harness.coordinator.start({ ...sentenceInput }, 'home');
    await flush();

    expect(harness.sentTo('home').map((event) => event.channel)).toEqual([
      IPC_CHANNELS.TRANSLATION_EVENT_CHUNK,
    ]);
    expect(harness.sentTo('card')).toEqual([]);
  });

  it('实时 chunk / finish 仍双播，卡片 → 主窗口接管能力不变', async () => {
    const harness = createHarness();
    harness.coordinator.start({ ...sentenceInput, requestId: 'req-1', source: 'card' }, 'card');

    harness.calls[0]?.callbacks.onChunk?.('Hello');
    await harness.resolveNext(sentenceResult('你好世界'));

    // 实时事件与完成事件走 `emit` 双播（广播记录），不因发起方是卡片而单播
    expect(harness.broadcastChannels()).toEqual([
      IPC_CHANNELS.TRANSLATION_EVENT_CHUNK,
      IPC_CHANNELS.TRANSLATION_EVENT_FINISH,
    ]);
  });

  it('实时事件广播携带发起方标识，未注册窗口（win#<id>）靠自己收结果', async () => {
    const harness = createHarness();
    harness.coordinator.start({ ...wordInput, requestId: 'req-1' }, 'win#42');

    harness.calls[0]?.callbacks.onLocalReady?.({
      entry: {
        word: 'resilient',
        phoneticUs: 'rɪˈzɪliənt',
        senses: [{ pos: 'adj.', def: '有韧性的' }],
      },
      contextSnippet: 'a resilient system',
    });
    await harness.resolveNext(wordResult('resilient'));

    // 广播只覆盖注册窗口，发起方标识必须随事件下发，主进程才能把它直投回自己的 webContents
    expect(
      harness.emits
        .filter((record) => record.target === BROADCAST)
        .map((record) => record.requester),
    ).toEqual(['win#42', 'win#42']);
  });
});

describe('本次运行 200 条 LRU 缓存', () => {
  it('完成后同指纹再触发 0ms 命中：不调上游、不写重复历史、异步推一次 finish', async () => {
    const harness = createHarness();
    harness.coordinator.start({ ...sentenceInput, requestId: 'req-1' });
    await harness.resolveNext(sentenceResult('你好世界'));
    expect(harness.history).toHaveLength(1);

    const emitsBefore = harness.emits.length;
    const hit = harness.coordinator.start({ ...sentenceInput, requestId: 'req-2' });

    expect(hit.requestId).toBe('req-2');
    expect(harness.emits).toHaveLength(emitsBefore);
    expect(harness.translate).toHaveBeenCalledTimes(1);

    await flush();
    expect(harness.events().slice(emitsBefore)).toEqual([
      {
        channel: IPC_CHANNELS.TRANSLATION_EVENT_FINISH,
        payload: { requestId: 'req-2', result: sentenceResult('你好世界') },
      },
    ]);
    expect(harness.history).toHaveLength(1);
  });

  it('超出容量按 LRU 淘汰最久未命中项，命中即刷新活跃度', async () => {
    const harness = createHarness({ maxCacheItems: 3 });
    for (const text of ['aa', 'bb', 'cc']) {
      harness.coordinator.start({ mode: 'sentence', text, requestId: `req-${text}` });
      await harness.resolveNext(sentenceResult(text.toUpperCase()));
    }
    expect(harness.translate).toHaveBeenCalledTimes(3);

    // 命中 aa 刷新其活跃度
    harness.coordinator.start({ mode: 'sentence', text: 'aa' });
    await flush();
    expect(harness.translate).toHaveBeenCalledTimes(3);

    // 插入 dd 时淘汰最久未命中的 bb
    harness.coordinator.start({ mode: 'sentence', text: 'dd', requestId: 'req-dd' });
    await harness.resolveNext(sentenceResult('DD'));
    expect(harness.translate).toHaveBeenCalledTimes(4);

    // bb 已被淘汰 → 重新发起上游请求
    harness.coordinator.start({ mode: 'sentence', text: 'bb', requestId: 'req-bb2' });
    await flush();
    expect(harness.translate).toHaveBeenCalledTimes(5);

    // aa / dd 仍在缓存内 → 命中
    harness.coordinator.start({ mode: 'sentence', text: 'aa', requestId: 'req-aa2' });
    harness.coordinator.start({ mode: 'sentence', text: 'dd', requestId: 'req-dd2' });
    await flush();
    expect(harness.translate).toHaveBeenCalledTimes(5);
  });

  it('默认容量为 TRANSLATION_CACHE_MAX_ITEMS 条，第 201 条挤掉最老条目', async () => {
    const harness = createHarness();
    for (let index = 0; index < TRANSLATION_CACHE_MAX_ITEMS + 1; index += 1) {
      harness.coordinator.start({ mode: 'sentence', text: `s${index}`, requestId: `req-${index}` });
      await harness.resolveNext(sentenceResult(`t${index}`));
    }
    expect(harness.translate).toHaveBeenCalledTimes(TRANSLATION_CACHE_MAX_ITEMS + 1);

    harness.coordinator.start({ mode: 'sentence', text: 's0' });
    await flush();
    expect(harness.translate).toHaveBeenCalledTimes(TRANSLATION_CACHE_MAX_ITEMS + 2);

    harness.coordinator.start({ mode: 'sentence', text: 's1' });
    await flush();
    expect(harness.translate).toHaveBeenCalledTimes(TRANSLATION_CACHE_MAX_ITEMS + 2);
  });

  it('bypassCache 强制新请求，成功后覆盖该键缓存', async () => {
    const harness = createHarness();
    harness.coordinator.start({ ...sentenceInput, requestId: 'req-1' });
    await harness.resolveNext(sentenceResult('v1'));

    harness.coordinator.start({ ...sentenceInput, requestId: 'req-2', bypassCache: true });
    expect(harness.translate).toHaveBeenCalledTimes(2);
    await harness.resolveNext(sentenceResult('v2'));

    harness.coordinator.start({ ...sentenceInput, requestId: 'req-3' });
    await flush();

    expect(harness.translate).toHaveBeenCalledTimes(2);
    expect(harness.events().at(-1)).toEqual({
      channel: IPC_CHANNELS.TRANSLATION_EVENT_FINISH,
      payload: { requestId: 'req-3', result: sentenceResult('v2') },
    });
    expect(harness.history).toHaveLength(2);
  });

  it('bypassCache 绕过在途合并，发起独立上游请求', async () => {
    const harness = createHarness();
    harness.coordinator.start({ ...sentenceInput, requestId: 'req-1' });
    const forced = harness.coordinator.start({
      ...sentenceInput,
      requestId: 'req-2',
      bypassCache: true,
    });

    expect(forced.requestId).toBe('req-2');
    expect(harness.translate).toHaveBeenCalledTimes(2);
  });

  it('上游错误广播 ERROR 且绝不写缓存', async () => {
    const harness = createHarness();
    harness.coordinator.start({ ...sentenceInput, requestId: 'req-1' });
    await harness.rejectNext(new Error('upstream exploded'));

    expect(harness.history).toHaveLength(0);
    expect(harness.events().at(-1)).toEqual({
      channel: IPC_CHANNELS.TRANSLATION_EVENT_ERROR,
      payload: { requestId: 'req-1', error: 'upstream exploded', code: ErrorCode.INTERNAL_ERROR },
    });

    harness.coordinator.start({ ...sentenceInput, requestId: 'req-2' });
    expect(harness.translate).toHaveBeenCalledTimes(2);
  });
});

describe('重复注册复用同一协调器', () => {
  it('reset 清空在途 / 指纹 / 缓存：新一批请求不命中旧缓存、不被旧指纹合并', async () => {
    const harness = createHarness();
    harness.coordinator.start({ ...sentenceInput, requestId: 'req-1' });
    await harness.resolveNext(sentenceResult('你好世界'));
    expect(harness.translate).toHaveBeenCalledTimes(1);

    harness.coordinator.reset();

    // 缓存已清：同指纹不再 0ms 命中，而是重新发起上游请求
    const restarted = harness.coordinator.start({ ...sentenceInput, requestId: 'req-2' });
    expect(restarted.requestId).toBe('req-2');
    expect(harness.translate).toHaveBeenCalledTimes(2);

    // 在途 Map 已清：新请求不与被清掉的记录合并
    const merged = harness.coordinator.start({ ...sentenceInput, requestId: 'req-3' });
    expect(merged.requestId).toBe('req-2');
    expect(harness.coordinator.abort('req-1')).toBe(false);
  });

  it('reset 先静默中止在途请求：旧 run() 不把结果写进刚清空的缓存', async () => {
    const harness = createHarness();
    harness.coordinator.start({
      ...sentenceInput,
      requestId: 'req-old',
      source: 'card',
    });

    harness.coordinator.reset();

    // 与 abortAll('app_quit') 同语义：静默中止（置 signal.aborted）但不广播、不落库
    expect(harness.calls[0]?.callbacks.signal?.aborted).toBe(true);
    expect(harness.channels()).not.toContain(IPC_CHANNELS.TRANSLATION_EVENT_ABORTED);
    expect(harness.history).toHaveLength(0);

    // 旧 run() 随后正常 settle：不得 touchCache / 不得推 FINISH
    await harness.resolveNext(sentenceResult('旧结果'));
    expect(harness.channels()).not.toContain(IPC_CHANNELS.TRANSLATION_EVENT_FINISH);

    // 同一指纹的新请求必须重新发起上游，而不是 0ms 命中旧结果
    const restarted = harness.coordinator.start({ ...sentenceInput, requestId: 'req-new' });
    expect(restarted.requestId).toBe('req-new');
    expect(harness.translate).toHaveBeenCalledTimes(2);
  });
});

describe('一停全停与终止落库', () => {
  it('user_stopped：立即中止上游、广播 ABORTED、落 aborted 历史（含已累积片段）、不入缓存', async () => {
    const harness = createHarness();
    harness.coordinator.start({ ...sentenceInput, requestId: 'req-1', source: 'card' });
    harness.calls[0]?.callbacks.onChunk?.('Hello');
    harness.calls[0]?.callbacks.onChunk?.(' world');

    expect(harness.coordinator.abort('req-1', 'user_stopped')).toBe(true);

    expect(harness.calls[0]?.callbacks.signal?.aborted).toBe(true);
    expect(harness.events().at(-1)).toEqual({
      channel: IPC_CHANNELS.TRANSLATION_EVENT_ABORTED,
      payload: { requestId: 'req-1', reason: 'user_stopped' },
    });
    expect(harness.history).toHaveLength(1);
    expect(harness.history[0]).toMatchObject({
      id: 'req-1',
      mode: 'sentence',
      text: 'Hello world',
      source: 'card',
      status: 'aborted',
      abortReason: 'user_stopped',
      result: { mode: 'sentence', data: { text: 'Hello world' } },
    });

    // 上游随后抛取消错误：不得重复广播 ERROR、不得重复落库
    await harness.rejectNext(new AppError('翻译已取消', ErrorCode.TRANSLATION_ABORTED));
    expect(harness.channels()).not.toContain(IPC_CHANNELS.TRANSLATION_EVENT_ERROR);
    expect(harness.history).toHaveLength(1);

    // 终止结果绝不入缓存：同指纹再次触发必然重新请求上游
    harness.coordinator.start({ ...sentenceInput, requestId: 'req-2' });
    expect(harness.translate).toHaveBeenCalledTimes(2);
  });

  it('一停全停：共享同一在途请求的两个窗口复用 requestId，中止广播一次即覆盖两端', async () => {
    const harness = createHarness();
    const cardSide = harness.coordinator.start({
      ...sentenceInput,
      requestId: 'req-shared',
      source: 'card',
    });
    const homeSide = harness.coordinator.start({ ...sentenceInput, source: 'home' });

    expect(homeSide.requestId).toBe(cardSide.requestId);

    harness.coordinator.abort('req-shared', 'user_stopped');
    const abortedEvents = harness
      .events()
      .filter((record) => record.channel === IPC_CHANNELS.TRANSLATION_EVENT_ABORTED);
    expect(abortedEvents).toEqual([
      {
        channel: IPC_CHANNELS.TRANSLATION_EVENT_ABORTED,
        payload: { requestId: 'req-shared', reason: 'user_stopped' },
      },
    ]);
    expect(harness.history).toHaveLength(1);
  });

  it('superseded 且尚未收到首包：句子模式写合法空结果 JSON', async () => {
    const harness = createHarness();
    harness.coordinator.start({ ...sentenceInput, requestId: 'req-1' });

    harness.coordinator.abort('req-1', 'superseded');

    expect(harness.history[0]).toMatchObject({
      id: 'req-1',
      status: 'aborted',
      abortReason: 'superseded',
      result: { mode: 'sentence', data: { text: '' } },
    });
  });

  it('superseded 且尚未收到首包：单词模式写结构化空骨架', async () => {
    const harness = createHarness();
    harness.coordinator.start({ ...wordInput, requestId: 'req-1', source: 'card' });

    harness.coordinator.abort('req-1', 'superseded');

    expect(harness.history[0]).toMatchObject({
      id: 'req-1',
      abortReason: 'superseded',
      result: {
        mode: 'word',
        data: {
          word: 'resilient',
          phonetic_us: '',
          phonetic_uk: null,
          context_sense: null,
          context_snippet: null,
          senses: [],
          matched_index: null,
        },
      },
    });
  });

  it('单词模式已收到本地词典即中止：保存本地词典快照', async () => {
    const harness = createHarness();
    harness.coordinator.start({ ...wordInput, requestId: 'req-1' });
    harness.calls[0]?.callbacks.onLocalReady?.({
      entry: {
        word: 'resilient',
        phoneticUs: 'rɪˈzɪliənt',
        phoneticUk: 'rɪˈzɪliənt',
        senses: [{ pos: 'adj.', def: '有韧性的' }],
      },
      contextSnippet: 'a resilient system',
    });

    harness.coordinator.abort('req-1', 'user_stopped');

    expect(harness.history[0].result).toEqual({
      mode: 'word',
      data: {
        word: 'resilient',
        phonetic_us: 'rɪˈzɪliənt',
        phonetic_uk: 'rɪˈzɪliənt',
        context_sense: null,
        context_snippet: 'a resilient system',
        senses: [{ pos: 'adj.', def: '有韧性的' }],
        matched_index: null,
        source: 'local_dict',
      },
    });
  });

  it('中止未知或已完成的 requestId 返回 false 且不落库', async () => {
    const harness = createHarness();
    harness.coordinator.start({ ...sentenceInput, requestId: 'req-1' });
    await harness.resolveNext(sentenceResult('你好世界'));

    expect(harness.coordinator.abort('req-1', 'user_stopped')).toBe(false);
    expect(harness.coordinator.abort('missing', 'user_stopped')).toBe(false);
    expect(harness.history).toHaveLength(1);
    expect(harness.history[0].status).toBe('completed');
  });

  it('app_quit 全量中止：不落库、不写缓存、不再推 ERROR', async () => {
    const harness = createHarness();
    harness.coordinator.start({ ...sentenceInput, requestId: 'req-1' });
    harness.coordinator.start({ ...wordInput, requestId: 'req-2' });

    harness.coordinator.abortAll('app_quit');

    expect(harness.calls.map((call) => call.callbacks.signal?.aborted)).toEqual([true, true]);
    expect(harness.history).toHaveLength(0);
    expect(harness.channels()).not.toContain(IPC_CHANNELS.TRANSLATION_EVENT_ABORTED);

    await harness.rejectNext(new AppError('翻译已取消', ErrorCode.TRANSLATION_ABORTED));
    expect(harness.channels()).not.toContain(IPC_CHANNELS.TRANSLATION_EVENT_ERROR);

    harness.coordinator.start({ ...sentenceInput, requestId: 'req-3' });
    expect(harness.translate).toHaveBeenCalledTimes(3);
  });
});
