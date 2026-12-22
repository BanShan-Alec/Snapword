import type { DeepLinkAction } from '@app/shared/schemas/deep-link';
import { PRIMARY_NAV_ROUTES } from '@/components/layout/Sidebar/lib/sidebar';
import {
  SETTINGS_SECTION_NAVIGATE_EVENT,
  SETTINGS_SECTION_STORAGE_KEY,
} from '@/lib/settings-sections';
import type { PendingDeepLinkTranslate } from '@/stores/useAppStore';

export interface DeepLinkConsumerDeps {
  navigate: (to: string) => void;
  setPendingTranslate: (payload: PendingDeepLinkTranslate) => void;
  focusTranslateInput: () => void;
  storage?: Pick<Storage, 'setItem' | 'removeItem'> | null;
  targetWindow?: Pick<Window, 'dispatchEvent'> | null;
}

const consumedDeepLinkActions = new WeakSet<object>();

/**
 * 消费一次主进程派发的深链动作（ADR-0018 / spec 153）：
 * - 通过对象引用 WeakSet 幂等防重：preload 粘性通道在重挂载/StrictMode 重放同一引用时不重复触发；
 *   每次真实 IPC 投递均产生新对象引用，因此用户连续两次触发相同 URL 仍会正常响应。
 * - `translate` 分支严格只填不译，绝不调用任何翻译 IPC。
 */
export function applyDeepLinkAction(
  action: DeepLinkAction,
  deps: DeepLinkConsumerDeps,
  consumed: WeakSet<object> = consumedDeepLinkActions,
): boolean {
  if (consumed.has(action)) {
    return false;
  }
  consumed.add(action);

  const storage =
    deps.storage !== undefined
      ? deps.storage
      : typeof window !== 'undefined'
        ? window.sessionStorage
        : null;
  const targetWindow =
    deps.targetWindow !== undefined
      ? deps.targetWindow
      : typeof window !== 'undefined'
        ? window
        : null;

  switch (action.type) {
    case 'vocabulary':
      deps.navigate(PRIMARY_NAV_ROUTES.vocabulary);
      return true;

    case 'settings':
      try {
        if (action.section) {
          storage?.setItem(SETTINGS_SECTION_STORAGE_KEY, action.section);
        } else {
          storage?.removeItem(SETTINGS_SECTION_STORAGE_KEY);
        }
      } catch {
        // 忽略沙盒或隐私模式下的存储写入异常
      }
      if (action.section) {
        targetWindow?.dispatchEvent(
          new CustomEvent(SETTINGS_SECTION_NAVIGATE_EVENT, { detail: action.section }),
        );
      }
      deps.navigate(PRIMARY_NAV_ROUTES.settings);
      return true;

    case 'translate':
      deps.setPendingTranslate(
        action.truncated ? { text: action.text, truncated: true } : { text: action.text },
      );
      deps.navigate(PRIMARY_NAV_ROUTES.translation);
      deps.focusTranslateInput();
      return true;
  }
}
