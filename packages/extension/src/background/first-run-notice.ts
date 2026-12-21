/**
 * 一次性首次告知（ADR-0014 §6）：首次触发网页翻译时提示将消耗已配置的模型额度、
 * 消耗可在桌面端历史查看，之后不再重复打断。状态持久化在扩展本地存储。
 */

/** 面向用户的一次性告知文案（非阻断，页内自动消失）。 */
export const FIRST_RUN_NOTICE_MESSAGE =
  '网页翻译将消耗你在 Snapword 中已配置的模型额度，实际消耗可在桌面端历史中查看。';

export const FIRST_RUN_NOTICE_STORAGE_KEY = 'snapword.pageTranslation.firstRunNoticeAcknowledged';

/** 只依赖 chrome.storage.local 的最小能力，便于注入假实现做契约测试。 */
export interface KeyValueStorage {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

export interface FirstRunNoticeStore {
  isAcknowledged(): Promise<boolean>;
  acknowledge(): Promise<void>;
}

export function createFirstRunNoticeStore(storage: KeyValueStorage): FirstRunNoticeStore {
  return {
    async isAcknowledged() {
      const result = await storage.get(FIRST_RUN_NOTICE_STORAGE_KEY);
      return result[FIRST_RUN_NOTICE_STORAGE_KEY] === true;
    },
    async acknowledge() {
      await storage.set({ [FIRST_RUN_NOTICE_STORAGE_KEY]: true });
    },
  };
}

/**
 * 本次触发是否需要显示首次告知。
 *
 * 读失败按「未告知」处理：宁可多提示一次，也不让用户在不知情的情况下产生消耗。
 */
export async function shouldShowFirstRunNotice(store: FirstRunNoticeStore): Promise<boolean> {
  let acknowledged = false;
  try {
    acknowledged = await store.isAcknowledged();
  } catch {
    acknowledged = false;
  }
  if (acknowledged) return false;

  try {
    await store.acknowledge();
  } catch {
    // 写入失败只意味着下次还会提示一次，不阻断本次翻译
  }
  return true;
}
