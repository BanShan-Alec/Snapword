import type { EventEmitter } from 'node:events';
import type { AppConfig } from '@app/shared/schemas/config';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as configModule from '../../src/modules/config.module';
import { HomeWindowModule } from '../../src/modules/window/home-window.module';
import { UpdaterWindowModule } from '../../src/modules/window/updater-window.module';

interface FakeWindowInstance {
  loadURL: ReturnType<typeof vi.fn>;
  loadFile: ReturnType<typeof vi.fn>;
  webContents: EventEmitter & { isDestroyed: () => boolean; openDevTools: () => void };
}

const state = vi.hoisted(() => ({
  instances: [] as FakeWindowInstance[],
}));

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');

  class FakeBrowserWindow extends EventEmitter {
    webContents = Object.assign(new EventEmitter(), {
      isDestroyed: () => false,
      openDevTools: vi.fn(),
    });
    loadURL = vi.fn(async () => {
      queueMicrotask(() => this.emit('ready-to-show'));
    });
    loadFile = vi.fn(async () => {
      queueMicrotask(() => this.emit('ready-to-show'));
    });
    getNormalBounds = () => ({ x: 0, y: 0, width: 1280, height: 800 });
    isDestroyed = () => false;
    isMinimized = () => false;
    show = vi.fn();
    focus = vi.fn();
    constructor() {
      super();
      state.instances.push(this as unknown as FakeWindowInstance);
    }
  }

  const workArea = { x: 0, y: 0, width: 1920, height: 1040 };
  return {
    app: {
      getName: () => 'Snapword',
      getLoginItemSettings: () => ({ wasOpenedAtLogin: false }),
      getPath: () => '/tmp',
      on: vi.fn(),
      quit: vi.fn(),
    },
    BrowserWindow: FakeBrowserWindow,
    screen: {
      getPrimaryDisplay: () => ({ workArea, bounds: workArea }),
      getDisplayMatching: () => ({ workArea }),
    },
  };
});

vi.mock('../../src/env/runtime-env', () => ({
  getPackedEnvArgument: () => '--app-env=test',
}));

vi.mock('../../src/modules/log.module', () => ({
  getLogManager: () => ({
    scoped: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
    logWindowStarted: vi.fn(),
  }),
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

vi.mock('../../src/modules/window/window-registry', () => ({
  registerWindow: vi.fn(),
  forgetWindow: vi.fn(),
  getWindow: () => undefined,
  sendToWindow: vi.fn(),
  broadcast: vi.fn(),
}));

vi.mock('../../src/modules/window/window-repaint', () => ({
  attachWindowsWindowRepaint: vi.fn(),
}));

const HOME_FILE = '/app/dist/entries/home/index.html';
const UPDATER_FILE = '/app/dist/entries/updater/index.html';

type RendererTarget = URL | { path: string };

function initConfig(home: RendererTarget, updater: RendererTarget) {
  return {
    preload: { path: '/app/preload.cjs' },
    windows: { home, updater },
  } as ConstructorParameters<typeof HomeWindowModule>[0]['initConfig'];
}

function mockConfigLanguage(language: string) {
  vi.spyOn(configModule, 'getAppConfigStore').mockReturnValue({
    get: (key: keyof AppConfig) => {
      if (key === 'language') return language;
      if (key === 'minimizeToTray' || key === 'closeBehaviorConfirmed') return false;
      return undefined;
    },
  } as unknown as ReturnType<typeof configModule.getAppConfigStore>);
}

beforeEach(() => {
  state.instances.length = 0;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('主进程窗口首帧语言 query 预置', () => {
  it('Home 窗口 dev URL 把持久化语言写入 URL query', async () => {
    mockConfigLanguage('en-US');
    const module = new HomeWindowModule({
      initConfig: initConfig(new URL('http://127.0.0.1:5173/src/entries/home/index.html'), {
        path: HOME_FILE,
      }),
      keepState: false,
    });

    const win = (await module.createWindow()) as unknown as FakeWindowInstance;

    expect(win.loadURL).toHaveBeenCalledTimes(1);
    const loadedUrl = new URL(win.loadURL.mock.calls[0][0] as string);
    expect(loadedUrl.searchParams.get('language')).toBe('en-US');
    expect(loadedUrl.pathname).toBe('/src/entries/home/index.html');
  });

  it('Home 窗口打包 file 路径把持久化语言写入 loadFile query', async () => {
    mockConfigLanguage('en-US');
    const module = new HomeWindowModule({
      initConfig: initConfig({ path: HOME_FILE }, { path: HOME_FILE }),
    });

    const win = (await module.createWindow()) as unknown as FakeWindowInstance;

    expect(win.loadFile).toHaveBeenCalledWith(HOME_FILE, {
      query: { language: 'en-US' },
    });
  });

  it('Updater 窗口 dev URL 与 file 路径都携带语言 query', async () => {
    mockConfigLanguage('en-US');
    const urlModule = new UpdaterWindowModule({
      initConfig: initConfig(
        { path: HOME_FILE },
        new URL('http://127.0.0.1:5173/src/entries/updater/index.html'),
      ),
    });
    const urlWin = (await urlModule.createWindow()) as unknown as FakeWindowInstance;
    expect(new URL(urlWin.loadURL.mock.calls[0][0] as string).searchParams.get('language')).toBe(
      'en-US',
    );

    mockConfigLanguage('zh-CN');
    const fileModule = new UpdaterWindowModule({
      initConfig: initConfig({ path: HOME_FILE }, { path: UPDATER_FILE }),
    });
    const fileWin = (await fileModule.createWindow()) as unknown as FakeWindowInstance;
    expect(fileWin.loadFile).toHaveBeenCalledWith(UPDATER_FILE, {
      query: { language: 'zh-CN' },
    });
  });

  it('配置中的非法语言值在写入 query 前收窄回默认 zh-CN', async () => {
    mockConfigLanguage('fr-FR');
    const module = new UpdaterWindowModule({
      initConfig: initConfig({ path: HOME_FILE }, { path: UPDATER_FILE }),
    });

    const win = (await module.createWindow()) as unknown as FakeWindowInstance;

    expect(win.loadFile).toHaveBeenCalledWith(UPDATER_FILE, {
      query: { language: 'zh-CN' },
    });
  });
});
