import { abortTranslationInputSchema, translationInputSchema } from '@app/shared/schemas/translate';
import type { TranslationAbortedEvent } from '@app/shared/types/translate';
import { describe, expect, expectTypeOf, it } from 'vitest';

/**
 * spec #93 实施决策 §1 · 翻译请求去重绕过与终止原因契约。
 * 语义默认（bypassCache=false / reason='user_stopped'）由主进程协调器分担，
 * schema 层保持入参可选，调用方不传即为缺省行为。
 */
describe('翻译入参 · bypassCache 显式绕过', () => {
  it('缺省不带 bypassCache（等价 false，正常走合并/缓存）', () => {
    const parsed = translationInputSchema.parse({ mode: 'sentence', text: 'Hello.' });
    expect(parsed.bypassCache).toBeUndefined();
  });

  it('重译/重试可显式置 true 强制绕过', () => {
    const parsed = translationInputSchema.parse({
      mode: 'word',
      text: 'ephemeral',
      bypassCache: true,
    });
    expect(parsed.bypassCache).toBe(true);
  });

  it('非布尔值被拒绝', () => {
    expect(
      translationInputSchema.safeParse({ mode: 'sentence', text: 'hi', bypassCache: 'yes' })
        .success,
    ).toBe(false);
  });
});

describe('终止入参 · reason 终止原因', () => {
  it('缺省不带 reason（主进程按 user_stopped 处理）', () => {
    const parsed = abortTranslationInputSchema.parse({ requestId: 'req-1' });
    expect(parsed.reason).toBeUndefined();
  });

  it.each(['user_stopped', 'superseded'] as const)('%s 为合法终止原因', (reason) => {
    expect(abortTranslationInputSchema.parse({ requestId: 'req-1', reason }).reason).toBe(reason);
  });

  it('应用退出（app_quit）不是窗口可发起的终止原因，被拒绝', () => {
    expect(
      abortTranslationInputSchema.safeParse({ requestId: 'req-1', reason: 'app_quit' }).success,
    ).toBe(false);
  });

  it('requestId 仍为必填', () => {
    expect(abortTranslationInputSchema.safeParse({ reason: 'superseded' }).success).toBe(false);
  });
});

describe('TranslationAbortedEvent · 一停全停广播载荷', () => {
  it('载荷为 requestId + 终止原因，与 schema 枚举同源', () => {
    expectTypeOf<TranslationAbortedEvent>().toEqualTypeOf<{
      requestId: string;
      reason: 'user_stopped' | 'superseded';
    }>();
  });
});
