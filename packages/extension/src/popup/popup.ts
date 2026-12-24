import { CUSTOM_PROTOCOL_SCHEME } from '@app/shared/constants/custom-protocol';
import { LAUNCHING_APP_MESSAGE } from '../bridge/error-messages';
import type {
  BridgeStatus,
  PopupStatus,
  PopupToServiceWorkerMessage,
} from '../shared/extension-messages';

/**
 * popup：连接与翻译状态展示 + 手动唤起桌面端 / 触发 / 停止 / 关闭还原入口。
 *
 * 状态以轮询方式读取：service worker 可能在空闲时被回收，popup 不依赖长连接推送。
 */

const STATUS_POLL_INTERVAL_MS = 500;
const SNAPWORD_OPEN_URL = `${CUSTOM_PROTOCOL_SCHEME}://open`;

/** 读取状态失败 / 触发动作失败时的可见文案（上下文失效、service worker 异常等）。 */
const STATUS_FAILED_MESSAGE = '读取状态失败，请稍后重试。';
const ACTION_FAILED_MESSAGE = '操作失败，请稍后重试。';
const LAUNCH_BUTTON_IDLE_TEXT = '启动 Snapword';
const LAUNCH_BUTTON_LAUNCHING_TEXT = '正在启动…';

const BRIDGE_STATUS_TEXT: Record<BridgeStatus, string> = {
  idle: '尚未连接 Snapword 桌面端',
  connecting: '正在连接 Snapword 桌面端…',
  launching: LAUNCHING_APP_MESSAGE,
  connected: '已连接 Snapword 桌面端',
  'app-not-running': '桌面端未运行',
  'host-not-registered': '未检测到 Snapword 桥接宿主',
  'protocol-mismatch': '版本不兼容',
  'capability-missing': '桌面端不支持网页翻译',
  disconnected: '连接已断开',
};

function requireElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`popup 缺少元素 #${id}`);
  return element as T;
}

const bridgeStatusElement = requireElement<HTMLElement>('bridge-status');
const translationStatusElement = requireElement<HTMLElement>('translation-status');
const launchButton = requireElement<HTMLButtonElement>('launch');
const translateButton = requireElement<HTMLButtonElement>('translate');
const stopButton = requireElement<HTMLButtonElement>('stop');
const closeButton = requireElement<HTMLButtonElement>('close');
const errorElement = requireElement<HTMLElement>('action-error');

/** 动作失败后的反馈不得被后续轮询立刻抹掉（轮询每 500ms 一次）。 */
let actionFailed = false;
/** launch-app 请求在途锁：避免 500ms 轮询在应答返回前短暂恢复按钮可点。 */
let launchRequestInFlight = false;

function showError(text: string): void {
  errorElement.textContent = text;
  errorElement.hidden = false;
}

function clearError(): void {
  errorElement.textContent = '';
  errorElement.hidden = true;
}

function describeBridge(status: PopupStatus): string {
  if (status.bridge === 'connected' && status.appVersion) {
    return `${BRIDGE_STATUS_TEXT.connected}（v${status.appVersion}）`;
  }
  return status.bridgeMessage ?? BRIDGE_STATUS_TEXT[status.bridge];
}

function describeTranslation(status: PopupStatus): string {
  if (!status.translating) return '当前页面未翻译';
  if (status.pendingSegments > 0) return `翻译中，剩余 ${status.pendingSegments} 段`;
  return '当前页面已翻译';
}

function canOfferLaunch(bridge: BridgeStatus): boolean {
  return bridge === 'app-not-running' || bridge === 'host-not-registered';
}

function render(status: PopupStatus): void {
  bridgeStatusElement.dataset.state = status.bridge;
  bridgeStatusElement.textContent = describeBridge(status);
  translationStatusElement.textContent = describeTranslation(status);

  const isLaunching = status.bridge === 'launching';
  const isLaunchLocked = isLaunching || launchRequestInFlight;
  launchButton.hidden = !isLaunchLocked && !canOfferLaunch(status.bridge);
  launchButton.disabled = isLaunchLocked;
  launchButton.textContent = isLaunchLocked
    ? LAUNCH_BUTTON_LAUNCHING_TEXT
    : LAUNCH_BUTTON_IDLE_TEXT;

  translateButton.disabled = isLaunchLocked;
  stopButton.disabled = status.pendingSegments === 0;
  closeButton.disabled = !status.translating;
}

/**
 * 在 popup 用户手势上下文中通过临时隐藏锚点触发自定义协议唤起，
 * 不新增 manifest 权限、不创建残留空白标签页，也不导航替换 popup 页面本身。
 */
function openSnapwordProtocol(): void {
  const link = document.createElement('a');
  link.href = SNAPWORD_OPEN_URL;
  link.hidden = true;
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
  }
}

async function launchApp(): Promise<void> {
  if (launchRequestInFlight) return;
  launchRequestInFlight = true;
  launchButton.disabled = true;
  launchButton.textContent = LAUNCH_BUTTON_LAUNCHING_TEXT;
  let status: PopupStatus | undefined;
  try {
    // 先通知后台进入 launching 并收到应答，再触发外部协议，避免系统弹窗抢走焦点关闭 popup 导致消息丢失
    const message: PopupToServiceWorkerMessage = { type: 'popup:launch-app' };
    status = (await chrome.runtime.sendMessage(message)) as PopupStatus | undefined;
  } catch {
    actionFailed = true;
    showError(ACTION_FAILED_MESSAGE);
    launchButton.disabled = false;
    launchButton.textContent = LAUNCH_BUTTON_IDLE_TEXT;
    return;
  } finally {
    launchRequestInFlight = false;
  }
  actionFailed = false;
  clearError();
  if (status) render(status);
  if (status?.bridge !== 'launching') return;
  openSnapwordProtocol();
}

async function activeTabId(): Promise<number | null> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab?.id ?? null;
}

async function refresh(): Promise<void> {
  let tabId: number | null;
  try {
    tabId = await activeTabId();
  } catch {
    // chrome.tabs.query 异常：按状态读取失败给出可见文案，不得成为未捕获拒绝
    showError(STATUS_FAILED_MESSAGE);
    return;
  }
  // 没有活动标签页：不向 service worker 发 tabId: null
  if (tabId === null) return;
  try {
    const request: PopupToServiceWorkerMessage = { type: 'popup:get-status', tabId };
    const status = (await chrome.runtime.sendMessage(request)) as PopupStatus | undefined;
    if (status) render(status);
    if (!actionFailed) clearError();
  } catch {
    // 上下文失效 / service worker 异常：必须给用户可见反馈，不得成为未捕获拒绝
    showError(STATUS_FAILED_MESSAGE);
  }
}

async function sendAction(type: 'popup:translate' | 'popup:stop' | 'popup:close'): Promise<void> {
  let tabId: number | null;
  try {
    tabId = await activeTabId();
  } catch {
    // 取不到活动标签页等同于动作无法发出：按动作失败反馈，不得成为未捕获拒绝
    actionFailed = true;
    showError(ACTION_FAILED_MESSAGE);
    return;
  }
  if (tabId === null) return;
  try {
    const message: PopupToServiceWorkerMessage = { type, tabId };
    await chrome.runtime.sendMessage(message);
  } catch {
    // 只有动作本身没发出去才算动作失败；此时不读状态，也不让轮询抹掉这次反馈
    actionFailed = true;
    showError(ACTION_FAILED_MESSAGE);
    return;
  }
  // 动作已成功发出：后续只是读状态，其失败由 refresh 自己反馈，不得记为动作失败
  actionFailed = false;
  clearError();
  await refresh();
}

launchButton.addEventListener('click', () => {
  void launchApp();
});
translateButton.addEventListener('click', () => {
  void sendAction('popup:translate');
});
stopButton.addEventListener('click', () => {
  void sendAction('popup:stop');
});
closeButton.addEventListener('click', () => {
  void sendAction('popup:close');
});

void refresh();
setInterval(() => {
  void refresh();
}, STATUS_POLL_INTERVAL_MS);
