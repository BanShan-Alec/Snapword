import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { TranslationHistoryItem } from '@app/shared/schemas/history';
import { App, ConfigProvider, Empty, Skeleton } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hookRuntime = vi.hoisted(() => ({
  runner: null as null | {
    useState: (initial: unknown) => unknown[];
    useRef: (initial: unknown) => { current: unknown };
    useMemo: (factory: () => unknown, deps: readonly unknown[]) => unknown;
    useCallback: (fn: unknown, deps: readonly unknown[]) => unknown;
    useEffect: (effect: () => unknown, deps?: readonly unknown[]) => void;
  },
}));

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    useState: (initial: unknown) => hookRuntime.runner!.useState(initial),
    useRef: (initial: unknown) => hookRuntime.runner!.useRef(initial),
    useMemo: (factory: () => unknown, deps: readonly unknown[]) =>
      hookRuntime.runner!.useMemo(factory, deps),
    useCallback: (fn: unknown, deps: readonly unknown[]) =>
      hookRuntime.runner!.useCallback(fn, deps),
    useEffect: (effect: () => unknown, deps?: readonly unknown[]) =>
      hookRuntime.runner!.useEffect(effect, deps),
  };
});

vi.mock('@lingui/core/macro', () => {
  const t = (strings: TemplateStringsArray, ...values: unknown[]) =>
    strings.reduce(
      (acc, chunk, index) => acc + chunk + (index < values.length ? String(values[index]) : ''),
      '',
    );
  return { t };
});

vi.mock('@lingui/react', () => ({
  useLingui: () => ({}),
}));

vi.mock('wouter', () => ({
  useLocation: () => ['/history', vi.fn()],
}));

vi.mock('@/stores/useAppStore', () => ({
  useAppStore: (selector: (state: { setPendingReplay: () => void }) => unknown) =>
    selector({ setPendingReplay: () => {} }),
}));

vi.mock('@/hooks/useIpc', async () => {
  const { callIpc } = await import('@/lib/ipc');
  const react = await import('react');
  return {
    useIpc: (
      channel: string,
      options?: { onSuccess?: (data: unknown) => void; onError?: (err: Error) => void },
    ) => {
      const [data, setData] = react.useState<unknown>(undefined);
      const [error, setError] = react.useState<Error | undefined>(undefined);
      const [loading, setLoading] = react.useState(false);
      const mountedRef = react.useRef(true);
      const optionsRef = react.useRef(options);
      optionsRef.current = options;

      react.useEffect(() => {
        mountedRef.current = true;
        return () => {
          mountedRef.current = false;
        };
      }, []);

      const runAsync = react.useCallback(
        async (payload?: unknown) => {
          if (mountedRef.current) {
            setLoading(true);
            setError(undefined);
          }
          try {
            const result = await (callIpc as (ch: string, p?: unknown) => Promise<unknown>)(
              channel,
              payload,
            );
            if (mountedRef.current) {
              setData(result);
              setError(undefined);
              setLoading(false);
              optionsRef.current?.onSuccess?.(result);
            }
            return result;
          } catch (err) {
            const normalized = err instanceof Error ? err : new Error(String(err));
            if (mountedRef.current) {
              setError(normalized);
              setLoading(false);
              optionsRef.current?.onError?.(normalized);
            }
            throw normalized;
          }
        },
        [channel],
      );

      const run = react.useCallback(
        (payload?: unknown) => {
          void runAsync(payload).catch(() => {});
        },
        [runAsync],
      );

      const mutate = react.useCallback((updater: unknown) => {
        if (!mountedRef.current) return;
        setData((prev: unknown) =>
          typeof updater === 'function' ? (updater as (p: unknown) => unknown)(prev) : updater,
        );
      }, []);

      return { data, error, loading, run, runAsync, mutate, refresh: run, refreshAsync: runAsync };
    },
  };
});

import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import { HistoryFeature } from '@/features/history';
import { useHistory } from '@/features/history/hooks/useHistory';

interface EffectSlot {
  deps?: readonly unknown[];
  cleanup?: () => void;
}

function createHookRunner<T>(renderFn: () => T) {
  const slots: Array<Record<string, unknown> | undefined> = [];
  let hookIndex = 0;
  let pendingEffects: Array<() => void> = [];
  let isFlushing = false;
  let rerenderNeeded = false;
  let unmounted = false;
  let output!: T;
  let renderCount = 0;

  const depsEqual = (a?: readonly unknown[], b?: readonly unknown[]) =>
    Array.isArray(a) &&
    Array.isArray(b) &&
    a.length === b.length &&
    a.every((value, index) => Object.is(value, b[index]));

  const api = {
    useState(initial: unknown): unknown[] {
      const idx = hookIndex++;
      if (!slots[idx]) {
        slots[idx] = {
          value: typeof initial === 'function' ? (initial as () => unknown)() : initial,
        };
      }
      const cell = slots[idx] as { value: unknown };
      const setState = (next: unknown) => {
        if (unmounted) return;
        const value =
          typeof next === 'function' ? (next as (prev: unknown) => unknown)(cell.value) : next;
        if (!Object.is(value, cell.value)) {
          cell.value = value;
          scheduleFlush();
        }
      };
      return [cell.value, setState];
    },
    useRef(initial: unknown) {
      const idx = hookIndex++;
      if (!slots[idx]) slots[idx] = { current: initial };
      return slots[idx] as { current: unknown };
    },
    useMemo(factory: () => unknown, deps: readonly unknown[]) {
      const idx = hookIndex++;
      const prev = slots[idx] as { deps?: readonly unknown[]; value?: unknown } | undefined;
      if (prev && depsEqual(prev.deps, deps)) return prev.value;
      const value = factory();
      slots[idx] = { deps, value };
      return value;
    },
    useCallback(fn: unknown, deps: readonly unknown[]) {
      return api.useMemo(() => fn, deps);
    },
    useEffect(effect: () => unknown, deps?: readonly unknown[]) {
      const idx = hookIndex++;
      const prev = slots[idx] as EffectSlot | undefined;
      if (!prev || !depsEqual(prev.deps, deps)) {
        pendingEffects.push(() => {
          prev?.cleanup?.();
          const cleanup = effect();
          slots[idx] = {
            deps,
            cleanup: typeof cleanup === 'function' ? (cleanup as () => void) : undefined,
          };
        });
      }
    },
  };

  function renderPass() {
    hookIndex = 0;
    pendingEffects = [];
    output = renderFn();
    renderCount += 1;
    const effects = pendingEffects;
    pendingEffects = [];
    for (const runEffects of effects) runEffects();
  }

  function flush() {
    if (isFlushing || unmounted) return;
    isFlushing = true;
    try {
      let guard = 0;
      do {
        rerenderNeeded = false;
        renderPass();
        guard += 1;
      } while (rerenderNeeded && guard < 50);
    } finally {
      isFlushing = false;
    }
  }

  function scheduleFlush() {
    rerenderNeeded = true;
    if (!isFlushing) flush();
  }

  return {
    api,
    mount() {
      flush();
    },
    get output() {
      return output;
    },
    get renderCount() {
      return renderCount;
    },
    async settle() {
      for (let i = 0; i < 8; i++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        flush();
      }
    },
    unmount() {
      unmounted = true;
      for (const slot of slots) {
        const cleanup = (slot as EffectSlot | undefined)?.cleanup;
        if (typeof cleanup === 'function') cleanup();
      }
    },
  };
}

type HookRunner = ReturnType<typeof createHookRunner>;

function makeSentenceItem(id: string, text: string): TranslationHistoryItem {
  return {
    id,
    timestamp: 1767225600000,
    source: 'home',
    mode: 'sentence',
    text,
    result: { mode: 'sentence', data: { text: `译：${text}` } },
  } as TranslationHistoryItem;
}

function makeWordItem(id: string, word: string): TranslationHistoryItem {
  return {
    id,
    timestamp: 1767225600000,
    source: 'home',
    mode: 'word',
    text: word,
    result: {
      mode: 'word',
      data: {
        word,
        phonetic_us: '/test/',
        phonetic_uk: null,
        context_sense: `${word}-sense`,
        senses: [{ pos: 'n.', def: `${word} 释义`, example: 'example' }],
      },
    },
  } as unknown as TranslationHistoryItem;
}

interface ElementLike {
  type?: unknown;
  props?: Record<string, unknown>;
}

function findElementByAriaLabel(node: unknown, label: string): ElementLike | undefined {
  return findElement(node, (el) => el.props?.['aria-label'] === label);
}

function findElement(
  node: unknown,
  predicate: (el: ElementLike) => boolean,
): ElementLike | undefined {
  if (!node || typeof node !== 'object') return undefined;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElement(child, predicate);
      if (found) return found;
    }
    return undefined;
  }
  const el = node as ElementLike;
  if (predicate(el)) return el;
  return findElement(el.props?.children, predicate);
}

function findHistorySkeleton(node: unknown): ElementLike {
  const found = findElement(node, (el) => el.type === Skeleton);
  if (!found) throw new Error('HistoryFeature 未渲染 <Skeleton>');
  return found;
}

const readFeatureSource = (relativePath: string) =>
  readFileSync(fileURLToPath(new URL(`../../src/${relativePath}`, import.meta.url)), 'utf8');

describe('历史域 IPC 调用纪律（callIpc 通道即键，无 window.api[...] 散装解构）', () => {
  const messageMock = {
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn(),
  };
  let activeRunners: HookRunner[];
  let historyListeners: Array<(items: TranslationHistoryItem[]) => void>;
  let unbindHistoryEvent: ReturnType<typeof vi.fn>;
  let unbindVocabEvent: ReturnType<typeof vi.fn>;
  let apiBridge: Record<string, unknown>;

  function createRunner<T>(hook: () => T): HookRunner {
    const bound: HookRunner = createHookRunner(() => {
      hookRuntime.runner = bound.api as never;
      return hook();
    });
    activeRunners.push(bound);
    return bound;
  }

  beforeEach(() => {
    activeRunners = [];
    historyListeners = [];
    unbindHistoryEvent = vi.fn();
    unbindVocabEvent = vi.fn();
    messageMock.error.mockReset();
    messageMock.success.mockReset();
    vi.spyOn(App, 'useApp').mockReturnValue({ message: messageMock } as never);

    apiBridge = {
      [IPC_CHANNELS.HISTORY_GET]: vi.fn(async () => ({ success: true, data: [] })),
      [IPC_CHANNELS.HISTORY_DELETE]: vi.fn(async () => ({
        success: true,
        data: { success: true },
      })),
      [IPC_CHANNELS.HISTORY_CLEAR]: vi.fn(async () => ({
        success: true,
        data: { success: true },
      })),
      [IPC_CHANNELS.HISTORY_EVENT_CHANGED]: vi.fn(
        (cb: (items: TranslationHistoryItem[]) => void) => {
          historyListeners.push(cb);
          return unbindHistoryEvent;
        },
      ),
      [IPC_CHANNELS.VOCABULARY_GET_BY_WORD]: vi.fn(async () => ({ success: true, data: null })),
      [IPC_CHANNELS.VOCABULARY_SAVE]: vi.fn(async () => ({ success: true, data: {} })),
      [IPC_CHANNELS.VOCABULARY_EVENT_CHANGED]: vi.fn(() => unbindVocabEvent),
    };

    vi.stubGlobal('window', {
      api: apiBridge,
      __APP_ENV__: { mode: 'production' },
    });
    vi.stubGlobal('logger', {
      error: vi.fn(),
      warn: vi.fn(),
      info: vi.fn(),
      debug: vi.fn(),
      withTrace: vi.fn(),
    });
  });

  afterEach(() => {
    for (const runner of activeRunners) runner.unmount();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('useHistory.ts 与 history/index.tsx 源码不再出现 window.api[...] 散装调用', () => {
    const hookSource = readFeatureSource('features/history/hooks/useHistory.ts');
    const featureSource = readFeatureSource('features/history/index.tsx');
    for (const source of [hookSource, featureSource]) {
      expect(source).not.toContain('window.api[');
      expect(source).not.toContain('window.api?.[');
      expect(source).toContain('callIpc(');
    }
  });

  it('挂载与 refresh 经 HISTORY_GET 解包填充列表，删除与清空成功更新列表', async () => {
    const initialItems = [makeSentenceItem('h1', 'hello'), makeSentenceItem('h2', 'world')];
    apiBridge[IPC_CHANNELS.HISTORY_GET] = vi.fn(async () => ({
      success: true,
      data: initialItems,
    }));
    (window as unknown as { api: Record<string, unknown> }).api = apiBridge;

    const runner = createRunner(() => useHistory());
    runner.mount();
    await runner.settle();

    expect(apiBridge[IPC_CHANNELS.HISTORY_GET]).toHaveBeenCalledTimes(1);
    expect(runner.output.items.map((item) => item.id)).toEqual(['h1', 'h2']);
    expect(runner.output.rawCount).toBe(2);

    await runner.output.handleDeleteItem('h1');
    await runner.settle();
    expect(apiBridge[IPC_CHANNELS.HISTORY_DELETE]).toHaveBeenCalledWith({ id: 'h1' });
    expect(runner.output.items.map((item) => item.id)).toEqual(['h2']);

    await runner.output.handleClearHistory();
    await runner.settle();
    expect(apiBridge[IPC_CHANNELS.HISTORY_CLEAR]).toHaveBeenCalledTimes(1);
    expect(runner.output.items).toEqual([]);
    expect(messageMock.success).toHaveBeenCalledWith('已清空翻译历史');
  });

  it('Result success:false 经 callIpc 转为错误并走 message.error，删除/清空失败不改列表', async () => {
    const initialItems = [makeSentenceItem('h1', 'hello')];
    apiBridge[IPC_CHANNELS.HISTORY_GET] = vi
      .fn()
      .mockResolvedValueOnce({ success: false, error: 'history load denied', code: 'INTERNAL' })
      .mockResolvedValue({ success: true, data: initialItems });

    const runner = createRunner(() => useHistory());
    runner.mount();
    await runner.settle();
    expect(messageMock.error).toHaveBeenCalledWith('history load denied');
    expect(runner.output.items).toEqual([]);

    await runner.output.refresh();
    await runner.settle();
    expect(runner.output.items.map((item) => item.id)).toEqual(['h1']);

    apiBridge[IPC_CHANNELS.HISTORY_DELETE] = vi.fn(async () => ({
      success: false,
      error: 'delete denied',
      code: 'INTERNAL',
    }));
    await runner.output.handleDeleteItem('h1');
    await runner.settle();
    expect(messageMock.error).toHaveBeenCalledWith('delete denied');
    expect(runner.output.items.map((item) => item.id)).toEqual(['h1']);

    apiBridge[IPC_CHANNELS.HISTORY_CLEAR] = vi.fn(async () => ({
      success: false,
      error: 'clear denied',
      code: 'INTERNAL',
    }));
    await runner.output.handleClearHistory();
    await runner.settle();
    expect(messageMock.error).toHaveBeenCalledWith('clear denied');
    expect(runner.output.items.map((item) => item.id)).toEqual(['h1']);
  });

  it('卸载后迟到的 HISTORY_GET resolve 不触发 setState，且事件订阅被清理', async () => {
    let resolveDeferred: ((value: unknown) => void) | undefined;
    const deferred = new Promise((resolve) => {
      resolveDeferred = resolve;
    });
    apiBridge[IPC_CHANNELS.HISTORY_GET] = vi.fn(() => deferred);

    const runner = createRunner(() => useHistory());
    runner.mount();
    await runner.settle();
    const rendersBeforeLateResolve = runner.renderCount;

    runner.unmount();
    expect(unbindHistoryEvent).toHaveBeenCalledTimes(1);
    resolveDeferred?.({
      success: true,
      data: [makeSentenceItem('late', 'late item')],
    });
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(runner.renderCount).toBe(rendersBeforeLateResolve);
  });

  it('首屏 historyData 初始为 null，首拉 resolve 后写入数据且后续刷新不重置为 null', async () => {
    const initialItems = [makeSentenceItem('h1', 'hello')];
    let resolveGet: ((value: unknown) => void) | undefined;
    apiBridge[IPC_CHANNELS.HISTORY_GET] = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveGet = resolve;
        }),
    );

    const runner = createRunner(() => useHistory());
    runner.mount();
    await runner.settle();

    expect(runner.output.historyData).toBeNull();
    expect(runner.output.error).toBeNull();
    expect(runner.output.items).toEqual([]);

    resolveGet?.({ success: true, data: initialItems });
    await runner.settle();

    expect(runner.output.historyData?.map((item) => item.id)).toEqual(['h1']);
    expect(runner.output.error).toBeNull();
    expect(runner.output.items.map((item) => item.id)).toEqual(['h1']);

    // 手动 refresh 与事件推送均不把 historyData 重置回 null
    let resolveRefresh: ((value: unknown) => void) | undefined;
    apiBridge[IPC_CHANNELS.HISTORY_GET] = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveRefresh = resolve;
        }),
    );
    (window as unknown as { api: Record<string, unknown> }).api = apiBridge;
    const refreshPromise = runner.output.refresh();
    await runner.settle();
    expect(runner.output.historyData).not.toBeNull();

    for (const cb of historyListeners) cb(initialItems);
    await runner.settle();
    expect(runner.output.historyData).not.toBeNull();

    resolveRefresh?.({ success: true, data: initialItems });
    await refreshPromise;
    await runner.settle();
    expect(runner.output.historyData).not.toBeNull();
  });

  it('首拉 reject 后透传 error 退出骨架并提示错误；卸载后 reject/resolve 均不再 setState', async () => {
    let rejectFirst: ((reason?: unknown) => void) | undefined;
    apiBridge[IPC_CHANNELS.HISTORY_GET] = vi.fn(
      () =>
        new Promise((_resolve, reject) => {
          rejectFirst = reject;
        }),
    );

    const firstRunner = createRunner(() => useHistory());
    firstRunner.mount();
    await firstRunner.settle();
    expect(firstRunner.output.historyData).toBeNull();
    expect(firstRunner.output.error).toBeNull();

    rejectFirst?.(new Error('network down'));
    await firstRunner.settle();
    expect(firstRunner.output.historyData).toBeNull();
    expect(firstRunner.output.error?.message).toBe('network down');
    expect(firstRunner.output.items).toEqual([]);
    expect(messageMock.error).toHaveBeenCalledWith('network down');

    // 卸载后首拉才 reject：不触发 setState（renderCount 不变）也不弹 message.error
    let rejectAfterUnmount: ((reason?: unknown) => void) | undefined;
    apiBridge[IPC_CHANNELS.HISTORY_GET] = vi.fn(
      () =>
        new Promise((_resolve, reject) => {
          rejectAfterUnmount = reject;
        }),
    );
    (window as unknown as { api: Record<string, unknown> }).api = apiBridge;
    messageMock.error.mockClear();

    const secondRunner = createRunner(() => useHistory());
    secondRunner.mount();
    await secondRunner.settle();
    const rendersBeforeUnmountReject = secondRunner.renderCount;
    secondRunner.unmount();

    rejectAfterUnmount?.(new Error('late network error'));
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(secondRunner.renderCount).toBe(rendersBeforeUnmountReject);
    expect(secondRunner.output.historyData).toBeNull();
    expect(secondRunner.output.error).toBeNull();
    expect(messageMock.error).not.toHaveBeenCalled();
  });

  it('HistoryFeature 首拉未就绪时 Skeleton loading=true 不渲染空态，返回空后才展示空态', async () => {
    let resolveGet: ((value: unknown) => void) | undefined;
    apiBridge[IPC_CHANNELS.HISTORY_GET] = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveGet = resolve;
        }),
    );

    const runner = createRunner(() => HistoryFeature({}));
    runner.mount();
    await runner.settle();

    // 首帧未就绪：Skeleton loading=true，子树 Empty 仅在 children 中、由 Skeleton loading 拦截不挂载
    const pendingSkeleton = findHistorySkeleton(runner.output);
    expect(pendingSkeleton.props?.loading).toBe(true);
    expect(pendingSkeleton.props?.active).toBe(false);
    expect(pendingSkeleton.props?.title).toBe(false);
    expect(pendingSkeleton.props?.paragraph).toEqual({
      rows: 4,
      width: ['100%', '100%', '100%', '100%'],
    });
    expect(pendingSkeleton.props?.styles).toEqual({ root: { paddingBlock: 8 } });

    // 局部 ConfigProvider 仅包住 Skeleton，token 对齐 44px 行高与纸感下沉色
    const provider = findElement(runner.output, (el) => el.type === ConfigProvider);
    expect(provider?.props?.theme).toEqual({
      token: { controlHeightXS: 8 },
      components: {
        Skeleton: {
          paragraphLiHeight: 44,
          blockRadius: 6,
          gradientFromColor: 'var(--color-bg-sunken)',
        },
      },
    });

    // 空数据返回后：Skeleton loading=false，children 为 Empty 分支
    resolveGet?.({ success: true, data: [] });
    await runner.settle();

    const loadedSkeleton = findHistorySkeleton(runner.output);
    expect(loadedSkeleton.props?.loading).toBe(false);
    const emptyEl = findElement(loadedSkeleton.props?.children, (el) => el.type === Empty);
    expect(emptyEl).toBeDefined();

    // 后续事件推送/refresh 不闪骨架
    for (const cb of historyListeners) cb([makeSentenceItem('h9', 'world')]);
    await runner.settle();
    expect(findHistorySkeleton(runner.output).props?.loading).toBe(false);
    expect(findElement(runner.output, (el) => el.props?.children === 'world')).toBeDefined();
  });

  it('HistoryFeature 收藏检查用 VOCABULARY_GET_BY_WORD 解包数据判定收藏态', async () => {
    apiBridge[IPC_CHANNELS.HISTORY_GET] = vi.fn(async () => ({
      success: true,
      data: [makeWordItem('w-apple', 'apple'), makeWordItem('w-banana', 'banana')],
    }));
    apiBridge[IPC_CHANNELS.VOCABULARY_GET_BY_WORD] = vi.fn(async (input: { word: string }) => ({
      success: true,
      data:
        input.word === 'apple'
          ? { word: 'apple', deletedAt: null }
          : { word: input.word, deletedAt: '2026-01-01T00:00:00Z' },
    }));

    const runner = createRunner(() => HistoryFeature({}));
    runner.mount();
    await runner.settle();

    expect(apiBridge[IPC_CHANNELS.VOCABULARY_GET_BY_WORD]).toHaveBeenCalledWith({ word: 'apple' });
    expect(apiBridge[IPC_CHANNELS.VOCABULARY_GET_BY_WORD]).toHaveBeenCalledWith({ word: 'banana' });
    // 默认选中首条 apple，已收藏 → 星标 aria-label 为「已在生词本」
    expect(findElementByAriaLabel(runner.output, '已在生词本')).toBeDefined();
    expect(findElementByAriaLabel(runner.output, '加入生词本')).toBeUndefined();
  });

  it('HistoryFeature 加入生词本走 VOCABULARY_SAVE：成功更新收藏态，失败提示且不更新', async () => {
    apiBridge[IPC_CHANNELS.HISTORY_GET] = vi.fn(async () => ({
      success: true,
      data: [makeWordItem('w-banana', 'banana')],
    }));
    const saveMock = vi
      .fn()
      .mockResolvedValueOnce({ success: false, error: 'vocab save denied', code: 'INTERNAL' })
      .mockResolvedValueOnce({ success: true, data: { word: 'banana' } });
    apiBridge[IPC_CHANNELS.VOCABULARY_SAVE] = saveMock;

    const runner = createRunner(() => HistoryFeature({}));
    runner.mount();
    await runner.settle();

    const starButton = findElementByAriaLabel(runner.output, '加入生词本');
    expect(starButton).toBeDefined();
    (starButton!.props!.onClick as () => void)();
    await runner.settle();

    expect(saveMock).toHaveBeenCalledTimes(1);
    expect(saveMock.mock.calls[0]?.[0]).toMatchObject({ word: 'banana' });
    expect(messageMock.error).toHaveBeenCalledWith('vocab save denied');
    // 失败不进入已收藏态
    expect(findElementByAriaLabel(runner.output, '加入生词本')).toBeDefined();

    (findElementByAriaLabel(runner.output, '加入生词本')!.props!.onClick as () => void)();
    await runner.settle();
    expect(saveMock).toHaveBeenCalledTimes(2);
    expect(messageMock.error).toHaveBeenCalledTimes(1);
    expect(findElementByAriaLabel(runner.output, '已在生词本')).toBeDefined();
  });
});
