import path from 'node:path';
import { type ElectronApplication, expect, type Page } from '@playwright/test';
import { WINDOW_SURFACE_COLORS } from '../../packages/renderer/src/styles/design-tokens';
import { IPC_CHANNELS } from '../../packages/shared/src/constants/ipc-channels';
import {
  CARD_WINDOW_HEIGHT,
  CARD_WINDOW_WIDTH,
} from '../../packages/shared/src/constants/window-geometry';

export interface OpenCardWindowOptions {
  /** 送进卡片的待翻译文本（默认 `ephemeral`，可命中本地词典保证离线可跑） */
  text?: string;
  mode?: 'word' | 'sentence';
  context?: string | null;
}

/**
 * 打开真实翻译卡片 BrowserWindow（真实 entries/card 产物 + preload，非 mock）。
 *
 * 卡片是独立入口窗口，主窗口里没有它的 DOM，因此几何断言（440×320、重译气泡不裁切）
 * 必须经 `electronApp.evaluate` 在主进程侧 new BrowserWindow 后再从返回的 page 上做。
 * 调用方负责 `cardPage.close()`。
 */
export async function openCardWindow(
  electronApp: ElectronApplication,
  options: OpenCardWindowOptions = {},
): Promise<Page> {
  const {
    text = 'ephemeral',
    mode = 'word',
    context = 'Ephemeral pods terminate after completing jobs.',
  } = options;

  const preloadPath = path.resolve(import.meta.dirname, '../../packages/preload/dist/index.cjs');
  const [cardPage] = await Promise.all([
    electronApp.waitForEvent('window'),
    electronApp.evaluate(
      async ({ BrowserWindow }, opts) => {
        const homeWin = BrowserWindow.getAllWindows().find(
          (w) => !w.isDestroyed() && w.webContents.getURL().includes('entries/home'),
        );
        if (!homeWin) throw new Error('Home window not found');

        const cardUrl = homeWin.webContents
          .getURL()
          .replace('entries/home/index.html', 'entries/card/index.html');

        const win = new BrowserWindow({
          width: opts.width,
          height: opts.height,
          useContentSize: true,
          frame: false,
          transparent: false,
          hasShadow: true,
          resizable: false,
          show: true,
          backgroundColor: opts.backgroundColor,
          webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
            webviewTag: false,
            preload: opts.preloadPath,
          },
        });
        await win.loadURL(cardUrl);
        win.webContents.send(opts.actionChannel, {
          action: 'translate',
          mode: opts.mode,
          text: opts.text,
          context: opts.context,
        });
      },
      {
        width: CARD_WINDOW_WIDTH,
        height: CARD_WINDOW_HEIGHT,
        backgroundColor: WINDOW_SURFACE_COLORS.card,
        actionChannel: IPC_CHANNELS.CARD_EVENT_ACTION,
        preloadPath,
        mode,
        text,
        context,
      },
    ),
  ]);

  await cardPage.waitForLoadState('domcontentloaded');
  await expect(cardPage.getByRole('heading', { name: text })).toBeVisible({
    timeout: 10_000,
  });
  // 等本地词典 / 阶段 2 状态落定，不再显示加载骨架
  await expect(cardPage.locator('[data-lookup-phase]')).toBeVisible({
    timeout: 10_000,
  });
  return cardPage;
}
