import { PAGE_TRANSLATION_HISTORY_MAX_ITEMS } from '@app/shared/constants/extension-persistence';
import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import {
  listPageTranslationHistoryInputSchema,
  openPageTranslationSourceInputSchema,
  type PageTranslationHistoryStatus,
  pageTranslationHistoryItemSchema,
  pageTranslationHistoryStatusSchema,
} from '@app/shared/schemas/page-translation-history';
import { describe, expect, expectTypeOf, it } from 'vitest';

/**
 * 桌面端历史视图消费的网页翻译记录只读契约（工单 #125 / spec #116）。
 *
 * 契约本身由 spec #115 落地；本测试锁定桌面端展示所依赖的不变量：
 * 五种状态取值、消耗字段的非负约束、触发次数下界与列表入参上限。
 */

const STATUSES = ['running', 'ok', 'partial', 'aborted', 'limit-reached'] as const;

function makeItem(overrides: Record<string, unknown> = {}) {
  return {
    recordId: 'rec-1',
    url: 'https://example.com/article',
    title: 'Example Article',
    chars: 400,
    segments: 4,
    estimatedTokens: 100,
    cacheHits: 2,
    status: 'ok',
    triggerCount: 1,
    createdAt: '2026-12-15T00:00:00.000Z',
    updatedAt: '2026-12-15T00:10:00.000Z',
    ...overrides,
  };
}

describe('网页翻译记录状态枚举', () => {
  it('恰好五种状态，桌面端历史视图逐一展示', () => {
    expect(pageTranslationHistoryStatusSchema.options).toEqual([...STATUSES]);
  });

  it.each(STATUSES)('%s 为合法状态', (status) => {
    expect(pageTranslationHistoryStatusSchema.parse(status)).toBe(status);
  });

  it('未定义状态被拒绝', () => {
    expect(pageTranslationHistoryStatusSchema.safeParse('completed').success).toBe(false);
    expect(pageTranslationHistoryStatusSchema.safeParse('failed').success).toBe(false);
  });

  it('类型与枚举 schema 同源', () => {
    expectTypeOf<PageTranslationHistoryStatus>().toEqualTypeOf<
      'running' | 'ok' | 'partial' | 'aborted' | 'limit-reached'
    >();
  });
});

describe('网页翻译记录条目结构', () => {
  it('完整记录通过校验，且不携带原文与译文字段', () => {
    const parsed = pageTranslationHistoryItemSchema.parse(makeItem());

    expect(parsed.recordId).toBe('rec-1');
    expect(Object.keys(parsed).sort()).toEqual([
      'cacheHits',
      'chars',
      'createdAt',
      'estimatedTokens',
      'recordId',
      'segments',
      'status',
      'title',
      'triggerCount',
      'updatedAt',
      'url',
    ]);
  });

  it('消耗字段必须为非负整数（零缓存命中与零估算合法）', () => {
    expect(pageTranslationHistoryItemSchema.safeParse(makeItem({ cacheHits: 0 })).success).toBe(
      true,
    );
    expect(
      pageTranslationHistoryItemSchema.safeParse(makeItem({ estimatedTokens: 0 })).success,
    ).toBe(true);
    expect(pageTranslationHistoryItemSchema.safeParse(makeItem({ cacheHits: -1 })).success).toBe(
      false,
    );
    expect(
      pageTranslationHistoryItemSchema.safeParse(makeItem({ estimatedTokens: 1.5 })).success,
    ).toBe(false);
  });

  it('合并触发次数至少为 1', () => {
    expect(pageTranslationHistoryItemSchema.safeParse(makeItem({ triggerCount: 1 })).success).toBe(
      true,
    );
    expect(pageTranslationHistoryItemSchema.safeParse(makeItem({ triggerCount: 0 })).success).toBe(
      false,
    );
  });
});

describe('只读列表入参', () => {
  it('入参可缺省（主进程按空对象处理）', () => {
    expect(listPageTranslationHistoryInputSchema.parse({})).toEqual({});
  });

  it('limit 上限与 500 条 FIFO 容量同源，offset 不允许为负', () => {
    expect(PAGE_TRANSLATION_HISTORY_MAX_ITEMS).toBe(500);
    expect(
      listPageTranslationHistoryInputSchema.safeParse({
        limit: PAGE_TRANSLATION_HISTORY_MAX_ITEMS,
      }).success,
    ).toBe(true);
    expect(
      listPageTranslationHistoryInputSchema.safeParse({
        limit: PAGE_TRANSLATION_HISTORY_MAX_ITEMS + 1,
      }).success,
    ).toBe(false);
    expect(listPageTranslationHistoryInputSchema.safeParse({ offset: -1 }).success).toBe(false);
  });

  it('通道名为只读列表专用，不与划词历史通道混用', () => {
    expect(IPC_CHANNELS.PAGE_TRANSLATION_HISTORY_LIST).toBe('page-translation-history:list');
    expect(IPC_CHANNELS.PAGE_TRANSLATION_HISTORY_LIST).not.toBe(IPC_CHANNELS.HISTORY_LIST);
  });
});

describe('打开来源页面入参（只读导航）', () => {
  it('只接受 http / https URL', () => {
    expect(
      openPageTranslationSourceInputSchema.safeParse('https://example.com/article').success,
    ).toBe(true);
    expect(
      openPageTranslationSourceInputSchema.safeParse('http://example.com/article').success,
    ).toBe(true);
  });

  it('非 http(s) 协议与空串一律拒绝', () => {
    expect(openPageTranslationSourceInputSchema.safeParse('file:///etc/passwd').success).toBe(
      false,
    );
    expect(openPageTranslationSourceInputSchema.safeParse('javascript:alert(1)').success).toBe(
      false,
    );
    expect(openPageTranslationSourceInputSchema.safeParse('').success).toBe(false);
  });

  it('通道名与只读列表同域，且不与受 origin 白名单约束的 shell 外链通道混用', () => {
    expect(IPC_CHANNELS.PAGE_TRANSLATION_HISTORY_OPEN_SOURCE).toBe(
      'page-translation-history:open-source',
    );
    expect(IPC_CHANNELS.PAGE_TRANSLATION_HISTORY_OPEN_SOURCE).not.toBe(
      IPC_CHANNELS.PAGE_TRANSLATION_HISTORY_LIST,
    );
    expect(IPC_CHANNELS.PAGE_TRANSLATION_HISTORY_OPEN_SOURCE).not.toBe(
      IPC_CHANNELS.SHELL_OPEN_EXTERNAL,
    );
  });
});
