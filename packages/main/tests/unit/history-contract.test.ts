import os from 'node:os';
import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import type { TranslationHistoryItem } from '@app/shared/schemas/history';
import type { Result } from '@app/shared/types/result';
import type { TranslationResult } from '@app/shared/types/translate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const electronMocks = vi.hoisted(() => {
  const handlers = new Map<string, (event: unknown, rawInput: unknown) => Promise<unknown>>();
  return {
    handlers,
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
  shell: {},
}));

vi.mock('../../src/modules/log.module', () => ({
  getLogManager: () => ({
    scoped: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
  }),
}));

const { closeDatabase, getDefaultMigrationsFolder, initDatabase } = await import(
  '../../src/db/client'
);
const { registerHistoryControllers } = await import('../../src/controllers/history.controller');
const { translationHistoryService } = await import('../../src/services/history.service');

const fakeEvent = { sender: { id: 1 } } as never;

async function invoke<T>(channel: string, input?: unknown): Promise<Result<T>> {
  const listener = electronMocks.handlers.get(channel);
  if (!listener) {
    throw new Error(`No handler registered for ${channel}`);
  }
  return (await listener(fakeEvent, input)) as Result<T>;
}

function makeSentenceResult(text: string): TranslationResult {
  return { mode: 'sentence', data: { text } };
}

function seed(id: string, timestamp: number, extra: Partial<TranslationHistoryItem> = {}): void {
  translationHistoryService.addRecord({
    id,
    timestamp,
    source: 'home',
    mode: 'sentence',
    text: `source-${id}`,
    result: makeSentenceResult(`译文-${id}`),
    ...extra,
  });
}

describe('history 读取链路（controller → service → repository）', () => {
  beforeEach(() => {
    initDatabase({ dbPath: ':memory:', migrationsFolder: getDefaultMigrationsFolder() });
    electronMocks.handlers.clear();
    registerHistoryControllers();
  });

  afterEach(() => {
    closeDatabase();
  });

  it('history.get({ id }) 精确返回单条完整记录（含 status / abortReason），未命中返回空数组', async () => {
    seed('req-aborted', Date.parse('2026-12-10T00:00:00.000Z'), {
      status: 'aborted',
      abortReason: 'superseded',
      result: makeSentenceResult(''),
    });
    seed('req-completed', Date.parse('2026-12-10T01:00:00.000Z'));

    const hit = await invoke<TranslationHistoryItem[]>(IPC_CHANNELS.HISTORY_GET, {
      id: 'req-aborted',
    });
    expect(hit.success).toBe(true);
    expect(hit.success && hit.data).toHaveLength(1);
    expect(hit.success && hit.data[0]).toMatchObject({
      id: 'req-aborted',
      status: 'aborted',
      abortReason: 'superseded',
      text: 'source-req-aborted',
      result: { mode: 'sentence', data: { text: '' } },
    });

    const miss = await invoke<TranslationHistoryItem[]>(IPC_CHANNELS.HISTORY_GET, { id: 'nope' });
    expect(miss).toMatchObject({ success: true, data: [] });
  });

  it('history.get() 无参仍返回完整列表，原有分页/过滤语义不变', async () => {
    seed('req-1', Date.parse('2026-12-10T00:00:00.000Z'));
    seed('req-2', Date.parse('2026-12-10T01:00:00.000Z'));

    const all = await invoke<TranslationHistoryItem[]>(IPC_CHANNELS.HISTORY_GET);
    expect(all.success && all.data.map((item) => item.id)).toEqual(['req-2', 'req-1']);

    const paged = await invoke<TranslationHistoryItem[]>(IPC_CHANNELS.HISTORY_GET, {
      limit: 1,
      offset: 1,
    });
    expect(paged.success && paged.data.map((item) => item.id)).toEqual(['req-1']);
  });
});
