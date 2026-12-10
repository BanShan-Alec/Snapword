import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import {
  type ClipboardFallbackMode,
  DEFAULT_CLIPBOARD_FALLBACK_MODE,
  HOTKEY_DEDUPE_WINDOW_MS,
  MAX_TRANSLATABLE_CHARS_LABEL,
} from '@app/shared/constants/preferences';
import { WINDOW_IDS } from '@app/shared/constants/windows';
import type { SelectionPayload } from '@app/shared/schemas/capture';
import type { CardOpenInHomeInput } from '@app/shared/schemas/card';
import type { CardActionPayload, ClipboardFallbackStatus } from '@app/shared/types/card';
import { BrowserWindow, clipboard, globalShortcut, screen } from 'electron';
import type { AppInitConfig } from '../../AppInitConfig';
import type { AppModule } from '../../AppModule';
import { getPackedEnvArgument } from '../../env';
import type { ModuleContext } from '../../ModuleContext';
import { CaptureProbeError, getCaptureSupervisorModule } from '../capture-supervisor.module';
import { getAppConfigStore } from '../config.module';
import { getLogManager } from '../log.module';
import { calculateCardBounds } from './card-geometry';
import { evaluateClipboardFallback, resolveSelectionDispatch } from './card-shortcut';
import { getHomeWindowModule } from './home-window.module';
import { getWindowBackgroundColor } from './titlebar-overlay';
import { forgetWindow, getWindow, registerWindow, sendToWindow } from './window-registry';
import { attachWindowsWindowRepaint } from './window-repaint';

export interface CardWindowModuleOptions {
  initConfig: AppInitConfig;
  openDevTools?: boolean;
}

/** 密码框安全拦截提示：绝不读取剪贴板，也不提供任何剪贴板/OCR 入口 */
const PASSWORD_FIELD_NOTICE = '密码输入框已跳过，保护隐私';

/** 剪贴板兜底各状态的引导文案（差异化由 `failureCode` + `status` 共同承担） */
const CLIPBOARD_FALLBACK_NOTICES: Readonly<Record<ClipboardFallbackStatus, string>> = {
  empty: '剪贴板为空，复制英文原文后再试',
  non_english: '剪贴板里没有可翻译的英文',
  too_long: `剪贴板内容过长（超过 ${MAX_TRANSLATABLE_CHARS_LABEL} 字），请重新复制`,
  ready_preview: '复制英文原文后，点击「读取剪贴板」或再按一次热键',
};

export class CardWindowModule implements AppModule {
  private readonly preload: { path: string };
  private readonly renderer: { path: string } | URL;
  private readonly openDevTools: boolean;
  private readonly logger = getLogManager().scoped('CardWindowModule');

  private lastDraggedPosition: { x: number; y: number } | null = null;
  private pendingAction: CardActionPayload | null = null;
  /** 图钉态：仅本次运行记住，控制窗口 alwaysOnTop（spec #93 §4） */
  private isPinned = false;

  private currentHotkey: string | null = null;
  /** 上次热键受理时间戳，用于 300ms 连按节流 */
  private lastHotkeyAt = 0;

  constructor({ initConfig, openDevTools = false }: CardWindowModuleOptions) {
    this.preload = initConfig.preload;
    this.renderer = initConfig.windows.card;
    this.openDevTools = openDevTools;
  }

  async enable({ app: electronApp }: ModuleContext): Promise<void> {
    await electronApp.whenReady();

    // 1. 注册全局划词热键（来自配置，默认 Alt+W）(RC-01 / RC-09)
    this.registerHotkey(getAppConfigStore().get('hotkey') || 'Alt+W');

    // 2. 监听圆点点击事件驱动卡片 (B-02 §7)
    // 卡片永不因外部点击、前台应用切换、主窗口获焦或自身失焦自动关闭（spec #93 §4），故仅挂此一处
    try {
      const captureSupervisor = getCaptureSupervisorModule();
      captureSupervisor.on('dot_clicked', (payload: SelectionPayload) => {
        this.handleDotClicked(payload).catch((err) => {
          this.logger.error('Failed to trigger card on dot click:', err);
        });
      });
    } catch (err) {
      this.logger.warn('Failed to attach captureSupervisor listeners:', err);
    }

    electronApp.on('will-quit', () => {
      try {
        if (this.currentHotkey) globalShortcut.unregister(this.currentHotkey);
      } catch {
        // ignore
      }
    });
  }

  private registerHotkey(accelerator: string): boolean {
    try {
      const registered = globalShortcut.register(accelerator, () => {
        this.handleHotkey().catch((err) => {
          this.logger.error(`Failed to trigger card on ${accelerator} shortcut:`, err);
        });
      });
      if (registered) {
        this.currentHotkey = accelerator;
        this.logger.info(`Registered card global shortcut ${accelerator} successfully`);
        return true;
      }
      this.logger.warn(`Failed to register card global shortcut ${accelerator} (may be occupied)`);
      return false;
    } catch (err) {
      this.logger.error(`Exception registering card global shortcut ${accelerator}:`, err);
      return false;
    }
  }

  /** 配置热键变更后重新注册：先注册新键，成功后再解绑旧键；失败则保留旧键不丢失 */
  public reregisterHotkey(next: string): void {
    const accelerator = next || 'Alt+W';
    if (accelerator === this.currentHotkey) return;
    const previous = this.currentHotkey;
    const ok = this.registerHotkey(accelerator);
    if (ok && previous && previous !== accelerator) {
      try {
        globalShortcut.unregister(previous);
      } catch {
        // ignore
      }
    }
  }

  /** 只读查询当前配置热键与系统注册状态（供自检诊断使用） */
  public getHotkeyStatus(): {
    configuredHotkey: string;
    registeredHotkey: string | null;
    isRegistered: boolean;
  } {
    const configuredHotkey = getAppConfigStore().get('hotkey') || 'Alt+W';
    let isRegistered = false;
    try {
      isRegistered = globalShortcut.isRegistered(configuredHotkey);
    } catch {
      isRegistered = false;
    }
    return {
      configuredHotkey,
      registeredHotkey: this.currentHotkey,
      isRegistered,
    };
  }

  /**
   * 创建或复用独立的 440×320 固定视口无边框 Card BrowserWindow (RC-01 / RC-03)
   *
   * 默认不置顶：驻留靠 `showCard()` 的瞬态抬升 + 图钉显式置顶（spec #93 §4）。
   */
  async createWindow(): Promise<BrowserWindow> {
    const existing = getWindow(WINDOW_IDS.CARD);
    if (existing && !existing.isDestroyed()) {
      return existing;
    }

    this.logger.info(
      `Creating Card browser window (440x320 native frameless, pinned=${this.isPinned})`,
    );

    const primaryDisplay = screen.getPrimaryDisplay();
    const initialBounds = calculateCardBounds({
      selectionRect: null,
      workArea: primaryDisplay.workArea,
      lastDraggedPosition: this.lastDraggedPosition,
    });

    const browserWindow = new BrowserWindow({
      name: WINDOW_IDS.CARD,
      show: false,
      width: initialBounds.width,
      height: initialBounds.height,
      x: initialBounds.x,
      y: initialBounds.y,
      frame: false,
      alwaysOnTop: false,
      skipTaskbar: true,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      transparent: false,
      hasShadow: true,
      backgroundColor: getWindowBackgroundColor(WINDOW_IDS.CARD),
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webviewTag: false,
        preload: this.preload.path,
        additionalArguments: [getPackedEnvArgument()],
      },
    });

    getLogManager().logWindowStarted(WINDOW_IDS.CARD);
    registerWindow(WINDOW_IDS.CARD, browserWindow);

    browserWindow.on('closed', () => {
      forgetWindow(WINDOW_IDS.CARD, browserWindow);
    });

    // 仅记录用户手动拖拽坐标，废除松手强行吸附回弹 (RC-13)
    // 同时废除「拖离 6 DIP 自动防误关（auto_pin）」副作用（spec #93 §4）
    browserWindow.on('moved', () => {
      if (browserWindow.isDestroyed()) return;
      const currentBounds = browserWindow.getBounds();
      this.lastDraggedPosition = { x: currentBounds.x, y: currentBounds.y };
    });

    attachWindowsWindowRepaint(browserWindow);

    browserWindow.webContents.on('did-finish-load', () => {
      if (this.pendingAction && !browserWindow.isDestroyed()) {
        const action = this.pendingAction;
        this.pendingAction = null;
        sendToWindow(WINDOW_IDS.CARD, IPC_CHANNELS.CARD_EVENT_ACTION, action);
      }
    });

    if (this.openDevTools) {
      browserWindow.webContents.openDevTools({ mode: 'detach' });
    }

    const targetUrl =
      this.renderer instanceof URL
        ? new URL(this.renderer.toString())
        : new URL(`file://${this.renderer.path}`);

    await browserWindow.loadURL(targetUrl.toString());

    return browserWindow;
  }

  /**
   * 展示卡片并派发翻译动作或内联提示 (RC-01: 不夺取键盘焦点)
   *
   * 日志铁律：只记动作、模式与字符数，选中/剪贴板原文一律不入日志。
   */
  async showCard(action: CardActionPayload): Promise<void> {
    this.logger.info(
      `showCard: action=${action.action}, mode=${action.mode ?? 'none'}, chars=${
        action.text?.length ?? 0
      }, source=${action.inputSource ?? 'selection'}`,
    );
    // 先写入 pendingAction，防止 createWindow() 内部 loadURL 完成触发 did-finish-load 时尚未赋值
    this.pendingAction = action;
    const win = await this.createWindow();

    const selectionRect = action.selection?.rects?.[0] ?? null;

    let targetDisplay = screen.getPrimaryDisplay();
    if (selectionRect) {
      targetDisplay = screen.getDisplayMatching({
        x: selectionRect.x,
        y: selectionRect.y,
        width: selectionRect.width,
        height: selectionRect.height,
      });
    } else {
      const cursor = screen.getCursorScreenPoint();
      targetDisplay = screen.getDisplayNearestPoint(cursor);
    }

    const bounds = calculateCardBounds({
      selectionRect,
      workArea: targetDisplay.workArea,
      lastDraggedPosition: this.lastDraggedPosition,
    });

    win.setPosition(bounds.x, bounds.y);

    if (win.webContents.isLoading()) {
      // 首次加载尚未完成，等待首帧渲染就绪后展示，动作由 did-finish-load 统一消费 pendingAction 派发
      win.once('ready-to-show', () => {
        if (!win.isDestroyed()) {
          this.revealCardWindow(win);
        }
      });
      return;
    }

    this.revealCardWindow(win);
    if (this.pendingAction) {
      const nextAction = this.pendingAction;
      this.pendingAction = null;
      sendToWindow(WINDOW_IDS.CARD, IPC_CHANNELS.CARD_EVENT_ACTION, nextAction);
    }
  }

  /**
   * 不夺焦地展示窗口（spec #93 §4）：
   * - 已置顶：保持 `alwaysOnTop` 并 `showInactive()`；
   * - 未置顶：瞬态抬升到当前前台窗口之上（置顶 → 无焦点展示 → 立刻复位），
   *   切去其他应用后自然退居底层。
   */
  private revealCardWindow(win: BrowserWindow): void {
    win.setAlwaysOnTop(true);
    win.showInactive();
    if (!this.isPinned) {
      win.setAlwaysOnTop(false);
    }
  }

  /**
   * 隐藏卡片窗口 (RC-14)
   *
   * 关窗不再中止进行中的翻译请求（spec #93 §4），请求生命周期归请求协调器管理。
   */
  hideCard(): void {
    this.pendingAction = null;
    const win = getWindow(WINDOW_IDS.CARD);
    if (win && !win.isDestroyed()) {
      win.hide();
      this.logger.info('Card window hidden');
    }
  }

  /**
   * 切换窗口置顶（图钉）状态 (spec #93 §4)
   */
  setPin(pin: boolean): void {
    this.isPinned = pin;
    const win = getWindow(WINDOW_IDS.CARD);
    if (win && !win.isDestroyed()) {
      win.setAlwaysOnTop(pin);
    }
    this.logger.info(`Card always-on-top ${pin ? 'enabled' : 'disabled'}`);
  }

  getPinStatus(): boolean {
    return this.isPinned;
  }

  /**
   * 在主窗口打开当前内容并隐藏卡片 (RC-18 / IA-25)
   *
   * 交接不中止在途请求：主窗口经 `requestId` 无缝续接（spec #93 §4）。
   */
  openInHome(data?: CardOpenInHomeInput): void {
    this.hideCard();
    const homeModule = getHomeWindowModule();
    if (homeModule) {
      homeModule
        .restoreOrCreateWindow(true)
        .then((win) => {
          if (win && !win.isDestroyed() && data) {
            sendToWindow(WINDOW_IDS.HOME, IPC_CHANNELS.CARD_EVENT_OPEN_IN_HOME, data);
          }
        })
        .catch((err) => {
          this.logger.error('Failed to restore home window from card:', err);
        });
    }
  }

  /**
   * 处理 Alt+W 全局热键唤起 (IA-23 / IA-24 / RC-09)
   *
   * 300ms 节流窗口内的连按/长按直接忽略；取词失败按失败码路由到剪贴板兜底。
   */
  async handleHotkey(): Promise<void> {
    const now = Date.now();
    if (now - this.lastHotkeyAt < HOTKEY_DEDUPE_WINDOW_MS) {
      this.logger.info('Hotkey ignored: within dedupe window');
      return;
    }
    this.lastHotkeyAt = now;

    const capture = getCaptureSupervisorModule();
    let selection: SelectionPayload | null = null;

    try {
      selection = await capture.captureCurrent('hotkey', 500);
    } catch (err) {
      const probeError = CaptureProbeError.fromUnknown(err);
      this.logger.warn(`Failed to capture selection from hotkey: code=${probeError.code}`);
      await this.handleCaptureFailure(probeError);
      return;
    }

    const text = selection.text;
    if (!text.trim()) {
      // 取词「成功」但没有文本，等同 EmptySelection 失败，走同一兜底路由
      await this.handleCaptureFailure(new CaptureProbeError('EmptySelection'));
      return;
    }

    await this.dispatchSelection(selection, text);
  }

  /**
   * 取词失败路由（spec #93 §3）：
   * - `PasswordField` 安全硬拦截，绝不读取剪贴板；
   * - 其余失败读取一次剪贴板并经 `evaluateClipboardFallback` 决定自动开译或引导态。
   */
  private async handleCaptureFailure(error: CaptureProbeError): Promise<void> {
    if (error.code === 'PasswordField') {
      this.logger.info('Capture blocked: password field detected');
      await this.showCard({
        action: 'notice',
        failureCode: 'PasswordField',
        notice: PASSWORD_FIELD_NOTICE,
        text: '',
      });
      return;
    }

    const evaluation = evaluateClipboardFallback(
      await clipboard.readText(),
      this.getClipboardFallbackMode(),
    );
    // 隐私红线：只记状态与字符数，剪贴板原文严禁入日志
    this.logger.info(
      `Clipboard fallback evaluated: status=${evaluation.status}, charCount=${
        evaluation.charCount ?? 0
      }`,
    );

    if (evaluation.status === 'auto_translate') {
      await this.showCard({
        action: 'translate',
        mode: evaluation.mode,
        text: evaluation.text,
        context: '',
        inputSource: 'clipboard',
      });
      return;
    }

    await this.showCard({
      action: 'notice',
      notice: CLIPBOARD_FALLBACK_NOTICES[evaluation.status],
      text: evaluation.text ?? '',
      failureCode: error.code,
      processName: error.processName,
      inputSource: 'clipboard',
      clipboardFallback: evaluation,
    });
  }

  private getClipboardFallbackMode(): ClipboardFallbackMode {
    return getAppConfigStore().get('clipboardFallbackMode') ?? DEFAULT_CLIPBOARD_FALLBACK_MODE;
  }

  /** 选区文本按语言/长度校验结果分发为翻译动作或内联提示 */
  private async dispatchSelection(payload: SelectionPayload | null, text: string): Promise<void> {
    const dispatch = resolveSelectionDispatch(text);

    if (dispatch.action === 'notice') {
      await this.showCard({
        action: 'notice',
        notice: dispatch.notice,
        text,
        selection: payload ?? undefined,
        inputSource: 'selection',
      });
      return;
    }

    await this.showCard({
      action: 'translate',
      mode: dispatch.mode,
      text,
      context: payload?.paragraph ?? '',
      selection: payload ?? undefined,
      inputSource: 'selection',
    });
  }

  /**
   * 处理圆点点击唤起
   */
  async handleDotClicked(payload: SelectionPayload): Promise<void> {
    this.logger.info(
      `handleDotClicked: pid=${payload.processId}, chars=${payload.text?.length ?? 0}`,
    );
    await this.dispatchSelection(payload, payload.text ?? '');
  }
}

let cardWindowModule: CardWindowModule | null = null;

export function getCardWindowModule(): CardWindowModule {
  if (!cardWindowModule) {
    throw new Error('CardWindowModule has not been initialized');
  }
  return cardWindowModule;
}

export function createCardWindowModule(options: CardWindowModuleOptions): CardWindowModule {
  if (!cardWindowModule) {
    cardWindowModule = new CardWindowModule(options);
  }
  return cardWindowModule;
}
