import { describe, expect, it } from 'vitest';
import {
  createFirstRunNoticeStore,
  FIRST_RUN_NOTICE_STORAGE_KEY,
  shouldShowFirstRunNotice,
} from '../../src/background/first-run-notice';

function fakeStorage(initial: Record<string, unknown> = {}) {
  const data = { ...initial };
  return {
    data,
    async get(key: string) {
      return { [key]: data[key] };
    },
    async set(items: Record<string, unknown>) {
      Object.assign(data, items);
    },
  };
}

describe('一次性首次告知', () => {
  it('首次触发时返回需要提示，并把已告知状态写入扩展本地存储', async () => {
    const storage = fakeStorage();
    const store = createFirstRunNoticeStore(storage);

    expect(await shouldShowFirstRunNotice(store)).toBe(true);
    expect(storage.data[FIRST_RUN_NOTICE_STORAGE_KEY]).toBe(true);
  });

  it('之后不再重复打断', async () => {
    const storage = fakeStorage({ [FIRST_RUN_NOTICE_STORAGE_KEY]: true });
    const store = createFirstRunNoticeStore(storage);

    expect(await shouldShowFirstRunNotice(store)).toBe(false);
  });

  it('读取存储失败时按未告知处理，避免漏掉费用提示', async () => {
    const store = {
      async isAcknowledged() {
        throw new Error('storage unavailable');
      },
      async acknowledge() {},
    };

    expect(await shouldShowFirstRunNotice(store)).toBe(true);
  });

  it('写入存储失败不影响本次提示', async () => {
    const store = {
      async isAcknowledged() {
        return false;
      },
      async acknowledge() {
        throw new Error('storage unavailable');
      },
    };

    expect(await shouldShowFirstRunNotice(store)).toBe(true);
  });
});
