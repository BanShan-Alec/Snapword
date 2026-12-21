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

describe('按契约上限切分请求分段', () => {
  it('未超上限的文本保持单段', () => {
    expect(splitTextIntoSegments('The quick brown fox', 1500)).toEqual(['The quick brown fox']);
  });

  it('超上限时在词边界切分，每段不超过上限且不拆词', () => {
    expect(splitTextIntoSegments('aaa bbb ccc ddd eee fff', 11)).toEqual([
      'aaa bbb ccc',
      'ddd eee fff',
    ]);
  });

  it('单个超长词被硬切，且不产生空段', () => {
    const word = 'x'.repeat(25);

    expect(splitTextIntoSegments(word, 10)).toEqual([
      'x'.repeat(10),
      'x'.repeat(10),
      'x'.repeat(5),
    ]);
  });

  it('空白被归一，空白文本不产生分段', () => {
    expect(splitTextIntoSegments('  aaa \n bbb  ', 1500)).toEqual(['aaa bbb']);
    expect(splitTextIntoSegments('   ', 1500)).toEqual([]);
  });
});
