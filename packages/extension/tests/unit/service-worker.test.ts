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

  postMessage(message: unknown): void {
    this.posted.push(message);
  }

  disconnect(): void {}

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
  const port = new FakePort();
  const runtimeMessages: RuntimeMessage[] = [];
  const runtimeListeners: RuntimeListener[] = [];

  const chromeMock = {
    runtime: {
      connectNative: vi.fn(() => port),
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
    commands: { onCommand: { addListener: vi.fn() } },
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
    port,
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
    const { chromeMock, port, runtimeMessages, send } = setupChrome();
    await loadServiceWorker();

    send({ type: 'popup:translate', tabId: 1 });
    send({ type: 'popup:translate', tabId: 1 });

    expect(chromeMock.runtime.connectNative).toHaveBeenCalledTimes(1);

    port.emitMessage(WELCOME);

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
    const { chromeMock, port, runtimeMessages, send } = setupChrome();
    chromeMock.tabs.get = vi.fn(async (tabId: number) => {
      port.emitDisconnect();
      return { id: tabId, url: 'https://example.com/article', title: 'Example Article' };
    });
    await loadServiceWorker();

    send({ type: 'popup:translate', tabId: 1 });
    port.emitMessage(WELCOME);

    await vi.waitFor(() => {
      expect(runtimeMessages.some((entry) => entry.message.type === 'sw:notice')).toBe(true);
    });

    expect(runtimeMessages.some((entry) => entry.message.type === 'sw:start')).toBe(false);
    expect(send({ type: 'popup:get-status', tabId: 1 })).toMatchObject({ translating: false });
  });
});
