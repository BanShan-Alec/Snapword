// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PopupStatus, PopupToServiceWorkerMessage } from '../../src/shared/extension-messages';

/**
 * popup 接线契约：没有活动标签页时不发 tabId: null，
 * 读取状态 / 触发动作失败时必须在 popup 上给出可见文案（不得产生未捕获拒绝）。
 */

const POPUP_MARKUP = `
  <p id="bridge-status"></p>
  <p id="translation-status"></p>
  <div>
    <button id="translate" type="button"></button>
    <button id="stop" type="button"></button>
    <button id="close" type="button"></button>
  </div>
  <p id="action-error" hidden></p>
`;

const STATUS: PopupStatus = {
  bridge: 'connected',
  bridgeMessage: null,
  appVersion: '1.0.0',
  translating: false,
  pendingSegments: 0,
};

interface PopupHarness {
  sent: PopupToServiceWorkerMessage[];
  sendMessage: ReturnType<typeof vi.fn>;
}

function setupChrome(options: {
  tabs?: { id?: number }[];
  sendMessage?: (message: PopupToServiceWorkerMessage) => Promise<unknown>;
}): PopupHarness {
  const sent: PopupToServiceWorkerMessage[] = [];
  const sendMessage = vi.fn(async (message: PopupToServiceWorkerMessage) => {
    sent.push(message);
    return options.sendMessage ? await options.sendMessage(message) : STATUS;
  });

  vi.stubGlobal('chrome', {
    tabs: { query: vi.fn(async () => options.tabs ?? [{ id: 1 }]) },
    runtime: { sendMessage },
  });

  return { sent, sendMessage };
}

async function loadPopup() {
  vi.resetModules();
  await import('../../src/popup/popup');
  // 入口处的首次 refresh 是 fire-and-forget：推进定时器与微任务让异步链走完
  await vi.advanceTimersByTimeAsync(0);
  await vi.advanceTimersByTimeAsync(0);
}

function errorText(): string {
  const element = document.getElementById('action-error') as HTMLElement;
  return element.hidden ? '' : (element.textContent ?? '');
}

beforeEach(() => {
  document.body.innerHTML = POPUP_MARKUP;
  vi.useFakeTimers({ shouldAdvanceTime: true });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('popup：没有活动标签页', () => {
  it('不向 service worker 发送 tabId 为 null 的请求', async () => {
    const { sendMessage } = setupChrome({ tabs: [] });

    await loadPopup();

    expect(sendMessage).not.toHaveBeenCalled();
  });
});

describe('popup：读取状态失败', () => {
  it('给出可见文案而不是静默失败', async () => {
    setupChrome({
      sendMessage: async () => {
        throw new Error('Extension context invalidated');
      },
    });

    await loadPopup();

    expect(errorText()).not.toBe('');
  });
});

describe('popup：触发动作失败', () => {
  it('给出可见文案，且不被后续轮询立刻清掉', async () => {
    const harness = setupChrome({
      sendMessage: async (message) => {
        if (message.type === 'popup:get-status') return STATUS;
        throw new Error('service worker unavailable');
      },
    });

    await loadPopup();
    (document.getElementById('translate') as HTMLButtonElement).click();

    await vi.waitFor(() => {
      expect(errorText()).not.toBe('');
    });
    expect(harness.sent.some((message) => message.type === 'popup:translate')).toBe(true);

    // 后续轮询读到正常状态也不得立刻抹掉这次失败反馈
    await vi.advanceTimersByTimeAsync(2000);
    expect(errorText()).not.toBe('');
  });
});
