import { describe, expect, it } from 'vitest';
import { splitHighlightSegments } from '@/lib/highlight';

describe('splitHighlightSegments', () => {
  it('按词边界命中全部独立成词的出现', () => {
    const segments = splitHighlightSegments('We reconcile state during reconcile.', 'Reconcile');
    expect(segments.filter((s) => s.highlighted).map((s) => s.text)).toEqual([
      'reconcile',
      'reconcile',
    ]);
    expect(segments.map((s) => s.text).join('')).toBe('We reconcile state during reconcile.');
  });

  it('边界命中优先，不把更长单词里的子串当成命中', () => {
    const segments = splitHighlightSegments('The cat sat on the concatenation.', 'cat');
    expect(segments.filter((s) => s.highlighted).map((s) => s.text)).toEqual(['cat']);
  });

  it('无词边界（屈折变化 / 连字符）时退回首次子串命中', () => {
    expect(splitHighlightSegments('She ran quickly.', 'run').filter((s) => s.highlighted)).toEqual(
      [],
    );

    const hyphenated = splitHighlightSegments('A well-known idempotent-key case.', 'idempotent');
    expect(hyphenated.filter((s) => s.highlighted).map((s) => s.text)).toEqual(['idempotent']);
  });

  it('中文等无 \\b 边界语言走 indexOf 兜底', () => {
    const segments = splitHighlightSegments('这段上下文里出现了幂等这个词。', '幂等');
    expect(segments.filter((s) => s.highlighted).map((s) => s.text)).toEqual(['幂等']);
    expect(segments.map((s) => s.text).join('')).toBe('这段上下文里出现了幂等这个词。');
  });

  it('空句子 / 空命中词 / 未命中均退化为单段不命中', () => {
    expect(splitHighlightSegments('   ', 'word')).toEqual([]);
    expect(splitHighlightSegments('  hello  ', '   ')).toEqual([
      { text: 'hello', highlighted: false },
    ]);
    expect(splitHighlightSegments('no match here', 'absent')).toEqual([
      { text: 'no match here', highlighted: false },
    ]);
  });
});
