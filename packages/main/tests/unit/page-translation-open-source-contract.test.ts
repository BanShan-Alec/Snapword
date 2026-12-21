import os from 'node:os';
import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import type { Result } from '@app/shared/types/result';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const electronMocks = vi.hoisted(() => {
  const handlers = new Map<string, (event: unknown, rawInput: unknown) => Promise<unknown>>();
  return {
    handlers,
    openExternal: vi.fn(async () => undefined),
    ipcMain: {
      handle: (
        channel: string,
        listener: (event: unknown, rawInput: unknown) => Promise<unknown>,
      ) => {
        handlers.set(channel, listener);
      },
    },
    BrowserWindow: { fromWebContents: () => null },
  };
});

vi.mock('electron', () => ({
  ipcMain: electronMocks.ipcMain,
  BrowserWindow: electronMocks.BrowserWindow,
  app: { getPath: () => os.tmpdir() },
  shell: { openExternal: electronMocks.openExternal },
}));

vi.mock('../../src/modules/log.module', () => ({
  getLogManager: () => ({
    scoped: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
  }),
}));

const { registerPageTranslationHistoryControllers } = await import(
  '../../src/controllers/page-translation-history.controller'
);

const fakeEvent = { sender: { id: 1 } } as never;

async function invoke<T>(channel: string, input?: unknown): Promise<Result<T>> {
  const listener = electronMocks.handlers.get(channel);
  if (!listener) throw new Error(`No handler registered for ${channel}`);
  return (await listener(fakeEvent, input)) as Result<T>;
}

describe('打开网页翻译记录来源页面通道（只读导航）', () => {
  beforeEach(() => {
    electronMocks.handlers.clear();
    electronMocks.openExternal.mockClear();
    registerPageTranslationHistoryControllers();
  });

  it('http(s) 来源页面经系统默认浏览器打开，不受 shell 外链 origin 白名单约束', async () => {
    const result = await invoke<{ success: boolean }>(
      IPC_CHANNELS.PAGE_TRANSLATION_HISTORY_OPEN_SOURCE,
      'https://example.com/article',
    );

    expect(result).toMatchObject({ success: true, data: { success: true } });
    expect(electronMocks.openExternal).toHaveBeenCalledTimes(1);
    expect(electronMocks.openExternal).toHaveBeenCalledWith('https://example.com/article');
  });

  it('非 http(s) 协议在契约层即被拒绝，不调用 shell.openExternal', async () => {
    const result = await invoke(
      IPC_CHANNELS.PAGE_TRANSLATION_HISTORY_OPEN_SOURCE,
      'file:///etc/passwd',
    );

    expect(result).toMatchObject({ success: false, code: 'VALIDATION_ERROR' });
    expect(electronMocks.openExternal).not.toHaveBeenCalled();
  });

  it('通道与只读列表通道各自独立注册', () => {
    expect([...electronMocks.handlers.keys()].sort()).toEqual([
      IPC_CHANNELS.PAGE_TRANSLATION_HISTORY_LIST,
      IPC_CHANNELS.PAGE_TRANSLATION_HISTORY_OPEN_SOURCE,
    ]);
  });
});
