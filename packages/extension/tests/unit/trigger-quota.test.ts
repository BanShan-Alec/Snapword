import { describe, expect, it } from 'vitest';
import { estimateTokens } from '../../src/shared/estimate';
import { createTriggerQuota } from '../../src/shared/trigger-quota';

describe('单次触发额度计数', () => {
  it('未触顶时累计入队字符与分段数', () => {
    const quota = createTriggerQuota({ maxChars: 100, maxSegments: 3 });

    expect(quota.tryConsume(40)).toBe(true);
    expect(quota.tryConsume(30)).toBe(true);

    expect(quota.snapshot).toEqual({
      chars: 70,
      segments: 2,
      maxChars: 100,
      maxSegments: 3,
    });
  });

  it('字符数触顶时拒绝整个分段且不改变已累计值', () => {
    const quota = createTriggerQuota({ maxChars: 100, maxSegments: 10 });

    expect(quota.tryConsume(80)).toBe(true);
    expect(quota.tryConsume(30)).toBe(false);

    expect(quota.snapshot.chars).toBe(80);
    expect(quota.snapshot.segments).toBe(1);
  });

  it('分段数触顶时拒绝后续分段，字符额度尚有余额也不放行', () => {
    const quota = createTriggerQuota({ maxChars: 1000, maxSegments: 2 });

    expect(quota.tryConsume(10)).toBe(true);
    expect(quota.tryConsume(10)).toBe(true);
    expect(quota.tryConsume(10)).toBe(false);

    expect(quota.snapshot.segments).toBe(2);
  });

  it('恰好用满额度仍可入队，超出才拒绝', () => {
    const quota = createTriggerQuota({ maxChars: 100, maxSegments: 5 });

    expect(quota.tryConsume(100)).toBe(true);
    expect(quota.tryConsume(1)).toBe(false);
    expect(quota.snapshot).toEqual({ chars: 100, segments: 1, maxChars: 100, maxSegments: 5 });
  });

  it('每次触发独立计数：新建的额度计数器从零开始', () => {
    const first = createTriggerQuota({ maxChars: 100, maxSegments: 1 });
    expect(first.tryConsume(100)).toBe(true);
    expect(first.tryConsume(1)).toBe(false);

    const second = createTriggerQuota({ maxChars: 100, maxSegments: 1 });
    expect(second.snapshot).toEqual({ chars: 0, segments: 0, maxChars: 100, maxSegments: 1 });
    expect(second.tryConsume(100)).toBe(true);
  });

  it('默认额度取 B-04 §9.2 契约常量（20,000 字符 / 15 段）', () => {
    const quota = createTriggerQuota();

    expect(quota.snapshot.maxChars).toBe(20_000);
    expect(quota.snapshot.maxSegments).toBe(15);
  });
});

describe('估算 token', () => {
  it('按 ceil(chars / 4) 估算', () => {
    expect(estimateTokens(0)).toBe(0);
    expect(estimateTokens(1)).toBe(1);
    expect(estimateTokens(4)).toBe(1);
    expect(estimateTokens(5)).toBe(2);
    expect(estimateTokens(8342)).toBe(2086);
  });
});
