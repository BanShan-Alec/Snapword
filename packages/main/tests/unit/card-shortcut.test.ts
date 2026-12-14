import { describe, expect, it } from 'vitest';
import {
  assessTranslatableText,
  evaluateClipboardFallback,
  isEnglishText,
  resolveSelectionDispatch,
} from '../../src/modules/window/card-shortcut';

describe('card-shortcut 快捷键与选区文本校验调度 (FR-11, IA-23/24)', () => {
  describe('isEnglishText 英文占比判定', () => {
    it('纯英文单字与句子返回 true', () => {
      expect(isEnglishText('hello')).toBe(true);
      expect(isEnglishText('The quick brown fox jumps over the lazy dog.')).toBe(true);
    });

    it('中英混排中英文占比 >= 30% 返回 true', () => {
      // 英文 13 字符，中文 4 字符，占比 13 / 17 = 76%
      expect(isEnglishText('React 框架非常好用')).toBe(true);
    });

    it('英文占比 < 30% 返回 false', () => {
      // 纯中文无英文字母
      expect(isEnglishText('这是一个纯中文段落')).toBe(false);
      // 中文 10 字，英文 1 字母 (1 / 11 = 9%)
      expect(isEnglishText('今天天气真不错啊 a')).toBe(false);
    });

    it('空字符串或纯空白返回 false', () => {
      expect(isEnglishText('')).toBe(false);
      expect(isEnglishText('   \n\t  ')).toBe(false);
    });
  });

  describe('resolveSelectionDispatch 调度分发裁决', () => {
    it('选区为空时返回内联提示「未获取到选中文本」，不发网络请求', () => {
      const res = resolveSelectionDispatch('');
      expect(res.action).toBe('notice');
      expect(res.notice).toBe('未获取到选中文本');
    });

    it('非英文文本返回「当前仅支持英文翻译」，不发网络请求', () => {
      const res = resolveSelectionDispatch('这是一段测试中文');
      expect(res.action).toBe('notice');
      expect(res.notice).toBe('当前仅支持英文翻译');
    });

    it('超过 20,000 字符返回超限提示', () => {
      const longText = 'a'.repeat(20001);
      const res = resolveSelectionDispatch(longText);
      expect(res.action).toBe('notice');
      expect(res.notice).toContain('超过 20,000 上限');
    });

    it('英文单词判定为 word 模式', () => {
      const res = resolveSelectionDispatch('pipeline');
      expect(res.action).toBe('translate');
      expect(res.mode).toBe('word');

      const hyphenWord = resolveSelectionDispatch('state-of-the-art');
      expect(hyphenWord.action).toBe('translate');
      expect(hyphenWord.mode).toBe('word');
    });

    it('英文句子或多词短语判定为 sentence 模式', () => {
      const res = resolveSelectionDispatch('Hello world, this is a sentence.');
      expect(res.action).toBe('translate');
      expect(res.mode).toBe('sentence');
    });
  });

  describe('assessTranslatableText 统一判据链（选区与剪贴板共用一份）', () => {
    it('空 → 非英文 → 超长 → 可译，四档互斥', () => {
      expect(assessTranslatableText('   ')).toEqual({ kind: 'empty' });
      expect(assessTranslatableText(' 这是一段中文 ')).toEqual({
        kind: 'non_english',
        charCount: 6,
      });
      expect(assessTranslatableText('a'.repeat(20_001))).toEqual({
        kind: 'too_long',
        charCount: 20_001,
      });
      expect(assessTranslatableText('  pipeline  ')).toEqual({
        kind: 'ok',
        text: 'pipeline',
        charCount: 8,
        mode: 'word',
      });
      const sentence = assessTranslatableText('Hello world, this is a sentence.');
      expect(sentence.kind === 'ok' ? sentence.mode : null).toBe('sentence');
    });

    it('长度判定先于英文占比：超长且非英文的输入直接判 too_long，不白算一遍占比（F12）', () => {
      // 规格 §3 的分支集合保持不变，但超长已是终态（用户步骤相同：重新复制更短片段），
      // 提前拒绝可避免对数十 KB 文本先做 replace + match 全量分配。
      expect(assessTranslatableText('中'.repeat(30_000))).toEqual({
        kind: 'too_long',
        charCount: 30_000,
      });
      expect(evaluateClipboardFallback('中'.repeat(30_000), 'preview')).toEqual({
        status: 'too_long',
        charCount: 30_000,
      });
    });

    it('正好等于 20,000 字仍可译，20,001 才超限', () => {
      expect(assessTranslatableText('a'.repeat(20_000)).kind).toBe('ok');
      expect(assessTranslatableText('a'.repeat(20_001)).kind).toBe('too_long');
    });
  });

  describe('evaluateClipboardFallback 剪贴板兜底评估 (spec #93 §3)', () => {
    it('空文本或无意义空白返回 empty，且不带任何文本', () => {
      expect(evaluateClipboardFallback('', 'preview')).toEqual({ status: 'empty', charCount: 0 });
      expect(evaluateClipboardFallback('   \n\t  ', 'auto')).toEqual({
        status: 'empty',
        charCount: 0,
      });
    });

    it('非英文文本返回 non_english 并携带字符数', () => {
      const result = evaluateClipboardFallback('  这是一段纯中文文本  ', 'preview');
      expect(result).toEqual({ status: 'non_english', charCount: 9 });
    });

    it('超出 20,000 字硬上限返回 too_long 而不进入翻译', () => {
      const tooLong = 'a'.repeat(20001);
      expect(evaluateClipboardFallback(tooLong, 'preview')).toEqual({
        status: 'too_long',
        charCount: 20001,
      });
      expect(evaluateClipboardFallback(tooLong, 'auto').status).toBe('too_long');
    });

    it('preview 模式：短文本原样预览，不带 autoDowngradedReason', () => {
      const result = evaluateClipboardFallback('  The quick brown fox.  ', 'preview');
      expect(result).toEqual({
        status: 'ready_preview',
        text: 'The quick brown fox.',
        preview: 'The quick brown fox.',
        charCount: 20,
      });
    });

    it('preview 模式：长文本按 160 字截断为 1 行摘要', () => {
      const raw = `${'the quick brown fox '.repeat(20)}`;
      const result = evaluateClipboardFallback(raw, 'preview');
      expect(result.status).toBe('ready_preview');
      if (result.status !== 'ready_preview') return;
      expect(result.text).toBe(raw.trim());
      expect(result.charCount).toBe(raw.trim().length);
      expect(result.preview?.endsWith('…')).toBe(true);
      expect(result.preview).toHaveLength(161);
      expect(result.preview).not.toContain('\n');
      expect(result.autoDowngradedReason).toBeUndefined();
    });

    it('auto 模式：2,000 字以内自动开译，并推导 word / sentence 模式', () => {
      const word = evaluateClipboardFallback('pipeline', 'auto');
      expect(word).toEqual({
        status: 'auto_translate',
        text: 'pipeline',
        mode: 'word',
        charCount: 8,
      });

      const sentence = evaluateClipboardFallback('Hello world, this is a sentence.', 'auto');
      expect(sentence.status).toBe('auto_translate');
      if (sentence.status !== 'auto_translate') return;
      expect(sentence.mode).toBe('sentence');
    });

    it('auto 模式：正好 2,000 字仍自动开译，2,001 字回落预览并标注 length_limit', () => {
      const atLimit = evaluateClipboardFallback('a'.repeat(2000), 'auto');
      expect(atLimit.status).toBe('auto_translate');

      const overLimit = evaluateClipboardFallback('a'.repeat(2001), 'auto');
      expect(overLimit.status).toBe('ready_preview');
      if (overLimit.status !== 'ready_preview') return;
      expect(overLimit.charCount).toBe(2001);
      expect(overLimit.autoDowngradedReason).toBe('length_limit');
    });

    it('preview 折叠连续空白：换行 / 制表符 / 多空格归一为单空格，首尾不留空白', () => {
      const result = evaluateClipboardFallback('  a\n\tb   c\r\n ', 'preview');
      expect(result).toEqual({
        status: 'ready_preview',
        text: 'a\n\tb   c',
        preview: 'a b c',
        charCount: 8,
      });
    });

    it('preview：Unicode 空白（\u00A0 / \u2028 / \u3000）与 \\s 同语义折叠，不当作普通字符', () => {
      const result = evaluateClipboardFallback('a\u00A0b\u2028c\u3000d', 'preview');
      expect(result.status).toBe('ready_preview');
      if (result.status !== 'ready_preview') return;
      expect(result.preview).toBe('a b c d');
    });

    it('preview：恰好 160 字不截断，161 字才加省略号（截断边界不变）', () => {
      const exact = evaluateClipboardFallback('a'.repeat(160), 'preview');
      expect(exact.status).toBe('ready_preview');
      if (exact.status !== 'ready_preview') return;
      expect(exact.preview).toBe('a'.repeat(160));

      // 前 160 字后跟空白再跟字符：折叠后超过 160，必须截断
      const over = evaluateClipboardFallback(`${'a'.repeat(160)}  b`, 'preview');
      expect(over.status).toBe('ready_preview');
      if (over.status !== 'ready_preview') return;
      expect(over.preview).toBe(`${'a'.repeat(160)}…`);
    });
  });
});
