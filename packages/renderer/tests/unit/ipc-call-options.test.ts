import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import { callIpc, subscribeIpc } from '../../src/lib/ipc';

let consoleInfo: MockInstance<typeof console.info>;

beforeEach(() => {
  vi.stubGlobal('window', {
    __APP_ENV__: { mode: 'test' },
    api: {},
  });
  vi.stubGlobal('logger', { error: vi.fn(), withTrace: vi.fn(() => ({ error: vi.fn() })) });
  consoleInfo = vi.spyOn(console, 'info').mockImplementation(() => {});
});

afterEach(() => {
  consoleInfo.mockRestore();
  vi.unstubAllGlobals();
});

describe('callIpc success logging options', () => {
  it('passes the quiet-success option to the service and skips dev success logs', async () => {
    const windowState = window as Window & { __APP_ENV__: { mode: string }; api: any };
    windowState.__APP_ENV__.mode = 'development';
    const result = { platform: 'win32', arch: 'x64', cpus: [], totalMemory: 100, freeMemory: 50 };
    const service = vi.fn(async (_payload: unknown, options?: { recordSuccess?: boolean }) => {
      expect(options).toEqual({ recordSuccess: false });
      return { success: true as const, data: result };
    });
    windowState.api = {
      system: {
        getSystemInfo: service,
      },
    };

    await expect(
      callIpc('system.getSystemInfo', undefined, { recordSuccess: false }),
    ).resolves.toBe(result);
    expect(service).toHaveBeenCalledTimes(1);
    expect(consoleInfo).not.toHaveBeenCalled();
  });

  it('appends quiet-success options after the business arguments', async () => {
    const windowState = window as Window & { __APP_ENV__: { mode: string }; api: any };
    windowState.__APP_ENV__.mode = 'development';
    const service = vi.fn(async (_url: string, options?: { recordSuccess?: boolean }) => {
      expect(options).toEqual({ recordSuccess: false });
      return { success: true as const, data: { success: true } };
    });
    windowState.api = {
      shell: {
        openExternal: service,
      },
    };

    await expect(
      callIpc('shell.openExternal', ['https://example.com'], { recordSuccess: false }),
    ).resolves.toEqual({ success: true });
    expect(service).toHaveBeenCalledWith('https://example.com', { recordSuccess: false });
    expect(consoleInfo).not.toHaveBeenCalled();
  });

  it('passes omitted payload as undefined and keeps options in the options slot', async () => {
    const windowState = window as Window & { __APP_ENV__: { mode: string }; api: any };
    const received: unknown[][] = [];
    const service = (url?: string, options?: { recordSuccess?: boolean }) => {
      received.push([url, options]);
      return Promise.resolve({ success: true as const, data: { success: true } });
    };

    windowState.api = {
      shell: {
        openExternal: service,
      },
    };

    await expect(
      callIpc('shell.openExternal', undefined, { recordSuccess: false }),
    ).resolves.toEqual({ success: true });
    expect(received).toEqual([[undefined, { recordSuccess: false }]]);
  });

  it('keeps payload/options slots even when service.length is 0 (contextBridge simulation)', async () => {
    const windowState = window as Window & { __APP_ENV__: { mode: string }; api: any };
    const received: unknown[][] = [];
    // 模拟 contextBridge 暴露的原生包装函数（length 为 0）
    const service = vi.fn((...args: [url?: string, options?: { recordSuccess?: boolean }]) => {
      received.push(args);
      return Promise.resolve({ success: true as const, data: { success: true } });
    });
    expect(service.length).toBe(0);

    windowState.api = {
      shell: {
        openExternal: service,
      },
    };

    await expect(
      callIpc('shell.openExternal', undefined, { recordSuccess: false }),
    ).resolves.toEqual({ success: true });
    expect(received).toEqual([[undefined, { recordSuccess: false }]]);
  });

  it('throws an error when IPC API path format is invalid', async () => {
    await expect(callIpc('invalidPath' as any)).rejects.toThrow(
      '[callIpc] Invalid IPC API path format: "invalidPath". Expected "domain.method"',
    );
    await expect(callIpc('a.b.c' as any)).rejects.toThrow(
      '[callIpc] Invalid IPC API path format: "a.b.c". Expected "domain.method"',
    );
  });

  it('keeps the service arguments unchanged when success logging is enabled', async () => {
    const windowState = window as Window & { __APP_ENV__: { mode: string }; api: any };
    windowState.__APP_ENV__.mode = 'development';
    const service = vi.fn(async (_url: string) => ({
      success: true as const,
      data: { success: true },
    }));
    windowState.api = {
      shell: {
        openExternal: service,
      },
    };

    await expect(callIpc('shell.openExternal', ['https://example.com'])).resolves.toEqual({
      success: true,
    });
    expect(service).toHaveBeenCalledWith('https://example.com');
    expect(consoleInfo).toHaveBeenCalledWith(
      expect.stringContaining('[ipc] shell.openExternal ok'),
    );
  });

  it('still rejects failures when quiet-success logging is requested', async () => {
    const windowState = window as Window & { __APP_ENV__: { mode: string }; api: any };
    const service = vi.fn(async () => ({
      success: false as const,
      error: 'not available',
      code: 'INTERNAL_ERROR',
    }));
    windowState.api = {
      counter: {
        reset: service,
      },
    };

    await expect(callIpc('counter.reset', undefined, { recordSuccess: false })).rejects.toThrow(
      'not available',
    );
  });

  it('throws an error when IPC API method is not found on window.api', async () => {
    const windowState = window as Window & { api: any };
    windowState.api = {};

    await expect(callIpc('counter.reset')).rejects.toThrow(
      '[callIpc] Unknown IPC API method for path: "counter.reset"',
    );
  });

  it('omits options slot when all option values are undefined and forwards any defined option key', async () => {
    const windowState = window as Window & { api: any };
    const service = vi.fn(async () => ({ success: true as const, data: { count: 1 } }));
    windowState.api = { counter: { reset: service } };

    await callIpc('counter.reset', undefined, { recordSuccess: undefined });
    expect(service).toHaveBeenLastCalledWith(undefined);

    await callIpc('counter.reset', undefined, {
      recordSuccess: undefined,
      futureFlag: true,
    } as Record<string, unknown>);
    expect(service).toHaveBeenLastCalledWith(undefined, {
      recordSuccess: undefined,
      futureFlag: true,
    });
  });
});

describe('subscribeIpc event seam', () => {
  it('subscribes through window.api dot path and returns its unsubscribe function', () => {
    const windowState = window as Window & { api: any };
    const unsub = vi.fn();
    let capturedCb: ((config: { theme: string }) => void) | undefined;
    windowState.api = {
      config: {
        onChanged: vi.fn((cb: (config: { theme: string }) => void) => {
          capturedCb = cb;
          return unsub;
        }),
      },
    };

    const listener = vi.fn();
    const dispose = subscribeIpc('config.onChanged', listener);
    capturedCb?.({ theme: 'dark' });

    expect(listener).toHaveBeenCalledWith({ theme: 'dark' });
    dispose();
    expect(unsub).toHaveBeenCalledTimes(1);
  });

  it('warns and returns a safe no-op unsubscribe when window.api is absent (non-Electron preview)', () => {
    const windowState = window as Window & { api?: any };
    windowState.api = undefined;
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const dispose = subscribeIpc('config.onChanged', vi.fn());
    expect(warnSpy).toHaveBeenCalledWith(
      '[subscribeIpc] window.api not available, subscription for "config.onChanged" will be a no-op',
    );
    expect(() => dispose()).not.toThrow();
    warnSpy.mockRestore();
  });

  it('throws when path format is invalid or subscriber is missing on window.api', () => {
    const windowState = window as Window & { api: any };
    windowState.api = { config: {} };

    expect(() => subscribeIpc('badPath' as any, vi.fn())).toThrow(
      '[subscribeIpc] Invalid IPC event path format: "badPath". Expected "domain.method"',
    );
    expect(() => subscribeIpc('config.onChanged', vi.fn())).toThrow(
      '[subscribeIpc] Unknown IPC event subscriber for path: "config.onChanged"',
    );
  });
});
