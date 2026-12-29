import { EventEmitter } from 'node:events';
import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import { WINDOW_IDS } from '@app/shared/constants/windows';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const createdWindows: FakeBrowserWindow[] = [];

class FakeWebContents extends EventEmitter {
  loading = true;
  send = vi.fn();
  openDevTools = vi.fn();

  isLoading() {
    return this.loading;
  }

  isDestroyed() {
    return false;
  }
}

class FakeBrowserWindow extends EventEmitter {
  webContents = new FakeWebContents();
  destroyed = false;

  constructor() {
    super();
    createdWindows.push(this);
  }

  isDestroyed() {
    return this.destroyed;
  }

  isMinimized() {
    return false;
  }

  getNormalBounds() {
    return { x: 0, y: 0, width: 1280, height: 800 };
  }

  restore = vi.fn();
  show = vi.fn();
  focus = vi.fn();
  loadURL = vi.fn(async () => {});
  loadFile = vi.fn(async () => {});
}

vi.mock('electron', () => ({
  app: { getName: () => 'Snapword' },
  BrowserWindow: FakeBrowserWindow,
  screen: {
    getPrimaryDisplay: () => ({
      workArea: { x: 0, y: 0, width: 1920, height: 1080 },
    }),
  },
}));

vi.mock('../../src/env/runtime-env', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getPackedEnvArgument: () => '--snapword-env=test',
}));

vi.mock('../../src/modules/log.module', () => ({
  getLogManager: () => ({
    logWindowStarted: vi.fn(),
    removeWindowLogger: vi.fn(),
    scoped: () => ({
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
    }),
  }),
}));

vi.mock('../../src/modules/config.module', () => ({
  getAppConfigStore: () => ({
    get: vi.fn(),
    set: vi.fn(),
  }),
}));

vi.mock('../../src/modules/window/window-repaint', () => ({
  attachWindowsWindowRepaint: vi.fn(),
}));

vi.mock('../../src/services/updater.service', () => ({
  updaterService: {
    setWindowDelegate: vi.fn(),
    getSnapshot: () => ({ state: 'idle', progress: null, error: null, code: null }),
    notifyWindowClosed: vi.fn(),
    notifyWindowShown: vi.fn(),
    cancel: vi.fn(),
  },
}));

const { HomeWindowModule } = await import('../../src/modules/window/home-window.module');
const { forgetWindow } = await import('../../src/modules/window/window-registry');

describe('HomeWindowModule.sendDeepLinkAction（冷启动时序保护，#155）', () => {
  beforeEach(() => {
    createdWindows.length = 0;
    forgetWindow(WINDOW_IDS.HOME);
  });

  it('窗口仍在加载时暂存动作，待 did-finish-load（preload 已挂载）后仅派发一次', async () => {
    const mod = new HomeWindowModule({
      initConfig: {
        preload: { path: '/fake/preload.cjs' },
        windows: {
          home: new URL('http://localhost:5173/src/entries/home/index.html'),
          updater: new URL('http://localhost:5173/src/entries/updater/index.html'),
          card: new URL('http://localhost:5173/src/entries/card/index.html'),
        },
      },
    });

    await mod.createWindow();
    const win = createdWindows[0];
    expect(win).toBeDefined();

    // 模拟冷启动加载期到达深链动作
    win.webContents.loading = true;
    const action = { type: 'translate' as const, text: 'hello deep link' };
    mod.sendDeepLinkAction(action);

    expect(win.webContents.send).not.toHaveBeenCalled();

    // preload 加载完成触发 did-finish-load：动作冲刷派发
    win.webContents.loading = false;
    win.webContents.emit('did-finish-load');
    expect(win.webContents.send).toHaveBeenCalledTimes(1);
    expect(win.webContents.send).toHaveBeenCalledWith(IPC_CHANNELS.DEEP_LINK_EVENT_ACTION, action);

    // 后续页面 reload 再次触发 did-finish-load：绝不重复派发旧深链动作
    win.webContents.emit('did-finish-load');
    expect(win.webContents.send).toHaveBeenCalledTimes(1);
  });

  it('窗口已加载完成时立即派发深链动作', async () => {
    const mod = new HomeWindowModule({
      initConfig: {
        preload: { path: '/fake/preload.cjs' },
        windows: {
          home: new URL('http://localhost:5173/src/entries/home/index.html'),
          updater: new URL('http://localhost:5173/src/entries/updater/index.html'),
          card: new URL('http://localhost:5173/src/entries/card/index.html'),
        },
      },
    });

    await mod.createWindow();
    const win = createdWindows[0];
    win.webContents.loading = false;

    const action = { type: 'settings' as const, section: 'models' as const };
    mod.sendDeepLinkAction(action);

    expect(win.webContents.send).toHaveBeenCalledTimes(1);
    expect(win.webContents.send).toHaveBeenCalledWith(IPC_CHANNELS.DEEP_LINK_EVENT_ACTION, action);
  });

  it('窗口 closed 时清理暂存的 pendingDeepLinkAction，避免重建窗口误派发过期动作', async () => {
    const mod = new HomeWindowModule({
      initConfig: {
        preload: { path: '/fake/preload.cjs' },
        windows: {
          home: new URL('http://localhost:5173/src/entries/home/index.html'),
          updater: new URL('http://localhost:5173/src/entries/updater/index.html'),
          card: new URL('http://localhost:5173/src/entries/card/index.html'),
        },
      },
    });

    await mod.createWindow();
    const firstWin = createdWindows[0];
    firstWin.webContents.loading = true;
    mod.sendDeepLinkAction({ type: 'translate', text: 'stale action' });

    firstWin.destroyed = true;
    firstWin.emit('closed');

    await mod.createWindow();
    const secondWin = createdWindows[1];
    secondWin.webContents.loading = false;
    secondWin.webContents.emit('did-finish-load');

    expect(secondWin.webContents.send).not.toHaveBeenCalled();
  });
});
