import type {
  BridgeStatus,
  PopupStatus,
  PopupToServiceWorkerMessage,
} from '../shared/extension-messages';

/**
 * popup：连接与翻译状态展示 + 触发/停止/关闭还原入口。
 *
 * 状态以轮询方式读取：service worker 可能在空闲时被回收，popup 不依赖长连接推送。
 */

const STATUS_POLL_INTERVAL_MS = 500;

/** 读取状态失败 / 触发动作失败时的可见文案（上下文失效、service worker 异常等）。 */
const STATUS_FAILED_MESSAGE = '读取状态失败，请稍后重试。';
const ACTION_FAILED_MESSAGE = '操作失败，请稍后重试。';

const BRIDGE_STATUS_TEXT: Record<BridgeStatus, string> = {
  idle: '尚未连接 Snapword 桌面端',
  connecting: '正在连接 Snapword 桌面端…',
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
const translateButton = requireElement<HTMLButtonElement>('translate');
const stopButton = requireElement<HTMLButtonElement>('stop');
const closeButton = requireElement<HTMLButtonElement>('close');
const errorElement = requireElement<HTMLElement>('action-error');

/** 动作失败后的反馈不得被后续轮询立刻抹掉（轮询每 500ms 一次）。 */
let actionFailed = false;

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

function render(status: PopupStatus): void {
  bridgeStatusElement.dataset.state = status.bridge;
  bridgeStatusElement.textContent = describeBridge(status);
  translationStatusElement.textContent = describeTranslation(status);
  stopButton.disabled = status.pendingSegments === 0;
  closeButton.disabled = !status.translating;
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
