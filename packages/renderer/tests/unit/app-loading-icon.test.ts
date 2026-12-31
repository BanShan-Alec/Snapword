import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Button, Select, Spin } from 'antd';
import { createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AppProviders } from '@/components/layout/AppProviders';
import { AppLoadingIcon } from '@/components/ui/AppLoadingIcon';
import { activateLocaleSync } from '@/locales/i18n';

vi.mock('@/components/layout/ErrorBoundary', () => ({
  ErrorBoundary: ({ children }: { children?: unknown }) =>
    createElement(Fragment, null, children as never),
}));

function readRendererSource(relativePath: string): string {
  return readFileSync(fileURLToPath(new URL(`../../src/${relativePath}`, import.meta.url)), 'utf8');
}

describe('AppLoadingIcon 视觉与样式契约 (#139 / #143)', () => {
  it('渲染 1em 双弧 SVG，同树多实例渐变 id 唯一且不含冒号，描边不由属性写死', () => {
    const markup = renderToStaticMarkup(
      createElement(Fragment, null, createElement(AppLoadingIcon), createElement(AppLoadingIcon)),
    );

    expect(markup).toContain('class="app-loading-icon"');
    expect(markup).toContain('width="1em"');
    expect(markup).toContain('data-icon="loading"');
    expect(markup).toContain('aria-hidden="true"');
    expect(markup).not.toContain('stroke-width=');

    const ids = [...markup.matchAll(/url\(#([^)]+)\)/g)].map((m) => m[1]);
    expect(ids.length).toBe(6);
    expect(ids.every((id) => !id.includes(':'))).toBe(true);
    expect(new Set(ids).size).toBe(6);
  });

  it('样式经入口引入：18cqw 占比 + 5px 封顶 + non-scaling-stroke 设备像素成对生效', () => {
    const css = readRendererSource('styles/antd-behaviors.css');
    const entryCss = readRendererSource('styles/index.css');

    expect(entryCss).toContain('antd-behaviors.css');
    expect(css).toContain('.app-loading-icon');
    expect(css).toMatch(/\.app-loading-icon\s*\{[^}]*display:\s*inline-block;/u);
    expect(css).toContain('container-type: inline-size');
    expect(css).toContain('vector-effect: non-scaling-stroke');
    expect(css).toContain('stroke-width: min(18cqw, 5px)');
    expect(css).not.toContain('.app-select-item');
    expect(css).not.toContain('.app-segmented-item');
  });
});

describe('AppProviders 全局 loading 槽位挂载与浅色单主题保留', () => {
  it('Button loading、Spin indicator、Select loading 三处真实渲染 AppLoadingIcon', () => {
    // Lingui I18nProvider 在 i18n.activate 前返回 null，入口挂载前激活保证首帧即渲染
    activateLocaleSync('zh-CN', {});
    const markup = renderToStaticMarkup(
      createElement(
        AppProviders,
        null,
        createElement(Button, { loading: true }, '保存'),
        createElement(Spin, {}),
        createElement(Select, { loading: true, options: [] }),
      ),
    );

    const iconCount = markup.split('app-loading-icon').length - 1;
    expect(iconCount).toBeGreaterThanOrEqual(3);
  });

  it('AppProviders 源码保留浅色单主题 LIGHT_THEME_CONFIG，未引入暗色切换与无关样式类覆盖', () => {
    const source = readRendererSource('components/layout/AppProviders/index.tsx');
    expect(source).toContain('theme={LIGHT_THEME_CONFIG}');
    expect(source).not.toContain('useTheme');
    expect(source).not.toContain('resolvedTheme');
    expect(source).not.toContain('segmented=');
    expect(source).not.toContain('classNames=');
  });
});
