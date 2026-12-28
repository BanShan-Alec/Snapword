import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defineIpcBridge } from '../../src/ipc-bridge';

const { invoke, on, removeListener, listeners } = vi.hoisted(() => {
  const map = new Map<string, Set<(...args: unknown[]) => void>>();
  return {
    invoke: vi.fn(async () => ({ success: true as const, data: { ok: true } })),
    on: vi.fn((channel: string, listener: (...args: unknown[]) => void) => {
      let set = map.get(channel);
      if (!set) {
        set = new Set();
        map.set(channel, set);
      }
      set.add(listener);
    }),
    removeListener: vi.fn((channel: string, listener: (...args: unknown[]) => void) => {
      map.get(channel)?.delete(listener);
    }),
    listeners: map,
  };
});

vi.mock('electron', () => ({
  ipcRenderer: {
    invoke: (channel: string, payload: unknown) => invoke(channel, payload),
    on: (channel: string, listener: (...args: unknown[]) => void) => on(channel, listener),
    removeListener: (channel: string, listener: (...args: unknown[]) => void) =>
      removeListener(channel, listener),
  },
}));

interface TracedEnvelope {
  __trace_carrier: { traceparent: string };
  data: unknown;
  callOptions?: { recordSuccess?: boolean; traceId?: string };
}

function emitPush(channel: string, data?: unknown): void {
  for (const listener of listeners.get(channel) ?? []) {
    listener({ sender: null }, data);
  }
}

describe('defineIpcBridge（通道即键预加载桥接工厂）', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listeners.clear();
  });

  it('invoke 组按通道键经 invokeTraced 转发 payload 与 IpcCallOptions，Result 原样返回', async () => {
    const bridge = defineIpcBridge({
      invoke: [IPC_CHANNELS.CONFIG_UPDATE, IPC_CHANNELS.CARD_PIN_TOGGLE],
      sticky: [],
      event: [],
    });

    const input = { language: 'en-US' as const };
    const result = await bridge[IPC_CHANNELS.CONFIG_UPDATE](input, { recordSuccess: false });

    expect(invoke).toHaveBeenCalledTimes(1);
    const [channel, envelope] = invoke.mock.calls.at(-1) as unknown as [string, TracedEnvelope];
    expect(channel).toBe('config:update');
    expect(envelope.data).toBe(input);
    expect(envelope.callOptions).toEqual({ recordSuccess: false });
    expect(envelope.__trace_carrier.traceparent).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
    expect(result).toEqual({ success: true, data: { ok: true } });

    // 卡片置顶按契约传 schema 对象，preload 不额外包裹或改写
    const pinInput = { pin: true };
    await bridge[IPC_CHANNELS.CARD_PIN_TOGGLE](pinInput);
    const [pinChannel, pinEnvelope] = invoke.mock.calls.at(-1) as unknown as [
      string,
      TracedEnvelope,
    ];
    expect(pinChannel).toBe('card:pin-toggle');
    expect(pinEnvelope.data).toBe(pinInput);
  });

  it('无参 invoke 通道收到 undefined 载荷与缺省 options', async () => {
    const bridge = defineIpcBridge({
      invoke: [IPC_CHANNELS.CONFIG_GET],
      sticky: [],
      event: [],
    });

    await bridge[IPC_CHANNELS.CONFIG_GET]();

    const [channel, envelope] = invoke.mock.calls.at(-1) as unknown as [string, TracedEnvelope];
    expect(channel).toBe('config:get');
    expect(envelope.data).toBeUndefined();
    expect(envelope.callOptions).toBeUndefined();
  });

  it('sticky 组在创建时建立常驻监听、重放最新缓存且取消订阅不移除底层监听', async () => {
    const bridge = defineIpcBridge({
      invoke: [],
      sticky: [IPC_CHANNELS.CONFIG_EVENT_CHANGED],
      event: [],
    });
    expect(Object.keys(bridge)).toEqual(['config:event:changed']);
    expect(on).toHaveBeenCalledWith('config:event:changed', expect.any(Function));

    emitPush('config:event:changed', { theme: 'dark' });
    const received: string[] = [];
    const dispose = bridge[IPC_CHANNELS.CONFIG_EVENT_CHANGED]((config) => {
      received.push(config.theme);
    });
    await Promise.resolve();
    expect(received).toEqual(['dark']);

    emitPush('config:event:changed', { theme: 'light' });
    expect(received).toEqual(['dark', 'light']);

    dispose();
    emitPush('config:event:changed', { theme: 'system' });
    expect(received).toEqual(['dark', 'light']);
    expect(removeListener).not.toHaveBeenCalledWith('config:event:changed', expect.any(Function));
  });

  it('event 组按独立事件通道订阅并在取消时成对释放，保留 invoke 与事件通道拆分', () => {
    const bridge = defineIpcBridge({
      invoke: [IPC_CHANNELS.CARD_OPEN_IN_HOME],
      sticky: [],
      event: [IPC_CHANNELS.CARD_EVENT_OPEN_IN_HOME, IPC_CHANNELS.WINDOW_CLOSE_REQUESTED],
    });
    expect(Object.keys(bridge).sort()).toEqual(
      ['card:open-in-home', 'card:event:open-in-home', 'window:event:close-requested'].sort(),
    );

    const received: Array<{ text?: string }> = [];
    const dispose = bridge[IPC_CHANNELS.CARD_EVENT_OPEN_IN_HOME]((data) => received.push(data));

    emitPush('card:open-in-home', { text: 'invoke-side' });
    emitPush('card:event:open-in-home', { text: 'handoff' });
    expect(received).toEqual([{ text: 'handoff' }]);

    dispose();
    expect(removeListener).toHaveBeenCalledWith('card:event:open-in-home', expect.any(Function));
    emitPush('card:event:open-in-home', { text: 'after-dispose' });
    expect(received).toEqual([{ text: 'handoff' }]);
  });

  it('桥对象键集合与三组传入通道一一对应，无额外键', () => {
    const bridge = defineIpcBridge({
      invoke: [IPC_CHANNELS.SYSTEM_PING, IPC_CHANNELS.HISTORY_CLEAR],
      sticky: [IPC_CHANNELS.UPDATER_EVENT_STATE],
      event: [IPC_CHANNELS.WINDOW_CLOSE_REQUESTED],
    });

    expect(Object.keys(bridge).sort()).toEqual(
      [
        'system:ping',
        'history:clear',
        'updater:event:state',
        'window:event:close-requested',
      ].sort(),
    );
  });
});
