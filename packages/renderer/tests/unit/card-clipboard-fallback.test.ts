import type { ClipboardFallbackSnapshot } from '@app/shared/types/card';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@lingui/core/macro', () => {
  const t = (strings: TemplateStringsArray, ...values: unknown[]) =>
    strings.reduce(
      (acc, chunk, index) => acc + chunk + (index < values.length ? String(values[index]) : ''),
      '',
    );
  return { t };
});

import {
  clipboardReadFailedHint,
  decideClipboardFallback,
} from '@/features/card/lib/clipboard-fallback';

describe('「读取剪贴板」裁决（spec #93 §1 / #98）', () => {
  it('可译英文：直接以完整文本开译，不做二次读取', () => {
    const snapshot: ClipboardFallbackSnapshot = {
      status: 'ready_preview',
      text: 'The quick brown fox jumps over the lazy dog.',
      preview: 'The quick brown fox jumps over the lazy dog.',
      charCount: 44,
    };

    expect(decideClipboardFallback(snapshot)).toEqual({
      kind: 'translate',
      text: 'The quick brown fox jumps over the lazy dog.',
    });
  });

  it('空 / 非英文 / 超长各有差异化内联提示，均不开译', () => {
    const empty = decideClipboardFallback({ status: 'empty', charCount: 0 });
    const nonEnglish = decideClipboardFallback({ status: 'non_english', charCount: 12 });
    const tooLong = decideClipboardFallback({ status: 'too_long', charCount: 30000 });

    expect(empty.kind).toBe('hint');
    expect(nonEnglish.kind).toBe('hint');
    expect(tooLong.kind).toBe('hint');

    const hints = [empty, nonEnglish, tooLong].map((item) => (item as { hint: string }).hint);
    expect(hints[0]).toContain('剪贴板为空');
    expect(hints[1]).toContain('没有可翻译的英文');
    expect(hints[2]).toContain('过长');
    expect(new Set(hints).size).toBe(3);
  });

  it('ready_preview 但缺文本（契约异常）时回落为空剪贴板提示，绝不发空请求', () => {
    const decision = decideClipboardFallback({ status: 'ready_preview', charCount: 0 });
    expect(decision.kind).toBe('hint');
    expect((decision as { hint: string }).hint).toContain('剪贴板内容已就绪');
  });

  it('通道未返回快照时按空剪贴板引导', () => {
    expect(decideClipboardFallback(null).kind).toBe('hint');
    expect(decideClipboardFallback(undefined).kind).toBe('hint');
  });

  it('读取失败提示不泄露剪贴板内容或异常详情', () => {
    expect(clipboardReadFailedHint()).toBe('读取剪贴板失败，请重试');
  });
});
