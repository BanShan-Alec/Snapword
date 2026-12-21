import { describe, expect, it } from 'vitest';
import { shouldTranslateText, splitTextIntoSegments } from '../../src/content/translatable-text';

describe('正文候选块文本过滤', () => {
  it('空白、纯数字与纯符号片段不翻译', () => {
    expect(shouldTranslateText('')).toBe(false);
    expect(shouldTranslateText('   \n\t ')).toBe(false);
    expect(shouldTranslateText('1234567890')).toBe(false);
    expect(shouldTranslateText('2026-12-21 18:59:00')).toBe(false);
    expect(shouldTranslateText('——— ··· ###')).toBe(false);
  });

  it('整段就是 URL 的片段不翻译', () => {
    expect(shouldTranslateText('https://example.com/docs/guide')).toBe(false);
    expect(shouldTranslateText('www.example.com/docs')).toBe(false);
  });

  it('过短的无意义片段不翻译', () => {
    expect(shouldTranslateText('Hi')).toBe(false);
    expect(shouldTranslateText('OK')).toBe(false);
  });

  it('含字母或汉字且长度足够的正文翻译', () => {
    expect(shouldTranslateText('The quick brown fox jumps over the lazy dog.')).toBe(true);
    expect(shouldTranslateText('敏捷的棕色狐狸跳过懒狗。')).toBe(true);
    expect(shouldTranslateText('See the docs for details.')).toBe(true);
  });
});

describe('按契约上限切分请求分段（B-04 §9.1：空行 → 句末标点 → 字符硬切）', () => {
  it('未超上限的文本保持单段，内部空行原样保留', () => {
    expect(splitTextIntoSegments('first paragraph\n\nsecond paragraph', 1500)).toEqual([
      'first paragraph\n\nsecond paragraph',
    ]);
  });

  it('超上限时优先在空行处切分', () => {
    const first = 'a'.repeat(60);
    const second = 'b'.repeat(60);

    expect(splitTextIntoSegments(`${first}\n\n${second}`, 100)).toEqual([first, second]);
  });

  it('空行切出的段落仍超限时按句末标点切分', () => {
    const text = `${'a'.repeat(40)}. ${'b'.repeat(40)}. ${'c'.repeat(40)}.`;

    expect(splitTextIntoSegments(text, 90)).toEqual([
      `${'a'.repeat(40)}. ${'b'.repeat(40)}.`,
      `${'c'.repeat(40)}.`,
    ]);
  });

  it('中文句末标点同样是切分点', () => {
    const text = `${'甲'.repeat(30)}。${'乙'.repeat(30)}。`;

    expect(splitTextIntoSegments(text, 50)).toEqual([
      `${'甲'.repeat(30)}。`,
      `${'乙'.repeat(30)}。`,
    ]);
  });

  it('单句超限时按字符硬切，且不产生空段', () => {
    const word = 'x'.repeat(25);

    expect(splitTextIntoSegments(word, 10)).toEqual([
      'x'.repeat(10),
      'x'.repeat(10),
      'x'.repeat(5),
    ]);
  });

  it('任何分段都不超过上限', () => {
    const text = [
      `${'a'.repeat(70)}. ${'b'.repeat(70)}.`,
      'c'.repeat(200),
      `${'d'.repeat(30)}。${'e'.repeat(30)}。`,
    ].join('\n\n');

    const segments = splitTextIntoSegments(text, 100);

    expect(segments.length).toBeGreaterThan(1);
    for (const segment of segments) {
      expect(segment.length).toBeGreaterThan(0);
      expect(segment.length).toBeLessThanOrEqual(100);
    }
    expect(segments.join(' ')).toContain('a'.repeat(70));
  });

  it('只去掉首尾空白，空白文本不产生分段', () => {
    expect(splitTextIntoSegments('   ', 1500)).toEqual([]);
    expect(splitTextIntoSegments('  hello  ', 1500)).toEqual(['hello']);
  });
});
