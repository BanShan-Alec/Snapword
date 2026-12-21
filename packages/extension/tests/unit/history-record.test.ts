import { historyRecordSchema } from '@app/shared/schemas/extension-bridge';
import { describe, expect, it } from 'vitest';
import { createHistoryRecorder } from '../../src/shared/history-record';

function recorder(overrides: Partial<Parameters<typeof createHistoryRecorder>[0]> = {}) {
  return createHistoryRecorder({
    recordId: 'record-1',
    url: 'https://example.com/article',
    title: 'Example Article',
    ...overrides,
  });
}

describe('两步历史记账', () => {
  it('触发时先发一条 running，计数全零且带稳定 recordId', () => {
    const history = recorder();

    const running = history.begin();

    expect(running).toEqual({
      type: 'history.record',
      recordId: 'record-1',
      url: 'https://example.com/article',
      title: 'Example Article',
      chars: 0,
      segments: 0,
      estimatedTokens: 0,
      cacheHits: 0,
      status: 'running',
      triggerCount: 1,
    });
    expect(historyRecordSchema.safeParse(running).success).toBe(true);
  });

  it('收尾沿用同一 recordId，提交累计入队字符、分段数与估算 token', () => {
    const history = recorder();

    history.begin();
    history.recordEnqueued(1200);
    history.recordEnqueued(800);

    const final = history.snapshot('ok');

    expect(final.recordId).toBe('record-1');
    expect(final.status).toBe('ok');
    expect(final.chars).toBe(2000);
    expect(final.segments).toBe(2);
    expect(final.estimatedTokens).toBe(500);
    expect(historyRecordSchema.safeParse(final).success).toBe(true);
  });

  it('fromCache 命中逐段累计到 cacheHits', () => {
    const history = recorder();

    history.begin();
    history.recordEnqueued(100);
    history.recordEnqueued(100);
    history.recordEnqueued(100);
    history.recordCacheHit();
    history.recordCacheHit();

    expect(history.snapshot('partial').cacheHits).toBe(2);
  });

  it('四种终态都可收尾', () => {
    for (const status of ['ok', 'partial', 'aborted', 'limit-reached'] as const) {
      const history = recorder();
      history.begin();
      history.recordEnqueued(40);

      const final = history.snapshot(status);

      expect(final.status).toBe(status);
      expect(historyRecordSchema.safeParse(final).success).toBe(true);
    }
  });

  it('懒加载再次入队后继续按同一 recordId 累计，可重新提交 running 与终态', () => {
    const history = recorder();

    history.begin();
    history.recordEnqueued(100);
    expect(history.snapshot('ok').segments).toBe(1);

    history.recordEnqueued(100);
    history.recordCacheHit();

    expect(history.snapshot('running')).toMatchObject({
      recordId: 'record-1',
      chars: 200,
      segments: 2,
      cacheHits: 1,
      status: 'running',
    });
    expect(history.snapshot('ok').chars).toBe(200);
  });

  it('标题截断到 200 字符、URL 截断到 2048 字符，仍符合契约', () => {
    const history = recorder({
      title: 't'.repeat(500),
      url: `https://example.com/${'u'.repeat(4000)}`,
    });

    const running = history.begin();

    expect(running.title).toHaveLength(200);
    expect(running.url).toHaveLength(2048);
    expect(historyRecordSchema.safeParse(running).success).toBe(true);
  });

  it('合并窗口内的触发次数由调用方给出，缺省为 1', () => {
    expect(recorder().begin().triggerCount).toBe(1);
    expect(recorder({ triggerCount: 3 }).begin().triggerCount).toBe(3);
  });
});
