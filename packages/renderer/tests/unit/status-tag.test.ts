import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  STATUS_TAG_BASE_CLASS,
  STATUS_TONE_TOKENS,
  type StatusTone,
  shouldRenderDot,
  statusTagClass,
} from '@/components/ui/StatusTag/tone';

const indexCss = readFileSync(
  fileURLToPath(new URL('../../src/styles/index.css', import.meta.url)),
  'utf8',
);

const USER_STORY_TONES: StatusTone[] = ['success', 'warning', 'danger', 'info', 'neutral'];

/** Tailwind 语义类 → @theme inline 中的 CSS 变量名（链路守卫：类名必须能解析到令牌） */
function classNameToCssVar(className: string): string | null {
  const match = className.match(/^(?:bg|text|border|fill|stroke)-(.+)$/);
  return match ? `--color-${match[1]}` : null;
}

describe('语义状态胶囊 StatusTag 契约（Issue #75 / spec #74 §2）', () => {
  it('覆盖 success / warning / danger / info / neutral 五档，且恰好五档', () => {
    expect(Object.keys(STATUS_TONE_TOKENS).sort()).toEqual([...USER_STORY_TONES].sort());
    for (const tone of USER_STORY_TONES) {
      expect(STATUS_TONE_TOKENS[tone]).toBeTruthy();
    }
  });

  it('每档严格映射柔彩浅底 + 浅边 + 深阶文字，且色阶类都能解析到令牌变量', () => {
    for (const tone of USER_STORY_TONES) {
      const tokens = STATUS_TONE_TOKENS[tone];
      expect(tokens.bg.startsWith('bg-'), `${tone} 柔彩浅底`).toBe(true);
      expect(tokens.border.startsWith('border-'), `${tone} 浅边`).toBe(true);
      expect(tokens.text.startsWith('text-'), `${tone} 深阶文字`).toBe(true);
      expect(tokens.dot.startsWith('bg-'), `${tone} 圆点`).toBe(true);

      for (const className of [tokens.bg, tokens.border, tokens.text, tokens.dot]) {
        const cssVar = classNameToCssVar(className);
        expect(cssVar, `${className} 不是语义色类`).toBeTruthy();
        expect(indexCss, `${className} 未在 @theme inline 暴露 ${cssVar}`).toContain(
          `${cssVar}: var(`,
        );
      }
    }
  });

  it('胶囊形态与零隐性外边距写在基类契约里（全圆角 + m-0）', () => {
    expect(STATUS_TAG_BASE_CLASS).toContain('rounded-full');
    expect(STATUS_TAG_BASE_CLASS).toContain('m-0');
    expect(STATUS_TAG_BASE_CLASS).not.toMatch(/\b(?:mr|me|ml|ms)-(?!0\b)/);
  });

  it('statusTagClass 组合出基类 + 对应 tone 的三件套，且不泄漏其他 tone', () => {
    const success = statusTagClass('success');
    expect(success).toContain(STATUS_TAG_BASE_CLASS);
    expect(success).toContain(STATUS_TONE_TOKENS.success.bg);
    expect(success).toContain(STATUS_TONE_TOKENS.success.border);

    const danger = statusTagClass('danger');
    expect(danger).toContain(STATUS_TONE_TOKENS.danger.bg);
    expect(danger).not.toContain(STATUS_TONE_TOKENS.success.bg);
  });

  it('状态圆点按需可选：默认关闭，显式开启才渲染', () => {
    expect(shouldRenderDot(undefined)).toBe(false);
    expect(shouldRenderDot(false)).toBe(false);
    expect(shouldRenderDot(true)).toBe(true);
  });
});
