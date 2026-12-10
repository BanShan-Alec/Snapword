import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CONFIG } from '@app/shared/schemas/config';
import { createElement, type ReactElement } from 'react';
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

import { ChoiceCard } from '@/components/ui/ChoiceCard';
import { CaptureDotCard } from '@/features/settings/components/CaptureDotCard';

/**
 * spec #93（工单 #99）：设置页「划词失效时剪贴板兜底」两张选择卡。
 *
 * 渲染层无 RTL，故选中态走 `renderToStaticMarkup` + `aria-pressed`，
 * 「点哪张就提交哪个配置值」走元素树直调（无 DOM 也能触发 onClick）。
 */

const captureDotSource = readFileSync(
  fileURLToPath(
    new URL('../../src/features/settings/components/CaptureDotCard/index.tsx', import.meta.url),
  ),
  'utf8',
);

type AnyElement = ReactElement<Record<string, unknown>>;

function* walkTree(node: unknown): Generator<AnyElement> {
  if (Array.isArray(node)) {
    for (const child of node) yield* walkTree(child);
    return;
  }
  if (!node || typeof node !== 'object') return;
  const element = node as AnyElement;
  if (!('props' in element)) return;
  yield element;
  yield* walkTree(element.props.children);
}

/** 取某个文案之前最近的 aria-pressed 值（ChoiceCard 的按钮本体带该属性） */
function pressedStateOf(html: string, label: string): string | null {
  const before = html.slice(0, html.indexOf(label));
  const matches = before.match(/aria-pressed="(?:true|false)"/g);
  return matches ? matches[matches.length - 1].split('"')[1] : null;
}

function renderCard(overrides: Partial<typeof DEFAULT_CONFIG> = {}) {
  return renderToStaticMarkup(
    createElement(CaptureDotCard, {
      appConfig: { ...DEFAULT_CONFIG, ...overrides },
      isLoading: false,
      onUpdate: vi.fn(),
    }),
  );
}

/** 直接调用组件本体拿到元素树，再挑出指定 title 的 ChoiceCard（无 DOM 环境可触发点击） */
function clickChoiceCard(
  onUpdate: (partial: Record<string, unknown>) => void,
  title: string,
  mode: 'preview' | 'auto',
) {
  const tree = (CaptureDotCard as unknown as { type: (props: unknown) => AnyElement }).type({
    appConfig: { ...DEFAULT_CONFIG, clipboardFallbackMode: mode },
    isLoading: false,
    onUpdate,
  });

  const target = [...walkTree(tree)].find(
    (element) => element.type === ChoiceCard && element.props.title === title,
  );
  if (!target) throw new Error(`未找到 ChoiceCard: ${title}`);

  const button = (ChoiceCard as unknown as { type: (props: unknown) => AnyElement }).type(
    target.props,
  );
  (button.props.onClick as () => void)();

  return button;
}

describe('设置页「划词失效时剪贴板兜底」', () => {
  it('默认（preview）选中「预览确认（推荐）」，并完整呈现两张选项的说明', () => {
    const html = renderCard();

    expect(html).toContain('划词失效时剪贴板兜底');
    expect(html).toContain('预览确认（推荐）');
    expect(html).toContain('自动开译');
    expect(pressedStateOf(html, '预览确认（推荐）')).toBe('true');
    expect(pressedStateOf(html, '自动开译')).toBe('false');
  });

  it('配置为 auto 时选中态反转', () => {
    const html = renderCard({ clipboardFallbackMode: 'auto' });

    expect(pressedStateOf(html, '预览确认（推荐）')).toBe('false');
    expect(pressedStateOf(html, '自动开译')).toBe('true');
  });

  it('点击「预览确认」提交 clipboardFallbackMode: preview', () => {
    const onUpdate = vi.fn();
    const button = clickChoiceCard(onUpdate, '预览确认（推荐）', 'auto');

    expect(button.props.disabled).toBeFalsy();
    expect(onUpdate).toHaveBeenCalledWith({ clipboardFallbackMode: 'preview' });
  });

  it('点击「自动开译」提交 clipboardFallbackMode: auto', () => {
    const onUpdate = vi.fn();
    clickChoiceCard(onUpdate, '自动开译', 'preview');

    expect(onUpdate).toHaveBeenCalledWith({ clipboardFallbackMode: 'auto' });
  });

  it('底部说明文案不再宣称「全程不读写剪贴板」，改为单次只读兜底口径', () => {
    const html = renderCard();

    expect(html).not.toContain('全程不读写剪贴板');
    expect(html).toContain('仅在热键取词失败时按上面所选策略单次只读');
  });

  it('源码契约：复用 ChoiceCard + 设置行三件套，2,000 字阈值取自共享常量', () => {
    expect(captureDotSource).toContain("import { ChoiceCard } from '@/components/ui/ChoiceCard'");
    expect(captureDotSource).toContain('CLIPBOARD_AUTO_TRANSLATE_MAX_CHARS');
    expect(captureDotSource).toContain('SETTINGS_ROW_LABEL_STATIC_CLASS');
    expect(captureDotSource).toContain("onUpdate({ clipboardFallbackMode: 'preview' })");
    expect(captureDotSource).toContain("onUpdate({ clipboardFallbackMode: 'auto' })");
  });
});
