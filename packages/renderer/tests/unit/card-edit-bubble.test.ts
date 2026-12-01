import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@lingui/core/macro', () => {
  const t = (strings: TemplateStringsArray, ...values: unknown[]) =>
    strings.reduce(
      (acc, chunk, index) => acc + chunk + (index < values.length ? String(values[index]) : ''),
      '',
    );
  return { t };
});

vi.mock('@lingui/react', () => ({
  useLingui: () => ({}),
}));

import { CardBottomBar } from '@/features/card/components/CardBottomBar';
import { CardEditBubble } from '@/features/card/components/CardEditBubble';

const baseProps = {
  mode: 'word' as const,
  contentToCopy: 'ephemeral',
  isLoading: false,
  isStopped: false,
  isFavorite: false,
  isOverflowing: false,
  initialText: 'ephemeral',
  onStop: vi.fn(),
  onRetry: vi.fn(),
  onToggleFavorite: vi.fn(),
  onOpenInHome: vi.fn(),
  onRetranslate: vi.fn(),
};

describe('Card 改词气泡按需弹出 (#30)', () => {
  it('默认不渲染改词输入气泡，但底栏常驻「改词」入口', () => {
    const html = renderToStaticMarkup(createElement(CardBottomBar, baseProps));
    expect(html).toContain('改词');
    // 气泡未挂载：不出现输入框（aria-label="改词输入框"）
    expect(html).not.toContain('改词输入框');
  });

  it('气泡挂载后呈现单行输入与「重译」主按钮', () => {
    const html = renderToStaticMarkup(
      createElement(CardEditBubble, {
        initialValue: 'ephemeral',
        onClose: vi.fn(),
        onSubmit: vi.fn(),
      }),
    );
    expect(html).toContain('改词输入框');
    expect(html).toContain('重新翻译');
    expect(html).toContain('rounded-panel');
    expect(html).toContain('shadow-overlay');
  });
});
