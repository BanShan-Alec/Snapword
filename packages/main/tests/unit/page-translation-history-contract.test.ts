import os from 'node:os';
import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import type { ListPageTranslationHistoryResult } from '@app/shared/schemas/page-translation-history';
import type { Result } from '@app/shared/types/result';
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
const { registerPageTranslationHistoryControllers } = await import(
  '../../src/controllers/page-translation-history.controller'
);
const { pageTranslationHistoryService } = await import(
  '../../src/services/page-translation-history.service'
);

const fakeEvent = { sender: { id: 1 } } as never;

async function invoke<T>(channel: string, input?: unknown): Promise<Result<T>> {
  const listener = electronMocks.handlers.get(channel);
  if (!listener) throw new Error(`No handler registered for ${channel}`);
  return (await listener(fakeEvent, input)) as Result<T>;
}

describe('网页翻译记录只读查询通道（spec #115 预留）', () => {
  beforeEach(() => {
    initDatabase({ dbPath: ':memory:', migrationsFolder: getDefaultMigrationsFolder() });
    electronMocks.handlers.clear();
    registerPageTranslationHistoryControllers();
  });

  afterEach(() => {
    closeDatabase();
  });

  it('按最近更新时间倒序分页返回，limit 超上限被 Zod 拒绝', async () => {
    pageTranslationHistoryService.upsertRecord({
      recordId: 'rec-1',
      url: 'https://example.com/1',
      title: 'One',
      chars: 100,
      segments: 1,
      estimatedTokens: 25,
      cacheHits: 0,
      status: 'ok',
      triggerCount: 1,
      now: new Date('2026-12-15T00:00:00.000Z'),
    });
    pageTranslationHistoryService.upsertRecord({
      recordId: 'rec-2',
      url: 'https://example.com/2',
      title: 'Two',
      chars: 200,
      segments: 1,
      estimatedTokens: 50,
      cacheHits: 1,
      status: 'running',
      triggerCount: 2,
      now: new Date('2026-12-15T01:00:00.000Z'),
    });

    const all = await invoke<ListPageTranslationHistoryResult>(
      IPC_CHANNELS.PAGE_TRANSLATION_HISTORY_LIST,
      {},
    );
    expect(all.success).toBe(true);
    if (!all.success) return;
    expect(all.data.total).toBe(2);
    expect(all.data.maxItems).toBe(500);
    expect(all.data.items.map((item) => item.recordId)).toEqual(['rec-2', 'rec-1']);

    const paged = await invoke<ListPageTranslationHistoryResult>(
      IPC_CHANNELS.PAGE_TRANSLATION_HISTORY_LIST,
      { limit: 1, offset: 1 },
    );
    expect(paged.success && paged.data.items.map((item) => item.recordId)).toEqual(['rec-1']);

    const invalid = await invoke(IPC_CHANNELS.PAGE_TRANSLATION_HISTORY_LIST, { limit: 501 });
    expect(invalid).toMatchObject({ success: false, code: 'VALIDATION_ERROR' });
  });
});
