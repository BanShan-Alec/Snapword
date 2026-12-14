import {
  type HistoryAbortReason,
  type HistoryStatus,
  historyAbortReasonSchema,
  historyStatusSchema,
  type TranslationHistoryItem,
} from '@app/shared/schemas/history';
import { describe, expect, expectTypeOf, it } from 'vitest';

/**
 * spec #93 实施决策 §1 · 翻译历史终止态契约。
 * 旧库记录没有 status 字段，消费方按缺省 'completed' 解释；abortReason 仅在 aborted 时有值。
 */
describe('历史状态枚举', () => {
  it.each(['completed', 'aborted'] as const)('%s 为合法历史状态', (status) => {
    expect(historyStatusSchema.parse(status)).toBe(status);
  });

  it('未定义状态被拒绝', () => {
    expect(historyStatusSchema.safeParse('failed').success).toBe(false);
    expect(historyStatusSchema.safeParse('pending').success).toBe(false);
  });
});

describe('历史终止原因枚举', () => {
  it.each(['user_stopped', 'superseded'] as const)('%s 为合法终止原因', (reason) => {
    expect(historyAbortReasonSchema.parse(reason)).toBe(reason);
  });

  it('应用退出（app_quit）永不落库，不属于历史终止原因', () => {
    expect(historyAbortReasonSchema.safeParse('app_quit').success).toBe(false);
  });
});

describe('TranslationHistoryItem 增补字段', () => {
  it('status / abortReason 均为可选，旧记录（无该字段）仍满足类型契约', () => {
    const legacyItem: TranslationHistoryItem = {
      id: 'h-1',
      timestamp: 1,
      source: 'home',
      mode: 'sentence',
      text: 'Hello.',
      result: { mode: 'sentence', data: { text: '你好。' } },
    };
    expect(legacyItem.status).toBeUndefined();

    const abortedItem: TranslationHistoryItem = {
      ...legacyItem,
      status: 'aborted',
      abortReason: 'superseded',
    };
    expect(abortedItem.status).toBe('aborted');
    expect(abortedItem.abortReason).toBe('superseded');

    const abortedWithoutReason: TranslationHistoryItem = { ...legacyItem, abortReason: null };
    expect(abortedWithoutReason.abortReason).toBeNull();
  });

  it('类型与枚举 schema 同源', () => {
    expectTypeOf<HistoryStatus>().toEqualTypeOf<'completed' | 'aborted'>();
    expectTypeOf<HistoryAbortReason>().toEqualTypeOf<'user_stopped' | 'superseded'>();
  });
});
