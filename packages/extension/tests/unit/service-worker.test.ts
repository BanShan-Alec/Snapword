import { EXTENSION_BRIDGE_PROTOCOL_VERSION } from '@app/shared/schemas/extension-bridge';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ContentToServiceWorkerMessage,
  PopupToServiceWorkerMessage,
  ServiceWorkerToContentMessage,
} from '../../src/shared/extension-messages';

/**
 * MV3 service worker 的接线契约（chrome API 全部用假实现）：
 * 会话层未建立时的分段反馈、并发触发只建一条桥接连接、连接异常与 await 期间的断开。
 */

interface RuntimeMessage {
  tabId: number;
  message: ServiceWorkerToContentMessage;
  frameId?: number;
}

type RuntimeListener = (
  message: ContentToServiceWorkerMessage | PopupToServiceWorkerMessage,
  sender: { tab?: { id?: number }; frameId?: number },
  sendResponse: (response?: unknown) => void,
) => boolean | void;

class FakePort {
  readonly posted: unknown[] = [];
  private readonly messageListeners: ((message: unknown) => void)[] = [];
  private readonly disconnectListeners: (() => void)[] = [];

  readonly onMessage = {
    addListener: (listener: (message: unknown) => void): void => {
      this.messageListeners.push(listener);
    },
  };

  readonly onDisconnect = {
    addListener: (listener: () => void): void => {
      this.disconnectListeners.push(listener);
    },
  };

  disconnectCalls = 0;

  postMessage(message: unknown): void {
    this.posted.push(message);
  }

  disconnect(): void {
    this.disconnectCalls += 1;
  }

  emitMessage(message: unknown): void {
    for (const listener of this.messageListeners) listener(message);
  }

  emitDisconnect(): void {
    for (const listener of this.disconnectListeners) listener();
  }
}

const WELCOME = {
  type: 'bridge.welcome',
  protocol: EXTENSION_BRIDGE_PROTOCOL_VERSION,
  appVersion: '1.0.0',
  capabilities: ['translate', 'history'],
};

function setupChrome() {
  const ports: FakePort[] = [];
  const runtimeMessages: RuntimeMessage[] = [];
  const runtimeListeners: RuntimeListener[] = [];
  const commandListeners: ((command: string) => void)[] = [];

  const chromeMock = {
    runtime: {
      connectNative: vi.fn(() => {
        const nextPort = new FakePort();
        ports.push(nextPort);
        return nextPort;
      }),
      getManifest: vi.fn(() => ({ version: '0.1.0' })),
      lastError: undefined as { message?: string } | undefined,
      onMessage: {
        addListener: (listener: RuntimeListener) => {
          runtimeListeners.push(listener);
        },
      },
    },
    tabs: {
      sendMessage: vi.fn(
        async (
          tabId: number,
          message: ServiceWorkerToContentMessage,
          options?: { frameId?: number },
        ) => {
          runtimeMessages.push({ tabId, message, frameId: options?.frameId });
        },
      ),
      get: vi.fn(async (tabId: number) => ({
        id: tabId,
        url: 'https://example.com/article',
        title: 'Example Article',
      })),
      query: vi.fn(async () => [{ id: 1 }]),
      onRemoved: { addListener: vi.fn() },
    },
    commands: {
      onCommand: {
        addListener: (listener: (command: string) => void) => {
          commandListeners.push(listener);
        },
      },
    },
    storage: {
      local: {
        get: vi.fn(async () => ({}) as Record<string, unknown>),
        set: vi.fn(async () => {}),
      },
    },
  };

  vi.stubGlobal('chrome', chromeMock);

  return {
    chromeMock,
    get port(): FakePort {
      let current = ports[0];
      if (!current) {
        current = new FakePort();
        ports.push(current);
      }
      return current;
    },
    ports,
    runtimeMessages,
    send(message: ContentToServiceWorkerMessage | PopupToServiceWorkerMessage, sender = {}) {
      const listener = runtimeListeners[0];
      if (!listener) throw new Error('service worker 未注册 runtime.onMessage 监听');
      let response: unknown;
      listener(message, sender, (value) => {
        response = value;
      });
      return response;
    },
    emitCommand(command: string) {
      const listener = commandListeners[0];
      if (!listener) throw new Error('service worker 未注册 commands.onCommand 监听');
      listener(command);
    },
  };
}

async function loadServiceWorker() {
  vi.resetModules();
  await import('../../src/background/service-worker');
}

beforeEach(() => {
  vi.unstubAllGlobals();
});

describe('service worker：会话层尚未建立时的分段反馈', () => {
  it('sessions 为 null 时回一条明确失败，不让页面占位永久空白', async () => {
    const { runtimeMessages, send } = setupChrome();
    await loadServiceWorker();

    send(
      { type: 'cs:segment', requestId: 'r1', text: 'first paragraph' },
      { tab: { id: 7 }, frameId: 0 },
    );

    expect(runtimeMessages).toEqual([
      {
        tabId: 7,
        frameId: 0,
        message: {
          type: 'sw:error',
          requestId: 'r1',
          code: 'TRANSLATION_ABORTED',
          userMessage: '翻译已取消。',
          retryable: false,
        },
      },
    ]);
  });

  it('拿不到标签页时无处可回，直接忽略', async () => {
    const { runtimeMessages, send } = setupChrome();
    await loadServiceWorker();

    send({ type: 'cs:segment', requestId: 'r1', text: 'first paragraph' }, {});

    expect(runtimeMessages).toEqual([]);
  });
});

describe('service worker：并发触发只建一条桥接连接', () => {
  it('握手未完成时再次触发复用进行中的连接建立', async () => {
    const { chromeMock, ports, runtimeMessages, send } = setupChrome();
    await loadServiceWorker();

    send({ type: 'popup:translate', tabId: 1 });
    send({ type: 'popup:translate', tabId: 1 });

    expect(chromeMock.runtime.connectNative).toHaveBeenCalledTimes(1);

    ports[0]?.emitMessage(WELCOME);

    await vi.waitFor(() => {
      expect(runtimeMessages.some((entry) => entry.message.type === 'sw:start')).toBe(true);
    });
  });
});

describe('service worker：连接异常与 await 期间的断开', () => {
  it('连接建立抛出非宿主未注册异常时提示用户，不产生未处理拒绝', async () => {
    const { chromeMock, runtimeMessages, send } = setupChrome();
    chromeMock.runtime.getManifest = vi.fn(() => {
      throw new Error('manifest unavailable');
    });
    await loadServiceWorker();

    send({ type: 'popup:translate', tabId: 1 });

    await vi.waitFor(() => {
      expect(runtimeMessages).toEqual([
        {
          tabId: 1,
          frameId: undefined,
          message: { type: 'sw:notice', message: '无法连接 Snapword 桌面端。' },
        },
      ]);
    });
  });

  it('等待页面信息期间桥接断开：不再建会话、不把标签页标记为已翻译', async () => {
    const { chromeMock, ports, runtimeMessages, send } = setupChrome();
    chromeMock.tabs.get = vi.fn(async (tabId: number) => {
      ports[0]?.emitDisconnect();
      return { id: tabId, url: 'https://example.com/article', title: 'Example Article' };
    });
    await loadServiceWorker();

    send({ type: 'popup:translate', tabId: 1 });
    ports[0]?.emitMessage(WELCOME);

    await vi.waitFor(() => {
      expect(runtimeMessages.some((entry) => entry.message.type === 'sw:notice')).toBe(true);
    });

    expect(runtimeMessages.some((entry) => entry.message.type === 'sw:start')).toBe(false);
    expect(send({ type: 'popup:get-status', tabId: 1 })).toMatchObject({ translating: false });
  });
});

describe('service worker：手动唤起与 30 秒冷启动轮询状态机', () => {
  it('从 app-not-running 进入 launching，每 1.5s 轮询且屏蔽中间失败，连上后转 connected 且绝不发 sw:start', async () => {
    vi.useFakeTimers();
    try {
      const { chromeMock, ports, runtimeMessages, send } = setupChrome();
      await loadServiceWorker();

      let attempt = 0;
      chromeMock.runtime.connectNative = vi.fn(() => {
        attempt += 1;
        const nextPort = new FakePort();
        ports.push(nextPort);
        if (attempt === 1) {
          queueMicrotask(() =>
            nextPort.emitMessage({
              type: 'translate.error',
              requestId: 'bridge',
              code: 'BRIDGE_APP_NOT_RUNNING',
              message: 'not running',
              retryable: false,
            }),
          );
        } else if (attempt === 2) {
          // 中间态：宿主尚未完成注册
          throw new Error('Specified native messaging host not found.');
        } else if (attempt === 3) {
          // 第 3 次探测时先回 app-not-running，验证仍保持 launching
          queueMicrotask(() =>
            nextPort.emitMessage({
              type: 'translate.error',
              requestId: 'bridge',
              code: 'BRIDGE_APP_NOT_RUNNING',
              message: 'still booting',
              retryable: false,
            }),
          );
        } else {
          // 第 4 次探测成功握手
          queueMicrotask(() => nextPort.emitMessage(WELCOME));
        }
        return nextPort;
      });

      // 先触发一次普通连接，进入 app-not-running
      send({ type: 'popup:translate', tabId: 1 });
      await vi.advanceTimersByTimeAsync(0);
      expect(send({ type: 'popup:get-status', tabId: 1 })).toMatchObject({
        bridge: 'app-not-running',
      });
      runtimeMessages.length = 0;

      // 用户点击「启动 Snapword」
      const launchResponse = send({ type: 'popup:launch-app' });
      expect(launchResponse).toMatchObject({
        bridge: 'launching',
        bridgeMessage: '正在启动 Snapword，请稍候…',
      });
      expect(chromeMock.runtime.connectNative).toHaveBeenCalledTimes(1);

      // 1.5s 第一次轮询：宿主未注册，对外仍保持 launching
      await vi.advanceTimersByTimeAsync(1_500);
      expect(chromeMock.runtime.connectNative).toHaveBeenCalledTimes(2);
      expect(send({ type: 'popup:get-status', tabId: 1 })).toMatchObject({
        bridge: 'launching',
        bridgeMessage: '正在启动 Snapword，请稍候…',
      });

      // 3.0s 第二次轮询：app-not-running，对外仍保持 launching
      await vi.advanceTimersByTimeAsync(1_500);
      expect(chromeMock.runtime.connectNative).toHaveBeenCalledTimes(3);
      expect(send({ type: 'popup:get-status', tabId: 1 })).toMatchObject({
        bridge: 'launching',
        bridgeMessage: '正在启动 Snapword，请稍候…',
      });

      // 4.5s 第三次轮询：握手成功，转为 connected 且绝不发 sw:start
      await vi.advanceTimersByTimeAsync(1_500);
      expect(chromeMock.runtime.connectNative).toHaveBeenCalledTimes(4);
      expect(send({ type: 'popup:get-status', tabId: 1 })).toMatchObject({
        bridge: 'connected',
        appVersion: '1.0.0',
        translating: false,
      });
      expect(runtimeMessages.some((entry) => entry.message.type === 'sw:start')).toBe(false);

      // 后续不再继续轮询，也不触发超时覆盖
      await vi.advanceTimersByTimeAsync(30_000);
      expect(chromeMock.runtime.connectNative).toHaveBeenCalledTimes(4);
      expect(send({ type: 'popup:get-status', tabId: 1 })).toMatchObject({
        bridge: 'connected',
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('从 host-not-registered 触发 launching 并可在注册就绪后成功重连', async () => {
    vi.useFakeTimers();
    try {
      const { chromeMock, ports, send } = setupChrome();
      let registered = false;
      chromeMock.runtime.connectNative = vi.fn(() => {
        if (!registered) {
          throw new Error('Specified native messaging host not found.');
        }
        const nextPort = new FakePort();
        ports.push(nextPort);
        queueMicrotask(() => nextPort.emitMessage(WELCOME));
        return nextPort;
      });
      await loadServiceWorker();

      send({ type: 'popup:translate', tabId: 1 });
      await vi.advanceTimersByTimeAsync(0);
      expect(send({ type: 'popup:get-status', tabId: 1 })).toMatchObject({
        bridge: 'host-not-registered',
      });

      expect(send({ type: 'popup:launch-app' })).toMatchObject({
        bridge: 'launching',
        bridgeMessage: '正在启动 Snapword，请稍候…',
      });

      registered = true;
      await vi.advanceTimersByTimeAsync(1_500);
      expect(send({ type: 'popup:get-status', tabId: 1 })).toMatchObject({
        bridge: 'connected',
        appVersion: '1.0.0',
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('30 秒总窗口超时后退出 launching 并展示失败引导，且允许重新点击重试', async () => {
    vi.useFakeTimers();
    try {
      const { chromeMock, send } = setupChrome();
      chromeMock.runtime.connectNative = vi.fn(() => {
        throw new Error('Specified native messaging host not found.');
      });
      await loadServiceWorker();

      send({ type: 'popup:launch-app' });
      expect(send({ type: 'popup:get-status', tabId: 1 })).toMatchObject({
        bridge: 'launching',
      });

      // 29.9s 仍处于 launching
      await vi.advanceTimersByTimeAsync(29_999);
      expect(send({ type: 'popup:get-status', tabId: 1 })).toMatchObject({
        bridge: 'launching',
      });

      // 30s 超时退出 launching，回落为最近一次真实状态并携带清晰引导
      await vi.advanceTimersByTimeAsync(1);
      expect(send({ type: 'popup:get-status', tabId: 1 })).toMatchObject({
        bridge: 'host-not-registered',
        bridgeMessage:
          '启动等待超时，未能连接 Snapword 桌面端。请确认已安装 Snapword 并在系统弹窗中允许打开，也可以手动启动后重试。',
      });
      const probesInFirstCycle = chromeMock.runtime.connectNative.mock.calls.length;
      expect(probesInFirstCycle).toBe(19);

      // 超时后停止轮询
      await vi.advanceTimersByTimeAsync(10_000);
      expect(chromeMock.runtime.connectNative).toHaveBeenCalledTimes(probesInFirstCycle);

      // 允许重新点击进入新一轮 launching
      expect(send({ type: 'popup:launch-app' })).toMatchObject({
        bridge: 'launching',
        bridgeMessage: '正在启动 Snapword，请稍候…',
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('launching 期间重复收到 popup:launch-app 幂等复用当前窗口，不重置计时器也不并发轮询', async () => {
    vi.useFakeTimers();
    try {
      const { chromeMock, send } = setupChrome();
      chromeMock.runtime.connectNative = vi.fn(() => {
        const nextPort = new FakePort();
        queueMicrotask(() =>
          nextPort.emitMessage({
            type: 'translate.error',
            requestId: 'bridge',
            code: 'BRIDGE_APP_NOT_RUNNING',
            message: 'not running',
            retryable: false,
          }),
        );
        return nextPort;
      });
      await loadServiceWorker();

      send({ type: 'popup:launch-app' });
      await vi.advanceTimersByTimeAsync(15_000);
      const callsBeforeRepeat = chromeMock.runtime.connectNative.mock.calls.length;

      // 15 秒时重复触发，不得重置 30 秒截止时间
      expect(send({ type: 'popup:launch-app' })).toMatchObject({
        bridge: 'launching',
      });
      expect(chromeMock.runtime.connectNative).toHaveBeenCalledTimes(callsBeforeRepeat);

      // 再推进 15 秒（总计 30 秒）即应超时退出
      await vi.advanceTimersByTimeAsync(15_000);
      expect(send({ type: 'popup:get-status', tabId: 1 })).toMatchObject({
        bridge: 'app-not-running',
        bridgeMessage:
          '启动等待超时，未能连接 Snapword 桌面端。请确认已安装 Snapword 并在系统弹窗中允许打开，也可以手动启动后重试。',
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('已处于 connected 时收到 popup:launch-app 直接返回 connected', async () => {
    const { ports, send } = setupChrome();
    await loadServiceWorker();

    send({ type: 'popup:translate', tabId: 1 });
    ports[0]?.emitMessage(WELCOME);
    await vi.waitFor(() => {
      expect(send({ type: 'popup:get-status', tabId: 1 })).toMatchObject({ bridge: 'connected' });
    });

    expect(send({ type: 'popup:launch-app' })).toMatchObject({
      bridge: 'connected',
      appVersion: '1.0.0',
    });
  });

  it('Alt+T 在 launching 态只提示正在启动，在未运行/未注册态提示点击「启动 Snapword」', async () => {
    vi.useFakeTimers();
    try {
      const { chromeMock, runtimeMessages, send, emitCommand } = setupChrome();
      chromeMock.runtime.connectNative = vi.fn(() => {
        throw new Error('Specified native messaging host not found.');
      });
      await loadServiceWorker();

      // 未注册态按 Alt+T
      emitCommand('translate-page');
      await vi.advanceTimersByTimeAsync(0);
      expect(runtimeMessages).toContainEqual({
        tabId: 1,
        frameId: undefined,
        message: {
          type: 'sw:notice',
          message:
            '未检测到 Snapword 桥接宿主，请在扩展弹窗中点击「启动 Snapword」，或手动安装并启动桌面端完成注册后重试。',
        },
      });

      // launching 态按 Alt+T 不发起额外 connectNative，只提示正在启动
      runtimeMessages.length = 0;
      send({ type: 'popup:launch-app' });
      const callsAfterLaunch = chromeMock.runtime.connectNative.mock.calls.length;

      emitCommand('translate-page');
      await vi.advanceTimersByTimeAsync(0);
      expect(chromeMock.runtime.connectNative).toHaveBeenCalledTimes(callsAfterLaunch);
      expect(runtimeMessages).toEqual([
        {
          tabId: 1,
          frameId: undefined,
          message: {
            type: 'sw:notice',
            message: '正在启动 Snapword，请稍候…',
          },
        },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('在途握手跨过 30 秒截止线时立即超时退出，过期探测结果不覆盖超时引导', async () => {
    vi.useFakeTimers();
    try {
      const { chromeMock, ports, send } = setupChrome();
      let probe = 0;
      chromeMock.runtime.connectNative = vi.fn(() => {
        probe += 1;
        const nextPort = new FakePort();
        ports.push(nextPort);
        // 第 19 次探测（28.5s）挂起不响应，模拟握手超时跨过 30s 窗口
        if (probe < 19) {
          queueMicrotask(() =>
            nextPort.emitMessage({
              type: 'translate.error',
              requestId: 'bridge',
              code: 'BRIDGE_APP_NOT_RUNNING',
              message: 'not running',
              retryable: false,
            }),
          );
        }
        return nextPort;
      });
      await loadServiceWorker();

      send({ type: 'popup:launch-app' });
      await vi.advanceTimersByTimeAsync(28_500);
      expect(chromeMock.runtime.connectNative).toHaveBeenCalledTimes(19);
      expect(send({ type: 'popup:get-status', tabId: 1 })).toMatchObject({ bridge: 'launching' });

      // 30s 总窗口耗尽时立即退出 launching、释放超时在途端口并展示超时引导
      await vi.advanceTimersByTimeAsync(1_500);
      expect(ports[18]?.disconnectCalls).toBe(1);
      expect(send({ type: 'popup:get-status', tabId: 1 })).toMatchObject({
        bridge: 'app-not-running',
        bridgeMessage:
          '启动等待超时，未能连接 Snapword 桌面端。请确认已安装 Snapword 并在系统弹窗中允许打开，也可以手动启动后重试。',
      });

      // 过期探测在超时后才返回 welcome，不得覆盖超时状态
      ports[18]?.emitMessage(WELCOME);
      await vi.advanceTimersByTimeAsync(0);
      expect(send({ type: 'popup:get-status', tabId: 1 })).toMatchObject({
        bridge: 'app-not-running',
        bridgeMessage:
          '启动等待超时，未能连接 Snapword 桌面端。请确认已安装 Snapword 并在系统弹窗中允许打开，也可以手动启动后重试。',
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('探测遇到 protocol-mismatch 或 capability-missing 终态错误时立即早停并保留真实文案', async () => {
    const cases = [
      {
        welcome: {
          type: 'bridge.welcome',
          protocol: '2.0',
          appVersion: '9.9.9',
          capabilities: ['translate'],
          compatible: false,
        },
        expectedState: 'protocol-mismatch',
        expectedMessage: '扩展与 Snapword 版本不兼容，请更新扩展或桌面端。',
      },
      {
        welcome: {
          type: 'bridge.welcome',
          protocol: EXTENSION_BRIDGE_PROTOCOL_VERSION,
          appVersion: '0.9.0',
          capabilities: ['history'],
        },
        expectedState: 'capability-missing',
        expectedMessage: '当前 Snapword 版本不支持网页翻译能力，请更新桌面端。',
      },
    ];

    for (const item of cases) {
      vi.useFakeTimers();
      try {
        const { chromeMock, send } = setupChrome();
        chromeMock.runtime.connectNative = vi.fn(() => {
          const nextPort = new FakePort();
          queueMicrotask(() => nextPort.emitMessage(item.welcome));
          return nextPort;
        });
        await loadServiceWorker();

        send({ type: 'popup:launch-app' });
        await vi.advanceTimersByTimeAsync(1_500);

        expect(send({ type: 'popup:get-status', tabId: 1 })).toMatchObject({
          bridge: item.expectedState,
          bridgeMessage: item.expectedMessage,
        });

        const callsAfterEarlyStop = chromeMock.runtime.connectNative.mock.calls.length;
        expect(callsAfterEarlyStop).toBe(1);

        // 推进超过 30 秒：不再继续轮询，且真实文案不被超时文案覆写
        await vi.advanceTimersByTimeAsync(35_000);
        expect(chromeMock.runtime.connectNative).toHaveBeenCalledTimes(1);
        expect(send({ type: 'popup:get-status', tabId: 1 })).toMatchObject({
          bridge: item.expectedState,
          bridgeMessage: item.expectedMessage,
        });
      } finally {
        vi.useRealTimers();
      }
    }
  });

  it('冷启动探测失败时不提前创建 TranslationSessionManager（cs:segment 返回 sw:error 而非 sw:stop）', async () => {
    vi.useFakeTimers();
    try {
      const { chromeMock, runtimeMessages, send } = setupChrome();
      chromeMock.runtime.connectNative = vi.fn(() => {
        const nextPort = new FakePort();
        queueMicrotask(() =>
          nextPort.emitMessage({
            type: 'translate.error',
            requestId: 'bridge',
            code: 'BRIDGE_APP_NOT_RUNNING',
            message: 'not running',
            retryable: false,
          }),
        );
        return nextPort;
      });
      await loadServiceWorker();

      send({ type: 'popup:translate', tabId: 1 });
      await vi.advanceTimersByTimeAsync(0);
      expect(send({ type: 'popup:get-status', tabId: 1 })).toMatchObject({
        bridge: 'app-not-running',
      });
      runtimeMessages.length = 0;

      send(
        { type: 'cs:segment', requestId: 'r-cold', text: 'hello' },
        { tab: { id: 1 }, frameId: 0 },
      );

      expect(runtimeMessages).toEqual([
        {
          tabId: 1,
          frameId: 0,
          message: {
            type: 'sw:error',
            requestId: 'r-cold',
            code: 'TRANSLATION_ABORTED',
            userMessage: '翻译已取消。',
            retryable: false,
          },
        },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });
});
