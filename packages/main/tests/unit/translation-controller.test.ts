import { ErrorCode } from '@app/shared/constants/error-codes';
import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import { WINDOW_IDS } from '@app/shared/constants/windows';
import type { TracedIpcPayload } from '@app/shared/types/telemetry';
import type { TranslationResult } from '@app/shared/types/translate';
import type { IpcMainInvokeEvent } from 'electron';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../../src/errors/AppError';

type RegisteredListener = (event: IpcMainInvokeEvent, rawInput: unknown) => Promise<unknown>;

/** `BrowserWindow.fromId` 的替身窗口：只需支撑直投判定与 send 断言 */
interface FakeWindow {
  isDestroyed: () => boolean;
  webContents: { send: (...args: unknown[]) => void };
}

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, RegisteredListener>(),
  sendToWindow: vi.fn((_id: string, _channel: string, _payload?: unknown) => true),
  translate: vi.fn(),
  addRecord: vi.fn(),
  /** 发起 IPC 的窗口名（模拟 `BrowserWindow.fromWebContents` + `getWindowName` 解析结果） */
  senderWindowName: undefined as string | undefined,
  /** 发起 IPC 的窗口 id：注册窗口名缺失时它决定发起方退回 `win#<id>` */
  senderWindowId: undefined as number | undefined,
  /** `BrowserWindow.fromId` 替身：仅未注册窗口直投路径会走到 */
  windowFromId: vi.fn((_id: number) => undefined as FakeWindow | undefined),
}));

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');
  const app = Object.assign(new EventEmitter(), {
    getName: () => 'Snapword',
    getPath: () => '/tmp/snapword-test',
    getVersion: () => '0.1.0',
  });
  return {
    app,
    ipcMain: {
      handle: (channel: string, listener: RegisteredListener) => {
        mocks.handlers.set(channel, listener);
      },
    },
    BrowserWindow: {
      fromWebContents: () => ({ id: mocks.senderWindowId }),
      fromId: (id: number) => mocks.windowFromId(id),
    },
  };
});

vi.mock('../../src/modules/log.module', () => {
  const scopedLogger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { getLogManager: () => ({ scoped: () => scopedLogger }) };
});

vi.mock('../../src/modules/window/window-registry', () => ({
  sendToWindow: mocks.sendToWindow,
  broadcast: vi.fn(),
  getWindowName: () => mocks.senderWindowName,
}));

vi.mock('../../src/services/translation.service', () => ({
  translationService: { translate: mocks.translate },
}));

vi.mock('../../src/services/config.service', () => ({
  configService: {
    getEffectiveModelRuntimeConfig: () => ({
      primary: {
        providerId: 'prov-openai',
        protocol: 'openai-compatible',
        baseUrl: 'http://x',
        modelId: 'gpt-4.1',
        apiKey: 'k',
      },
      judge: null,
      wordLookupMode: 'two-phase',
    }),
  },
}));

vi.mock('../../src/services/personas.service', () => ({
  personasService: {
    listPersonas: () => [],
    getActiveDefaultPersona: () => ({
      id: 'sys-default',
      name: '通用技术',
      prompt: '精通计算机科学与主流软硬件开发的技术专家',
    }),
  },
}));

vi.mock('../../src/services/term.service', () => ({ termService: { getRevision: () => 0 } }));

vi.mock('../../src/services/history.service', () => ({
  translationHistoryService: { addRecord: mocks.addRecord },
}));

import { app } from 'electron';
import {
  emitTranslationEvent,
  registerTranslationControllers,
} from '../../src/controllers/translation.controller';

interface DeferredTranslation {
  resolve: (result: TranslationResult) => void;
  reject: (error: unknown) => void;
  signal?: AbortSignal;
}

const pending: DeferredTranslation[] = [];

function queueTranslate(): void {
  mocks.translate.mockImplementationOnce(
    (_input: unknown, callbacks: { signal?: AbortSignal }) =>
      new Promise<TranslationResult>((resolve, reject) => {
        pending.push({ resolve, reject, signal: callbacks.signal });
      }),
  );
}

async function flush(): Promise<void> {
  for (let index = 0; index < 5; index += 1) {
    await Promise.resolve();
  }
}

const fakeEvent = { sender: { id: 1 } } as unknown as IpcMainInvokeEvent;

async function invoke(channel: string, data: unknown): Promise<unknown> {
  const listener = mocks.handlers.get(channel);
  if (!listener) throw new Error(`No handler registered for ${channel}`);
  const payload: TracedIpcPayload<unknown> = {
    __trace_carrier: {
      traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    },
    data,
  };
  return listener(fakeEvent, payload);
}

const sentenceResult: TranslationResult = { mode: 'sentence', data: { text: '你好世界' } };

describe('translation.controller 多窗口广播与退出中止', () => {
  beforeEach(() => {
    mocks.handlers.clear();
    mocks.sendToWindow.mockClear();
    mocks.translate.mockReset();
    mocks.addRecord.mockReset();
    mocks.senderWindowName = undefined;
    mocks.senderWindowId = undefined;
    mocks.windowFromId.mockReset();
    mocks.windowFromId.mockImplementation(() => undefined);
    pending.length = 0;
    registerTranslationControllers();
  });

  it('emitTranslationEvent 同时派发至存活的 CARD 与 HOME 窗口', () => {
    emitTranslationEvent(IPC_CHANNELS.TRANSLATION_EVENT_FINISH, { requestId: 'r1' });

    expect(mocks.sendToWindow.mock.calls).toEqual([
      [WINDOW_IDS.CARD, IPC_CHANNELS.TRANSLATION_EVENT_FINISH, { requestId: 'r1' }],
      [WINDOW_IDS.HOME, IPC_CHANNELS.TRANSLATION_EVENT_FINISH, { requestId: 'r1' }],
    ]);
  });

  it('翻译完成：事件双播 + 只落一条 completed 历史', async () => {
    queueTranslate();
    const response = await invoke(IPC_CHANNELS.TRANSLATION_TRANSLATE, {
      mode: 'sentence',
      text: 'controller broadcast check',
      requestId: 'req-broadcast',
      source: 'card',
    });

    expect(response).toMatchObject({ success: true, data: { requestId: 'req-broadcast' } });
    pending[0]?.resolve(sentenceResult);
    await flush();

    expect(mocks.addRecord).toHaveBeenCalledTimes(1);
    expect(mocks.addRecord).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'req-broadcast', status: 'completed', mode: 'sentence' }),
    );
    const finishCalls = mocks.sendToWindow.mock.calls.filter(
      ([, channel]) => channel === IPC_CHANNELS.TRANSLATION_EVENT_FINISH,
    );
    expect(finishCalls).toEqual([
      [
        WINDOW_IDS.CARD,
        IPC_CHANNELS.TRANSLATION_EVENT_FINISH,
        { requestId: 'req-broadcast', result: sentenceResult },
      ],
      [
        WINDOW_IDS.HOME,
        IPC_CHANNELS.TRANSLATION_EVENT_FINISH,
        { requestId: 'req-broadcast', result: sentenceResult },
      ],
    ]);
  });

  it('缓存命中 FINISH 只单播给发起方窗口，不再双播给另一窗口（spec #93 §5）', async () => {
    mocks.senderWindowName = WINDOW_IDS.HOME;
    queueTranslate();
    await invoke(IPC_CHANNELS.TRANSLATION_TRANSLATE, {
      mode: 'sentence',
      text: 'cache hit sender check',
      requestId: 'req-cache-1',
      source: 'home',
    });
    pending[0]?.resolve(sentenceResult);
    await flush();
    mocks.sendToWindow.mockClear();

    // 同指纹第二次触发 → 命中本次运行 LRU 缓存，FINISH 必须只回发起方 HOME
    await invoke(IPC_CHANNELS.TRANSLATION_TRANSLATE, {
      mode: 'sentence',
      text: 'cache hit sender check',
      requestId: 'req-cache-2',
      source: 'home',
    });
    await flush();

    expect(mocks.translate).toHaveBeenCalledTimes(1);
    expect(mocks.sendToWindow.mock.calls).toEqual([
      [
        WINDOW_IDS.HOME,
        IPC_CHANNELS.TRANSLATION_EVENT_FINISH,
        { requestId: 'req-cache-2', result: sentenceResult },
      ],
    ]);
  });

  it('未注册窗口发起的请求：双播之外再直投它自己的 webContents（直建卡片窗口回归）', async () => {
    // 无窗口名 + 有窗口 id：发起方在注册表之外（如 E2E 主进程直建的卡片窗口）
    mocks.senderWindowName = undefined;
    mocks.senderWindowId = 42;
    const send = vi.fn();
    mocks.windowFromId.mockImplementation(() => ({
      isDestroyed: () => false,
      webContents: { send },
    }));

    queueTranslate();
    await invoke(IPC_CHANNELS.TRANSLATION_TRANSLATE, {
      mode: 'sentence',
      text: 'unregistered sender check',
      requestId: 'req-unregistered',
      source: 'card',
    });
    pending[0]?.resolve(sentenceResult);
    await flush();

    expect(mocks.windowFromId).toHaveBeenCalledWith(42);
    // 注册窗口的 CARD + HOME 双播不变
    expect(
      mocks.sendToWindow.mock.calls.filter(
        ([, channel]) => channel === IPC_CHANNELS.TRANSLATION_EVENT_FINISH,
      ),
    ).toHaveLength(2);
    // 发起方自己再收一次（否则未注册窗口永远等不到任何结果事件）
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(IPC_CHANNELS.TRANSLATION_EVENT_FINISH, {
      requestId: 'req-unregistered',
      result: sentenceResult,
    });
  });

  it('注册窗口发起的请求不重复派发：不走 `BrowserWindow.fromId` 直投', async () => {
    mocks.senderWindowName = WINDOW_IDS.CARD;
    queueTranslate();
    await invoke(IPC_CHANNELS.TRANSLATION_TRANSLATE, {
      mode: 'sentence',
      text: 'registered sender check',
      requestId: 'req-registered',
      source: 'card',
    });
    pending[0]?.resolve(sentenceResult);
    await flush();

    expect(mocks.windowFromId).not.toHaveBeenCalled();
    expect(
      mocks.sendToWindow.mock.calls.filter(
        ([, channel]) => channel === IPC_CHANNELS.TRANSLATION_EVENT_FINISH,
      ),
    ).toHaveLength(2);
  });

  it('translation.abort：中止上游、ABORTED 双播、落 aborted 历史', async () => {
    queueTranslate();
    await invoke(IPC_CHANNELS.TRANSLATION_TRANSLATE, {
      mode: 'sentence',
      text: 'controller abort check',
      requestId: 'req-abort',
      source: 'home',
    });

    const response = await invoke(IPC_CHANNELS.TRANSLATION_ABORT, {
      requestId: 'req-abort',
      reason: 'user_stopped',
    });

    expect(response).toMatchObject({ success: true, data: { success: true } });
    expect(pending[0]?.signal?.aborted).toBe(true);
    expect(mocks.addRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'req-abort',
        status: 'aborted',
        abortReason: 'user_stopped',
        result: { mode: 'sentence', data: { text: '' } },
      }),
    );
    const abortedCalls = mocks.sendToWindow.mock.calls.filter(
      ([, channel]) => channel === IPC_CHANNELS.TRANSLATION_EVENT_ABORTED,
    );
    expect(abortedCalls).toHaveLength(2);
    expect(abortedCalls[0]).toEqual([
      WINDOW_IDS.CARD,
      IPC_CHANNELS.TRANSLATION_EVENT_ABORTED,
      { requestId: 'req-abort', reason: 'user_stopped' },
    ]);

    pending[0]?.reject(new AppError('翻译已取消', ErrorCode.TRANSLATION_ABORTED));
    await flush();
    expect(
      mocks.sendToWindow.mock.calls.filter(
        ([, channel]) => channel === IPC_CHANNELS.TRANSLATION_EVENT_ERROR,
      ),
    ).toHaveLength(0);
    expect(mocks.addRecord).toHaveBeenCalledTimes(1);
  });

  it('app_quit（before-quit）全量中止在途请求且不落库', async () => {
    queueTranslate();
    await invoke(IPC_CHANNELS.TRANSLATION_TRANSLATE, {
      mode: 'sentence',
      text: 'controller quit check',
      requestId: 'req-quit',
      source: 'card',
    });

    app.emit('before-quit');

    expect(pending[0]?.signal?.aborted).toBe(true);
    expect(mocks.addRecord).not.toHaveBeenCalled();
    expect(
      mocks.sendToWindow.mock.calls.filter(
        ([, channel]) => channel === IPC_CHANNELS.TRANSLATION_EVENT_ABORTED,
      ),
    ).toHaveLength(0);

    pending[0]?.reject(new AppError('翻译已取消', ErrorCode.TRANSLATION_ABORTED));
    await flush();
    expect(mocks.addRecord).not.toHaveBeenCalled();
  });
});
