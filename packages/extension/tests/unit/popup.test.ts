// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CUSTOM_PROTOCOL_SCHEME } from '@app/shared/constants/custom-protocol';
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
    <button id="launch" type="button" hidden>启动 Snapword</button>
    <button id="translate" type="button"></button>
    <button id="stop" type="button"></button>
    <button id="close" type="button"></button>
  </div>
  <p id="action-error" hidden></p>
`;

/** popup 上的可见文案（与 popup.ts 的常量保持一致，测试只断言用户看到什么）。 */
const STATUS_FAILED_TEXT = '读取状态失败，请稍后重试。';
const ACTION_FAILED_TEXT = '操作失败，请稍后重试。';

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
  query?: () => Promise<{ id?: number }[]>;
  sendMessage?: (message: PopupToServiceWorkerMessage) => Promise<unknown>;
}): PopupHarness {
  const sent: PopupToServiceWorkerMessage[] = [];
  const sendMessage = vi.fn(async (message: PopupToServiceWorkerMessage) => {
    sent.push(message);
    return options.sendMessage ? await options.sendMessage(message) : STATUS;
  });

  vi.stubGlobal('chrome', {
    tabs: {
      query: vi.fn(options.query ?? (async () => options.tabs ?? [{ id: 1 }])),
    },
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

/** 走完 click 触发的异步链，但不让 500ms 轮询到点（推进 0ms）。 */
async function settle(): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await vi.advanceTimersByTimeAsync(0);
  }
}

function clickTranslate(): void {
  (document.getElementById('translate') as HTMLButtonElement).click();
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

/**
 * 动作失败与状态读取失败必须分开反馈：
 * 动作已成功发出后，随后的读状态失败只算「读取状态失败」，
 * 不能显示「操作失败」、也不能让这条反馈被轮询粘住。
 *
 * 这几组用例用不随真实时间推进的假定时器，保证 click 之后、断言之前不会混入轮询请求。
 * 未捕获拒绝由 vitest 在运行期上报（Unhandled Rejection 会让整次运行失败），
 * 因此这里断言「给出了可见文案」即可证明 reject 已被捕获。
 */
describe('popup：动作成功但随后读取状态失败', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it('只反馈读取状态失败，且后续轮询能清掉这条反馈', async () => {
    let queryBroken = false;
    const harness = setupChrome({
      query: async () => {
        if (queryBroken) throw new Error('tabs.query failed');
        return [{ id: 1 }];
      },
      sendMessage: async (message) => {
        // 动作已成功发出；紧随其后的读状态在取活动标签页时失败
        if (message.type !== 'popup:get-status') queryBroken = true;
        return STATUS;
      },
    });

    await loadPopup();
    const sentBeforeClick = harness.sent.length;
    clickTranslate();
    await settle();

    expect(errorText()).toBe(STATUS_FAILED_TEXT);
    // 动作确实已发出；随后的读状态在发出请求前就失败
    expect(harness.sent.slice(sentBeforeClick)).toEqual([{ type: 'popup:translate', tabId: 1 }]);

    // 不是动作失败：读状态恢复后，下一次轮询必须把这条反馈清掉
    queryBroken = false;
    await vi.advanceTimersByTimeAsync(2000);
    expect(errorText()).toBe('');
  });

  it('读状态时 service worker 异常同样只反馈读取状态失败', async () => {
    let statusBroken = false;
    const harness = setupChrome({
      sendMessage: async (message) => {
        if (message.type === 'popup:get-status') {
          if (statusBroken) throw new Error('Extension context invalidated');
          return STATUS;
        }
        statusBroken = true;
        return STATUS;
      },
    });

    await loadPopup();
    const sentBeforeClick = harness.sent.length;
    clickTranslate();
    await settle();

    expect(errorText()).toBe(STATUS_FAILED_TEXT);
    expect(harness.sent.slice(sentBeforeClick)).toEqual([
      { type: 'popup:translate', tabId: 1 },
      { type: 'popup:get-status', tabId: 1 },
    ]);

    statusBroken = false;
    await vi.advanceTimersByTimeAsync(2000);
    expect(errorText()).toBe('');
  });
});

describe('popup：动作发送失败', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it('反馈操作失败、不再读取状态，且不被后续轮询立刻清掉', async () => {
    const harness = setupChrome({
      sendMessage: async (message) => {
        if (message.type === 'popup:get-status') return STATUS;
        throw new Error('service worker unavailable');
      },
    });

    await loadPopup();
    const sentBeforeClick = harness.sent.length;
    clickTranslate();
    await settle();

    expect(errorText()).toBe(ACTION_FAILED_TEXT);
    expect(harness.sent.slice(sentBeforeClick)).toEqual([{ type: 'popup:translate', tabId: 1 }]);

    // 动作失败的反馈不得被后续轮询立刻抹掉
    await vi.advanceTimersByTimeAsync(2000);
    expect(errorText()).toBe(ACTION_FAILED_TEXT);
  });
});

describe('popup：读取活动标签页失败', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it('读状态时给出可见文案而不是未捕获拒绝', async () => {
    const harness = setupChrome({
      query: async () => {
        throw new Error('tabs.query failed');
      },
    });

    await loadPopup();

    expect(errorText()).toBe(STATUS_FAILED_TEXT);
    expect(harness.sendMessage).not.toHaveBeenCalled();
  });

  it('触发动作时按动作失败给出可见文案而不是未捕获拒绝', async () => {
    const harness = setupChrome({
      query: async () => {
        throw new Error('tabs.query failed');
      },
    });

    await loadPopup();
    clickTranslate();
    await settle();

    expect(errorText()).toBe(ACTION_FAILED_TEXT);
    expect(harness.sendMessage).not.toHaveBeenCalled();
  });
});

describe('popup：手动唤起 snapword://open 与冷启动等待态', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('app-not-running 与 host-not-registered 态显示「启动 Snapword」按钮，其他态隐藏', async () => {
    let current: PopupStatus = {
      ...STATUS,
      bridge: 'app-not-running',
      bridgeMessage:
        '未检测到 Snapword 桌面端正在运行，请在扩展弹窗中点击「启动 Snapword」，或手动启动桌面端后重试。',
    };
    setupChrome({ sendMessage: async () => current });

    await loadPopup();
    const launchButton = document.getElementById('launch') as HTMLButtonElement;
    expect(launchButton.hidden).toBe(false);
    expect(launchButton.disabled).toBe(false);
    expect(launchButton.textContent).toBe('启动 Snapword');

    current = {
      ...STATUS,
      bridge: 'host-not-registered',
      bridgeMessage:
        '未检测到 Snapword 桥接宿主，请在扩展弹窗中点击「启动 Snapword」，或手动安装并启动桌面端完成注册后重试。',
    };
    await vi.advanceTimersByTimeAsync(500);
    expect(launchButton.hidden).toBe(false);
    expect(launchButton.disabled).toBe(false);

    for (const bridge of [
      'idle',
      'connecting',
      'connected',
      'protocol-mismatch',
      'capability-missing',
      'disconnected',
    ] as const) {
      current = { ...STATUS, bridge, bridgeMessage: null };
      await vi.advanceTimersByTimeAsync(500);
      expect(launchButton.hidden).toBe(true);
    }
  });

  it('点击按钮先通知后台进入 launching，收到应答后再通过 <a href="snapword://open"> 唤起且不残留节点', async () => {
    const events: string[] = [];
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      events.push(`anchor:${this.getAttribute('href')}`);
    });
    let resolveLaunch!: (status: PopupStatus) => void;
    const launchingStatus: PopupStatus = {
      ...STATUS,
      bridge: 'launching',
      bridgeMessage: '正在启动 Snapword，请稍候…',
      appVersion: null,
    };
    let current: PopupStatus = {
      ...STATUS,
      bridge: 'app-not-running',
      bridgeMessage: '桌面端未运行',
      appVersion: null,
    };

    setupChrome({
      sendMessage: async (message) => {
        if (message.type === 'popup:translate') {
          events.push('send:popup:translate');
        }
        if (message.type === 'popup:launch-app') {
          events.push('send:popup:launch-app');
          return new Promise<PopupStatus>((resolve) => {
            resolveLaunch = resolve;
          });
        }
        return current;
      },
    });

    await loadPopup();
    const launchButton = document.getElementById('launch') as HTMLButtonElement;
    const translateButton = document.getElementById('translate') as HTMLButtonElement;
    launchButton.click();

    // 应答未返回前已禁用防连点，且尚未触发 snapword://open
    expect(launchButton.disabled).toBe(true);
    expect(clickSpy).not.toHaveBeenCalled();
    expect(events).toEqual(['send:popup:launch-app']);

    // 后台应答 launching 后再触发协议唤起
    current = launchingStatus;
    resolveLaunch(launchingStatus);
    await settle();

    expect(events).toEqual(['send:popup:launch-app', 'anchor:snapword://open']);
    expect(document.querySelector('a[href="snapword://open"]')).toBeNull();
    expect(document.getElementById('bridge-status')?.textContent).toBe(
      '正在启动 Snapword，请稍候…',
    );
    expect(document.getElementById('bridge-status')?.getAttribute('data-state')).toBe('launching');
    expect(launchButton.hidden).toBe(false);
    expect(launchButton.disabled).toBe(true);
    expect(translateButton.disabled).toBe(true);

    // 轮询切为 connected 后恢复可翻译态，不自动发 popup:translate
    current = STATUS;
    await vi.advanceTimersByTimeAsync(500);
    expect(launchButton.hidden).toBe(true);
    expect(translateButton.disabled).toBe(false);
    expect(document.getElementById('bridge-status')?.textContent).toBe(
      '已连接 Snapword 桌面端（v1.0.0）',
    );
    expect(events).not.toContain('send:popup:translate');
  });

  it('后台在启动前已 connected 时，不触发 snapword://open 弹窗', async () => {
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    setupChrome({
      sendMessage: async (message) => {
        if (message.type === 'popup:launch-app') return STATUS;
        return { ...STATUS, bridge: 'app-not-running', appVersion: null };
      },
    });

    await loadPopup();
    (document.getElementById('launch') as HTMLButtonElement).click();
    await settle();

    expect(clickSpy).not.toHaveBeenCalled();
    expect((document.getElementById('launch') as HTMLButtonElement).hidden).toBe(true);
  });

  it('通知后台失败时不触发 snapword://open，展示错误并允许再次点击', async () => {
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    setupChrome({
      sendMessage: async (message) => {
        if (message.type === 'popup:launch-app') {
          throw new Error('service worker unavailable');
        }
        return { ...STATUS, bridge: 'app-not-running', appVersion: null };
      },
    });

    await loadPopup();
    const launchButton = document.getElementById('launch') as HTMLButtonElement;
    launchButton.click();
    await settle();

    expect(clickSpy).not.toHaveBeenCalled();
    expect(errorText()).toBe(ACTION_FAILED_TEXT);
    expect(launchButton.disabled).toBe(false);
    expect(launchButton.textContent).toBe('启动 Snapword');
  });

  it('launching 超时失败后展示引导文案并重新允许点击重试', async () => {
    const timeoutMessage =
      '启动等待超时，未能连接 Snapword 桌面端。请确认已安装 Snapword 并在系统弹窗中允许打开，也可以手动启动后重试。';
    let current: PopupStatus = {
      ...STATUS,
      bridge: 'launching',
      bridgeMessage: '正在启动 Snapword，请稍候…',
      appVersion: null,
    };
    setupChrome({ sendMessage: async () => current });

    await loadPopup();
    const launchButton = document.getElementById('launch') as HTMLButtonElement;
    const translateButton = document.getElementById('translate') as HTMLButtonElement;
    expect(launchButton.disabled).toBe(true);
    expect(translateButton.disabled).toBe(true);

    current = {
      ...STATUS,
      bridge: 'app-not-running',
      bridgeMessage: timeoutMessage,
      appVersion: null,
    };
    await vi.advanceTimersByTimeAsync(500);

    expect(document.getElementById('bridge-status')?.textContent).toBe(timeoutMessage);
    expect(launchButton.hidden).toBe(false);
    expect(launchButton.disabled).toBe(false);
    expect(launchButton.textContent).toBe('启动 Snapword');
    expect(translateButton.disabled).toBe(false);
  });

  it('popup:launch-app 应答未返回期间，500ms 轮询不会覆盖禁用态防连点', async () => {
    let resolveLaunch!: (status: PopupStatus) => void;
    const launchingStatus: PopupStatus = {
      ...STATUS,
      bridge: 'launching',
      bridgeMessage: '正在启动 Snapword，请稍候…',
      appVersion: null,
    };
    setupChrome({
      sendMessage: async (message) => {
        if (message.type === 'popup:launch-app') {
          return new Promise<PopupStatus>((resolve) => {
            resolveLaunch = resolve;
          });
        }
        return { ...STATUS, bridge: 'app-not-running', appVersion: null };
      },
    });

    await loadPopup();
    const launchButton = document.getElementById('launch') as HTMLButtonElement;
    launchButton.click();

    expect(launchButton.disabled).toBe(true);
    expect(launchButton.textContent).toBe('正在启动…');

    // 应答尚未返回时经过 500ms 轮询收到 app-not-running，按钮仍须保持锁定
    await vi.advanceTimersByTimeAsync(500);
    expect(launchButton.disabled).toBe(true);
    expect(launchButton.textContent).toBe('正在启动…');
    expect(launchButton.hidden).toBe(false);

    resolveLaunch(launchingStatus);
    await settle();
    expect(launchButton.disabled).toBe(true);
  });

  it('后台返回缺失 status 或非 launching 状态时，不触发外部协议唤起', async () => {
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const invalidResponses: Array<PopupStatus | undefined> = [
      undefined,
      { ...STATUS, bridge: 'protocol-mismatch', appVersion: null },
      { ...STATUS, bridge: 'connected', appVersion: '1.0.0' },
    ];

    for (const response of invalidResponses) {
      document.body.innerHTML = POPUP_MARKUP;
      setupChrome({
        sendMessage: async (message) => {
          if (message.type === 'popup:launch-app') return response;
          return { ...STATUS, bridge: 'app-not-running', appVersion: null };
        },
      });

      await loadPopup();
      (document.getElementById('launch') as HTMLButtonElement).click();
      await settle();

      expect(clickSpy).not.toHaveBeenCalled();
    }
  });

  it('复用 @app/shared 的 CUSTOM_PROTOCOL_SCHEME 构造唤起 URL', () => {
    const popupSource = readFileSync(
      resolve(import.meta.dirname, '../../src/popup/popup.ts'),
      'utf8',
    );
    expect(popupSource).toContain('@app/shared/constants/custom-protocol');
    expect(popupSource).toContain('CUSTOM_PROTOCOL_SCHEME');
    expect(`${CUSTOM_PROTOCOL_SCHEME}://open`).toBe('snapword://open');
  });
});
