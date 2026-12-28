import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import {
  CARD_WINDOW_HEIGHT,
  CARD_WINDOW_MAX_WORK_AREA_RATIO,
  CARD_WINDOW_WIDTH,
} from '@app/shared/constants/window-geometry';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const electronMocks = vi.hoisted(() => {
  const registeredIpcHandlers = new Map<string, (...args: unknown[]) => unknown>();
  const configState: Record<string, unknown> = {
    hotkey: 'Alt+W',
    clipboardFallbackMode: 'preview',
  };
  const captureListeners = new Map<string, Array<(...args: unknown[]) => void>>();
  const captureMock = {
    captureCurrent: vi.fn(),
    on: vi.fn((event: string, listener: (...args: unknown[]) => void) => {
      const list = captureListeners.get(event) ?? [];
      list.push(listener);
      captureListeners.set(event, list);
    }),
  };
  const mockApp = {
    getName: vi.fn(() => 'Snapword'),
    getPath: vi.fn(() => '/tmp/snapword-test'),
    getVersion: vi.fn(() => '0.1.0'),
    whenReady: vi.fn(async () => {}),
    on: vi.fn(),
  };
  const mockClipboard = {
    writeText: vi.fn(),
    readText: vi.fn(() => ''),
  };
  const mockNativeTheme = {
    _themeSource: 'light' as 'light' | 'dark' | 'system',
    get themeSource() {
      return this._themeSource;
    },
    set themeSource(val: 'light' | 'dark' | 'system') {
      this._themeSource = val;
      if (val === 'dark') this.shouldUseDarkColors = true;
      if (val === 'light') this.shouldUseDarkColors = false;
    },
    shouldUseDarkColors: false,
    on: vi.fn(),
  };
  const browserWindowInstances: Array<{
    options: Record<string, unknown>;
    listeners: Map<string, Array<(...args: unknown[]) => void>>;
    webContentsListeners: Map<string, Array<(...args: unknown[]) => void>>;
    visibilityCalls: string[];
    webContents: {
      send: ReturnType<typeof vi.fn>;
    };
    bounds: { x: number; y: number; width: number; height: number };
    setBounds: ReturnType<typeof vi.fn>;
    setSize: ReturnType<typeof vi.fn>;
    setPosition: ReturnType<typeof vi.fn>;
    setBackgroundColor: ReturnType<typeof vi.fn>;
    setAlwaysOnTop: ReturnType<typeof vi.fn>;
    showInactive: ReturnType<typeof vi.fn>;
    hide: ReturnType<typeof vi.fn>;
    loadURL: ReturnType<typeof vi.fn>;
  }> = [];

  class MockBrowserWindow {
    id = 1000 + browserWindowInstances.length;
    options: Record<string, unknown>;
    listeners = new Map<string, Array<(...args: unknown[]) => void>>();
    webContentsListeners = new Map<string, Array<(...args: unknown[]) => void>>();
    visibilityCalls: string[] = [];
    bounds: { x: number; y: number; width: number; height: number };
    webContents = {
      on: vi.fn((event: string, listener: (...args: unknown[]) => void) => {
        const list = this.webContentsListeners.get(event) ?? [];
        list.push(listener);
        this.webContentsListeners.set(event, list);
      }),
      once: vi.fn(),
      isLoading: vi.fn(() => false),
      isDestroyed: vi.fn(() => false),
      invalidate: vi.fn(),
      openDevTools: vi.fn(),
      send: vi.fn(),
    };

    setBounds = vi.fn((next: { x: number; y: number; width: number; height: number }) => {
      this.bounds = { ...next };
    });

    setSize = vi.fn((width: number, height: number) => {
      this.bounds = { ...this.bounds, width, height };
    });

    setPosition = vi.fn((x: number, y: number) => {
      this.bounds = { ...this.bounds, x, y };
    });

    setBackgroundColor = vi.fn();

    constructor(options: Record<string, unknown>) {
      this.options = options;
      this.bounds = {
        x: Number(options.x ?? 0),
        y: Number(options.y ?? 0),
        width: Number(options.width ?? 440),
        height: Number(options.height ?? 320),
      };
      browserWindowInstances.push(this);
    }

    on(event: string, listener: (...args: unknown[]) => void) {
      const list = this.listeners.get(event) ?? [];
      list.push(listener);
      this.listeners.set(event, list);
      return this;
    }

    once(event: string, listener: (...args: unknown[]) => void) {
      return this.on(event, listener);
    }

    removeListener(event: string, listener: (...args: unknown[]) => void) {
      const list = this.listeners.get(event);
      if (list) {
        this.listeners.set(
          event,
          list.filter((fn) => fn !== listener),
        );
      }
      return this;
    }

    emit(event: string, ...args: unknown[]) {
      for (const listener of [...(this.listeners.get(event) ?? [])]) {
        listener(...args);
      }
    }

    getBounds() {
      return { ...this.bounds };
    }

    isDestroyed() {
      return false;
    }

    isVisible() {
      return true;
    }

    setAlwaysOnTop = vi.fn((flag: boolean) => {
      this.visibilityCalls.push(`setAlwaysOnTop:${flag}`);
    });

    showInactive = vi.fn(() => {
      this.visibilityCalls.push('showInactive');
    });

    hide = vi.fn(() => {
      this.visibilityCalls.push('hide');
    });

    loadURL = vi.fn(async () => {});
  }

  return {
    registeredIpcHandlers,
    configState,
    captureListeners,
    captureMock,
    mockApp,
    mockClipboard,
    mockNativeTheme,
    browserWindowInstances,
    MockBrowserWindow,
  };
});

vi.mock('electron', () => ({
  app: electronMocks.mockApp,
  BrowserWindow: electronMocks.MockBrowserWindow,
  clipboard: electronMocks.mockClipboard,
  globalShortcut: {
    register: vi.fn(() => true),
    unregister: vi.fn(),
  },
  ipcMain: {
    handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => {
      electronMocks.registeredIpcHandlers.set(channel, handler);
    }),
  },
  net: {
    fetch: vi.fn(),
  },
  nativeTheme: electronMocks.mockNativeTheme,
  screen: {
    getPrimaryDisplay: vi.fn(() => ({
      workArea: { x: 0, y: 0, width: 1920, height: 1040 },
    })),
    getDisplayMatching: vi.fn(() => ({
      workArea: { x: 0, y: 0, width: 1920, height: 1040 },
    })),
    getDisplayNearestPoint: vi.fn(() => ({
      workArea: { x: 0, y: 0, width: 1920, height: 1040 },
    })),
    getCursorScreenPoint: vi.fn(() => ({ x: 100, y: 100 })),
  },
}));

vi.mock('../src/modules/config.module', () => ({
  getAppConfigStore: () => ({
    get: (key: string) => electronMocks.configState[key],
  }),
}));

vi.mock('../src/modules/capture-supervisor.module', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/modules/capture-supervisor.module')>();
  return {
    ...actual,
    getCaptureSupervisorModule: () => electronMocks.captureMock,
  };
});

vi.mock('../src/env/runtime-env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/env/runtime-env')>();
  return {
    ...actual,
    getPackedEnvArgument: () => '--snapword-env=mock',
  };
});

import type { SelectionPayload } from '@app/shared/schemas/capture';
import { registerCardControllers } from '../src/controllers/card.controller';
import { CaptureProbeError } from '../src/modules/capture-supervisor.module';
import { calculateCardBounds, type RectangleLike } from '../src/modules/window/card-geometry';
import { isEnglishText, resolveSelectionDispatch } from '../src/modules/window/card-shortcut';
import { CardWindowModule } from '../src/modules/window/card-window.module';
import type { ModuleContext } from '../src/runtime/module-context';

function createModule(): CardWindowModule {
  return new CardWindowModule({
    initConfig: {
      preload: { path: '/fake/preload.cjs' },
      windows: {
        home: new URL('http://localhost:3000/home'),
        updater: new URL('http://localhost:3000/updater'),
        card: new URL('http://localhost:3000/card'),
      },
    },
  });
}

function createSelectionPayload(overrides: Partial<SelectionPayload> = {}): SelectionPayload {
  return {
    source: 'hotkey',
    seq: 1,
    text: 'electron',
    textTruncated: false,
    rects: [{ x: 100, y: 100, width: 80, height: 24 }],
    anchor: { x: 180, y: 132 },
    pointer: { x: 120, y: 110 },
    processName: 'chrome.exe',
    processId: 4242,
    windowTitle: 'Google Chrome',
    paragraph: '',
    paragraphError: null,
    paragraphTruncated: false,
    capturedAt: '2026-01-01T00:00:00.000Z',
    elapsedMs: 12,
    dpiScale: 1,
    coordinateSpace: 'dip',
    selectionRanges: 1,
    warnings: [],
    ...overrides,
  };
}

function emitCaptureEvent(event: string, ...args: unknown[]): void {
  for (const listener of [...(electronMocks.captureListeners.get(event) ?? [])]) {
    listener(...args);
  }
}

// @sentry/electron 在 Vitest node 环境下不可用（其 ESM 入口从 electron 取具名导出）：按外部协作方 mock。
vi.mock('@sentry/electron/main', () => ({
  captureException: vi.fn(),
  captureMessage: vi.fn(),
  init: vi.fn(),
}));

describe('Card Window Subsystem (Slice-04 / ADR-0006)', () => {
  const mockWorkArea: RectangleLike = {
    x: 0,
    y: 0,
    width: 1920,
    height: 1080,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    electronMocks.configState.clipboardFallbackMode = 'preview';
    electronMocks.captureListeners.clear();
    electronMocks.mockClipboard.readText.mockReturnValue('');
    const instances = electronMocks.browserWindowInstances.splice(0);
    for (const win of instances) {
      win.emit('closed');
    }
    electronMocks.registeredIpcHandlers.clear();
  });

  describe('CardWindowModule 原生无边框窗口装配与废除 resize/rebound', () => {
    it('创建 BrowserWindow 时使用 transparent:false, hasShadow:true, frame:false 与 440x320 固定尺寸', async () => {
      const module = createModule();

      await module.createWindow();
      expect(electronMocks.browserWindowInstances).toHaveLength(1);

      const instance = electronMocks.browserWindowInstances[0];
      expect(instance.options.transparent).toBe(false);
      expect(instance.options.hasShadow).toBe(true);
      expect(instance.options.frame).toBe(false);
      expect(instance.options.resizable).toBe(false);
      expect(instance.options.alwaysOnTop).toBe(false);
      expect(instance.options.skipTaskbar).toBe(true);
      expect(instance.options.width).toBe(CARD_WINDOW_WIDTH);
      expect(instance.options.height).toBe(CARD_WINDOW_HEIGHT);
      expect(instance.options.width).toBe(440);
      expect(instance.options.height).toBe(320);
      expect(instance.options.backgroundColor).toBe('#FCFCFA');
    });

    it('moved 事件仅 1:1 记录用户拖拽坐标，不触发任何 setBounds 回弹修正', async () => {
      const module = createModule();

      await module.createWindow();
      const instance = electronMocks.browserWindowInstances[0];

      // 模拟用户将窗口紧贴屏幕左下角甚至部分贴边
      instance.bounds = { x: 0, y: 760, width: 440, height: 320 };
      instance.emit('moved');

      expect(instance.setBounds).not.toHaveBeenCalled();
      expect(instance.setSize).not.toHaveBeenCalled();

      // 再次唤起卡片时应 1:1 沿用 { x: 0, y: 760 }
      await module.showCard({
        action: 'translate',
        mode: 'word',
        text: 'electron',
      });
      expect(instance.setPosition).toHaveBeenCalledWith(0, 760);
    });

    it('不再声明或注册 card:resize IPC 通道，且模块不存在 resizeCard 或 getCurrentAction', () => {
      expect('CARD_RESIZE' in IPC_CHANNELS).toBe(false);
      expect(Object.values(IPC_CHANNELS)).not.toContain('card:resize');

      registerCardControllers();
      expect(electronMocks.registeredIpcHandlers.has('card:resize')).toBe(false);
      expect(electronMocks.registeredIpcHandlers.has(IPC_CHANNELS.CARD_HIDE)).toBe(true);
      expect(electronMocks.registeredIpcHandlers.has(IPC_CHANNELS.CARD_OPEN_IN_HOME)).toBe(true);
      expect('resizeCard' in CardWindowModule.prototype).toBe(false);
      expect('getCurrentAction' in CardWindowModule.prototype).toBe(false);
    });

    it('冷启动 loadURL 期间触发 did-finish-load 时仅派发一次动作，复用窗口时同样只派发一次', async () => {
      const module = createModule();

      const originalCreate = module.createWindow.bind(module);
      vi.spyOn(module, 'createWindow').mockImplementation(async () => {
        const win = await originalCreate();
        const instance = electronMocks.browserWindowInstances[0];
        for (const fn of instance.webContentsListeners.get('did-finish-load') ?? []) {
          fn();
        }
        return win;
      });

      await module.showCard({
        action: 'translate',
        mode: 'word',
        text: 'electron',
      });

      const instance = electronMocks.browserWindowInstances[0];
      expect(instance.webContents.send).toHaveBeenCalledTimes(1);
      expect(instance.webContents.send).toHaveBeenCalledWith(
        IPC_CHANNELS.CARD_EVENT_ACTION,
        expect.objectContaining({ action: 'translate', text: 'electron' }),
      );

      // 模拟复用已存在窗口再次唤起
      await module.showCard({
        action: 'notice',
        notice: '未获取到选中文本',
        text: '',
      });
      expect(instance.webContents.send).toHaveBeenCalledTimes(2);
      expect(instance.webContents.send).toHaveBeenLastCalledWith(
        IPC_CHANNELS.CARD_EVENT_ACTION,
        expect.objectContaining({ action: 'notice', notice: '未获取到选中文本' }),
      );
    });

    it('浅色单主题下卡片窗口首帧底色固定对齐内浮纸面 #FCFCFA 且不注入 theme query', async () => {
      const module = createModule();

      await module.createWindow();
      const instance = electronMocks.browserWindowInstances[0];

      expect(instance.options.backgroundColor).toBe('#FCFCFA');
      expect(instance.loadURL).toHaveBeenCalledWith('http://localhost:3000/card');
      expect(instance.setBackgroundColor).not.toHaveBeenCalled();
    });
  });

  describe('DIP 坐标计算与多屏/越界翻转 (RC-02/RC-03)', () => {
    it('常规选区默认定位在选区右下方 8px 处 (Priority 1)', () => {
      const selection = { x: 200, y: 200, width: 80, height: 24 };
      const bounds = calculateCardBounds({
        selectionRect: selection,
        workArea: mockWorkArea,
      });

      expect(bounds.x).toBe(200 + 80 + 8); // 288
      expect(bounds.y).toBe(200 + 24 + 8); // 232
      expect(bounds.width).toBe(440);
      expect(bounds.height).toBe(320);
    });

    it('右下空间不足时，自动向内翻转至下方居中 (Priority 2)', () => {
      // 靠近屏幕右边界 (x: 1600)，右下放不下 440px，但下方居中可放下
      const selection = { x: 1600, y: 200, width: 100, height: 24 };
      const bounds = calculateCardBounds({
        selectionRect: selection,
        workArea: mockWorkArea,
      });

      // 居中于选区 (1600 + 50 - 220 = 1430)
      expect(bounds.x).toBe(1430);
      expect(bounds.y).toBe(200 + 24 + 8);
    });

    it('下方空间不足时，自动向上翻转至选区上方居中 (Priority 3)', () => {
      // 靠近屏幕底部 (y: 950)，下方放不下 320px，上方居中可放下
      const selection = { x: 1600, y: 950, width: 100, height: 24 };
      const bounds = calculateCardBounds({
        selectionRect: selection,
        workArea: mockWorkArea,
      });

      expect(bounds.x).toBe(1430);
      expect(bounds.y).toBe(950 - 8 - 320); // 622
    });

    it('四周均放不下时，翻转至屏幕右侧固定位置 (Priority 5)', () => {
      // 极端靠右边界 (x: 1800)，上方下方居中均超出屏幕
      const selection = { x: 1800, y: 950, width: 100, height: 24 };
      const bounds = calculateCardBounds({
        selectionRect: selection,
        workArea: mockWorkArea,
      });

      // 屏幕右侧固定 16px: 1920 - 440 - 16 = 1464
      expect(bounds.x).toBe(1464);
    });

    it('极端小屏下高度受控于 45% 工作区高度上限', () => {
      const tinyWorkArea: RectangleLike = { x: 0, y: 0, width: 800, height: 500 };
      const selection = { x: 100, y: 100, width: 80, height: 24 };
      const bounds = calculateCardBounds({
        selectionRect: selection,
        workArea: tinyWorkArea,
      });

      expect(bounds.height).toBe(Math.floor(500 * CARD_WINDOW_MAX_WORK_AREA_RATIO));
      expect(bounds.height).toBe(225);
    });
  });

  describe('全局热键 Alt+W 与选区校验调度 (FR-11, RC-09, IA-23/24)', () => {
    it('无选区文本时直接返回内联提示「未获取到选中文本」，不发请求', () => {
      const dispatch = resolveSelectionDispatch('');
      expect(dispatch.action).toBe('notice');
      expect(dispatch.notice).toBe('未获取到选中文本');
    });

    it('非英文文本（英文占比 < 30%）直接返回「当前仅支持英文翻译」，不发请求', () => {
      const dispatch = resolveSelectionDispatch('这是一段测试文本');
      expect(dispatch.action).toBe('notice');
      expect(dispatch.notice).toBe('当前仅支持英文翻译');
    });

    it('合法英文单词自动推断为 word 模式', () => {
      const dispatch = resolveSelectionDispatch('electron');
      expect(dispatch.action).toBe('translate');
      expect(dispatch.mode).toBe('word');
    });

    it('合法英文长句自动推断为 sentence 模式', () => {
      const dispatch = resolveSelectionDispatch(
        'Build modern desktop applications with Electron and React.',
      );
      expect(dispatch.action).toBe('translate');
      expect(dispatch.mode).toBe('sentence');
    });

    it('英文占比 >= 30% 的中英混排能够通过英文校验', () => {
      expect(isEnglishText('React 19 是现代前端框架')).toBe(true);
    });
  });

  describe('卡片驻留、置顶与取消自动关闭 (spec #93 §4)', () => {
    it('创建窗口默认不置顶（alwaysOnTop:false），仍保留 skipTaskbar 与固定视口', async () => {
      const module = createModule();
      await module.createWindow();

      const instance = electronMocks.browserWindowInstances[0];
      expect(instance.options.alwaysOnTop).toBe(false);
      expect(instance.options.skipTaskbar).toBe(true);
      expect(instance.options.width).toBe(440);
      expect(instance.options.height).toBe(320);
    });

    it('未置顶时 showCard 执行不夺焦瞬态抬升后立即复位', async () => {
      const module = createModule();
      await module.showCard({ action: 'translate', mode: 'word', text: 'electron' });

      const instance = electronMocks.browserWindowInstances[0];
      expect(instance.visibilityCalls).toEqual([
        'setAlwaysOnTop:true',
        'showInactive',
        'setAlwaysOnTop:false',
      ]);
    });

    it('已置顶时 showCard 只做无焦点展示，不重复 setAlwaysOnTop(true)', async () => {
      const module = createModule();
      await module.createWindow();
      const instance = electronMocks.browserWindowInstances[0];

      module.setPin(true);
      instance.visibilityCalls.length = 0;

      await module.showCard({ action: 'translate', mode: 'word', text: 'electron' });
      // 窗口已是置顶态，再调一次 setAlwaysOnTop(true) 是纯冗余原生调用
      expect(instance.visibilityCalls).toEqual(['showInactive']);
    });

    it('setPin 同步内存态与原生窗口 alwaysOnTop', async () => {
      const module = createModule();
      await module.createWindow();
      const instance = electronMocks.browserWindowInstances[0];

      expect(module.getPinStatus()).toBe(false);
      module.setPin(true);
      expect(module.getPinStatus()).toBe(true);
      expect(instance.setAlwaysOnTop).toHaveBeenLastCalledWith(true);

      module.setPin(false);
      expect(module.getPinStatus()).toBe(false);
      expect(instance.setAlwaysOnTop).toHaveBeenLastCalledWith(false);
    });

    it('不再注册 blur 监听，也不再监听外部点击/前台切换/主窗获焦', async () => {
      const module = createModule();
      await module.enable({ app: electronMocks.mockApp } as unknown as ModuleContext);
      await module.createWindow();
      const instance = electronMocks.browserWindowInstances[0];

      expect(electronMocks.captureListeners.has('foreground_changed')).toBe(false);
      expect(electronMocks.captureListeners.has('dot_hidden')).toBe(false);
      expect(electronMocks.captureListeners.has('dot_clicked')).toBe(true);
      expect(instance.listeners.has('blur')).toBe(false);

      const appEvents = electronMocks.mockApp.on.mock.calls.map((call) => call[0]);
      expect(appEvents).not.toContain('browser-window-focus');
    });

    it('外部点击 / 前台切换 / 卡片失焦均不再隐藏卡片', async () => {
      const module = createModule();
      await module.enable({ app: electronMocks.mockApp } as unknown as ModuleContext);
      await module.showCard({ action: 'translate', mode: 'word', text: 'electron' });
      const instance = electronMocks.browserWindowInstances[0];

      emitCaptureEvent('dot_hidden', { reason: 'outside_click', seq: 1 });
      emitCaptureEvent('foreground_changed', {
        processName: 'notepad.exe',
        processId: 30000,
        windowTitle: 'Untitled - Notepad',
      });
      instance.emit('blur');

      expect(instance.hide).not.toHaveBeenCalled();
    });

    it('hideCard 只隐藏窗口，不再中止 card 来源的翻译请求', async () => {
      const module = createModule();
      await module.showCard({ action: 'translate', mode: 'word', text: 'electron' });
      const instance = electronMocks.browserWindowInstances[0];

      module.hideCard();

      expect(instance.hide).toHaveBeenCalledTimes(1);
    });

    it('openInHome 仅隐藏卡片，不中止进行中的请求', async () => {
      const module = createModule();
      await module.showCard({ action: 'translate', mode: 'word', text: 'electron' });
      const instance = electronMocks.browserWindowInstances[0];

      module.openInHome({ text: 'electron', mode: 'word' });

      expect(instance.hide).toHaveBeenCalledTimes(1);
    });

    it('加载未完成时隐藏卡片，首帧就绪不再把卡片重新弹出（展示意图版本号）', async () => {
      const module = createModule();
      await module.createWindow();
      const instance = electronMocks.browserWindowInstances[0];
      instance.webContents.isLoading.mockReturnValue(true);

      await module.showCard({ action: 'translate', mode: 'word', text: 'electron' });
      // 首帧未就绪，此刻还没展示（用可见性判定会在这里误杀正常展示）
      expect(instance.visibilityCalls).toEqual([]);

      module.hideCard();
      instance.emit('ready-to-show');

      // 只有 hide 生效：已被作废的展示意图不得调用 revealCardWindow
      expect(instance.visibilityCalls).toEqual(['hide']);
      expect(instance.showInactive).not.toHaveBeenCalled();
    });

    it('展示意图未被作废时首帧就绪仍正常弹出', async () => {
      const module = createModule();
      await module.createWindow();
      const instance = electronMocks.browserWindowInstances[0];
      instance.webContents.isLoading.mockReturnValue(true);

      await module.showCard({ action: 'translate', mode: 'word', text: 'electron' });
      instance.emit('ready-to-show');

      expect(instance.visibilityCalls).toEqual([
        'setAlwaysOnTop:true',
        'showInactive',
        'setAlwaysOnTop:false',
      ]);
    });
  });

  describe('Alt+W 取词失败路由与 300ms 节流 (spec #93 §3)', () => {
    const setNow = (ms: number) => new Date(1_700_000_000_000 + ms);

    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(setNow(0));
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('300ms 内连按两次热键只探测一次，超过窗口后重新探测', async () => {
      const module = createModule();
      electronMocks.captureMock.captureCurrent.mockResolvedValue(
        createSelectionPayload({ text: 'electron' }),
      );

      await module.handleHotkey();
      vi.setSystemTime(setNow(200));
      await module.handleHotkey();
      expect(electronMocks.captureMock.captureCurrent).toHaveBeenCalledTimes(1);

      vi.setSystemTime(setNow(301));
      await module.handleHotkey();
      expect(electronMocks.captureMock.captureCurrent).toHaveBeenCalledTimes(2);
    });

    it('PasswordField 硬拦截：绝不读取剪贴板，只下发隐私提示', async () => {
      const module = createModule();
      electronMocks.captureMock.captureCurrent.mockRejectedValue(
        new CaptureProbeError('PasswordField', { processName: 'KeePass.exe' }),
      );

      await module.handleHotkey();

      expect(electronMocks.mockClipboard.readText).not.toHaveBeenCalled();
      const instance = electronMocks.browserWindowInstances[0];
      expect(instance.webContents.send).toHaveBeenCalledWith(IPC_CHANNELS.CARD_EVENT_ACTION, {
        action: 'notice',
        failureCode: 'PasswordField',
        notice: '密码输入框已跳过，保护隐私',
        text: '',
      });
    });

    it('preview 模式：TextPatternNotSupported 下发剪贴板兜底引导态', async () => {
      const module = createModule();
      electronMocks.captureMock.captureCurrent.mockRejectedValue(
        new CaptureProbeError('TextPatternNotSupported', { processName: 'chrome.exe' }),
      );
      electronMocks.mockClipboard.readText.mockReturnValue('  The quick brown fox.  ');

      await module.handleHotkey();

      const instance = electronMocks.browserWindowInstances[0];
      expect(instance.webContents.send).toHaveBeenCalledWith(
        IPC_CHANNELS.CARD_EVENT_ACTION,
        expect.objectContaining({
          action: 'notice',
          failureCode: 'TextPatternNotSupported',
          processName: 'chrome.exe',
          text: 'The quick brown fox.',
          inputSource: 'clipboard',
          clipboardFallback: {
            status: 'ready_preview',
            text: 'The quick brown fox.',
            preview: 'The quick brown fox.',
            charCount: 20,
          },
        }),
      );
    });

    it('auto 模式：有效英文剪贴板内容直接以 clipboard 来源开译', async () => {
      electronMocks.configState.clipboardFallbackMode = 'auto';
      const module = createModule();
      electronMocks.captureMock.captureCurrent.mockRejectedValue(new CaptureProbeError('Timeout'));
      electronMocks.mockClipboard.readText.mockReturnValue('pipeline');

      await module.handleHotkey();

      const instance = electronMocks.browserWindowInstances[0];
      expect(instance.webContents.send).toHaveBeenCalledWith(
        IPC_CHANNELS.CARD_EVENT_ACTION,
        expect.objectContaining({
          action: 'translate',
          mode: 'word',
          text: 'pipeline',
          inputSource: 'clipboard',
        }),
      );
    });

    it('剪贴板为空时下发 empty 引导态，不发起翻译', async () => {
      const module = createModule();
      electronMocks.captureMock.captureCurrent.mockRejectedValue(
        new CaptureProbeError('NoBoundingRects'),
      );

      await module.handleHotkey();

      const instance = electronMocks.browserWindowInstances[0];
      expect(instance.webContents.send).toHaveBeenCalledWith(
        IPC_CHANNELS.CARD_EVENT_ACTION,
        expect.objectContaining({
          action: 'notice',
          failureCode: 'NoBoundingRects',
          inputSource: 'clipboard',
          clipboardFallback: { status: 'empty', charCount: 0 },
        }),
      );
    });

    it('取词成功但文本为空时按 EmptySelection 兜底', async () => {
      const module = createModule();
      electronMocks.captureMock.captureCurrent.mockResolvedValue(
        createSelectionPayload({ text: '', paragraph: '' }),
      );
      electronMocks.mockClipboard.readText.mockReturnValue('hello world');

      await module.handleHotkey();

      const instance = electronMocks.browserWindowInstances[0];
      expect(instance.webContents.send).toHaveBeenCalledWith(
        IPC_CHANNELS.CARD_EVENT_ACTION,
        expect.objectContaining({
          action: 'notice',
          failureCode: 'EmptySelection',
          inputSource: 'clipboard',
        }),
      );
    });

    it('supervisor 抛出的纯 Error 不参与窄化：回落 Internal 后仍走剪贴板兜底（spec #93 §3）', async () => {
      const module = createModule();
      electronMocks.captureMock.captureCurrent.mockRejectedValue(new Error('Timeout'));
      electronMocks.mockClipboard.readText.mockReturnValue('hello world');

      await module.handleHotkey();

      const instance = electronMocks.browserWindowInstances[0];
      expect(instance.webContents.send).toHaveBeenCalledWith(
        IPC_CHANNELS.CARD_EVENT_ACTION,
        expect.objectContaining({
          action: 'notice',
          // 纯 Error 的 message 与枚举码同名属巧合，不得据此窄化
          failureCode: 'Internal',
          inputSource: 'clipboard',
        }),
      );
    });

    it('取词成功时按选区来源正常翻译，且不读取剪贴板', async () => {
      const module = createModule();
      electronMocks.captureMock.captureCurrent.mockResolvedValue(
        createSelectionPayload({ text: 'electron', paragraph: 'Electron in context' }),
      );

      await module.handleHotkey();

      const instance = electronMocks.browserWindowInstances[0];
      expect(instance.webContents.send).toHaveBeenCalledWith(
        IPC_CHANNELS.CARD_EVENT_ACTION,
        expect.objectContaining({
          action: 'translate',
          mode: 'word',
          text: 'electron',
          context: 'Electron in context',
          inputSource: 'selection',
        }),
      );
      expect(electronMocks.mockClipboard.readText).not.toHaveBeenCalled();
    });

    it('剪贴板读取抛错时降级为 empty 引导态：不抛未捕获异常、不回流异常详情', async () => {
      const module = createModule();
      electronMocks.captureMock.captureCurrent.mockRejectedValue(
        new CaptureProbeError('TextPatternNotSupported', { processName: 'chrome.exe' }),
      );
      electronMocks.mockClipboard.readText.mockImplementation(() => {
        throw new Error('clipboard busy: secret-token-123');
      });

      // 兜底主路径绝不向外 reject：reject 会沿热键注册回调冒泡成 unhandled rejection
      await expect(module.handleHotkey()).resolves.toBeUndefined();

      const instance = electronMocks.browserWindowInstances[0];
      expect(instance.webContents.send).toHaveBeenCalledWith(
        IPC_CHANNELS.CARD_EVENT_ACTION,
        expect.objectContaining({
          action: 'notice',
          failureCode: 'TextPatternNotSupported',
          processName: 'chrome.exe',
          inputSource: 'clipboard',
          clipboardFallback: { status: 'empty', charCount: 0 },
        }),
      );
      // 隐私红线：底层异常详情与剪贴板内容不得随下发内容透出
      expect(JSON.stringify(instance.webContents.send.mock.calls)).not.toContain(
        'secret-token-123',
      );
    });

    it('取词挂起期间再次按热键被忽略：全程只探测一次、只下发一次动作', async () => {
      const module = createModule();
      let resolveCapture: (payload: SelectionPayload) => void = () => {};
      // 同一未决 promise 回给每一次调用：若在途闸失效，第二次调用会真的等到它并重复下发
      const pendingCapture = new Promise<SelectionPayload>((resolve) => {
        resolveCapture = resolve;
      });
      electronMocks.captureMock.captureCurrent.mockReturnValue(pendingCapture);

      const first = module.handleHotkey();
      await Promise.resolve();
      expect(electronMocks.captureMock.captureCurrent).toHaveBeenCalledTimes(1);

      // 把时钟推过 300ms 节流窗口：此时只有 in-flight 标志能拦下后续按下。
      // 不 await：闸失效时它们会挂在同一未决 promise 上，用下面的同步计数断言暴露
      vi.setSystemTime(setNow(400));
      const second = module.handleHotkey();
      vi.setSystemTime(setNow(800));
      const third = module.handleHotkey();
      await Promise.resolve();
      expect(electronMocks.captureMock.captureCurrent).toHaveBeenCalledTimes(1);

      resolveCapture(createSelectionPayload({ text: 'electron' }));
      await Promise.all([first, second, third]);

      const instance = electronMocks.browserWindowInstances[0];
      expect(instance.webContents.send).toHaveBeenCalledTimes(1);
      expect(instance.webContents.send).toHaveBeenCalledWith(
        IPC_CHANNELS.CARD_EVENT_ACTION,
        expect.objectContaining({ action: 'translate', text: 'electron' }),
      );
    });
  });

  describe('剪贴板单次读取通道 (spec #93 §3)', () => {
    it('CARD_READ_CLIPBOARD 单次读取剪贴板并返回结构化评估结果', async () => {
      registerCardControllers();
      const handler = electronMocks.registeredIpcHandlers.get(IPC_CHANNELS.CARD_READ_CLIPBOARD);
      expect(handler).toBeDefined();

      electronMocks.mockClipboard.readText.mockReturnValue('pipeline');
      const result = (await handler?.({}, undefined)) as {
        success: boolean;
        data: { status: string; charCount: number };
      };

      expect(result.success).toBe(true);
      expect(result.data).toEqual({
        status: 'ready_preview',
        text: 'pipeline',
        preview: 'pipeline',
        charCount: 8,
      });
      expect(electronMocks.mockClipboard.readText).toHaveBeenCalledTimes(1);
    });

    it('读剪贴板抛错时回落结构化 Result error，不回显底层异常（渲染层用 clipboardReadFailedHint）', async () => {
      registerCardControllers();
      const handler = electronMocks.registeredIpcHandlers.get(IPC_CHANNELS.CARD_READ_CLIPBOARD);
      electronMocks.mockClipboard.readText.mockImplementation(() => {
        throw new Error('clipboard busy: secret-token-123');
      });

      const result = (await handler?.({}, undefined)) as {
        success: boolean;
        error?: string;
        code?: string;
      };

      expect(result.success).toBe(false);
      expect(result.error).toBe('读取剪贴板失败，请重试');
      expect(result.code).toBe('INTERNAL_ERROR');
      // 隐私红线：剪贴板内容与底层异常详情不得随返回值（或日志）透出
      expect(JSON.stringify(result)).not.toContain('secret-token-123');
    });

    it('超长剪贴板内容只回 charCount，不把原文整个塞进跨进程返回值', async () => {
      registerCardControllers();
      const handler = electronMocks.registeredIpcHandlers.get(IPC_CHANNELS.CARD_READ_CLIPBOARD);
      electronMocks.mockClipboard.readText.mockReturnValue('a'.repeat(30_000));

      const result = (await handler?.({}, undefined)) as {
        success: boolean;
        data: { status: string; charCount: number; text?: string };
      };

      expect(result.success).toBe(true);
      expect(result.data).toEqual({ status: 'too_long', charCount: 30_000 });
      expect(result.data.text).toBeUndefined();
    });
  });
});
