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

import { CardHeader } from '@/features/card/components/CardHeader';

function renderHeader(overrides: Record<string, unknown> = {}): string {
  return renderToStaticMarkup(
    createElement(CardHeader, {
      mode: 'word',
      personaName: '通用技术',
      isPinned: false,
      onTogglePin: vi.fn(),
      onClose: vi.fn(),
      onOpenInHome: vi.fn(),
      ...overrides,
    } as never),
  );
}

describe('CardHeader 窗口置顶语义与剪贴板来源徽标（spec #93 §4 / #98）', () => {
  it('图钉按钮语义由「防误关」改为「置顶卡片」，不再出现任何防误关文案', () => {
    const unpinned = renderHeader({ isPinned: false });
    const pinned = renderHeader({ isPinned: true });

    expect(unpinned).toContain('aria-label="置顶卡片"');
    expect(unpinned).toContain('aria-pressed="false"');
    expect(pinned).toContain('aria-label="取消置顶"');
    expect(pinned).toContain('aria-pressed="true"');

    // 旧「防误关」语义彻底退场（图钉现在直控 win.setAlwaysOnTop）
    expect(unpinned).not.toContain('防误关');
    expect(pinned).not.toContain('防误关');
    expect(unpinned).not.toContain('切换应用仍会关闭');
  });

  it('inputSource 为 clipboard 时在模式胶囊后追加中性「剪贴板」来源徽标', () => {
    const clipboard = renderHeader({ inputSource: 'clipboard' });
    const selection = renderHeader({ inputSource: 'selection' });

    expect(clipboard).toContain('剪贴板');
    // neutral 档令牌：浅底 + 浅边 + 二级墨色文字，与词典(info)/翻译(success) 不撞色
    expect(clipboard).toContain(
      'bg-background-sunken border-border-accent text-foreground-secondary',
    );

    expect(selection).not.toContain('剪贴板');
  });
});
