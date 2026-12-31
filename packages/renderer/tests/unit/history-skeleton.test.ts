import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

vi.mock('wouter', () => ({
  useLocation: () => ['/history', vi.fn()],
}));

import { ConfigProvider, Empty, Skeleton } from 'antd';
import { HistoryFeature } from '@/features/history';

/**
 * 历史列表首屏静态骨架契约：用户拍板直接用 antd `<Skeleton>`（不另建包装组件），
 * `<Skeleton loading={!loaded} active={false}>` 在首拉未就绪时不挂载 `<Empty>` 子节点。
 * 渲染层测试环境为 node，组件真实 HTML 走 `renderToStaticMarkup`。
 */

const SKELETON_PROPS = {
  active: false,
  title: false,
  paragraph: { rows: 4, width: ['100%', '100%', '100%', '100%'] },
  styles: { root: { paddingBlock: 8 } },
} as const;

const LOCAL_THEME = {
  token: { controlHeightXS: 8 },
  components: {
    Skeleton: {
      paragraphLiHeight: 44,
      blockRadius: 6,
      gradientFromColor: 'var(--color-bg-sunken)',
    },
  },
};

describe('HistoryFeature 首屏静态 Skeleton 占位（active=false 无 shimmer）', () => {
  beforeEach(() => {
    vi.stubGlobal('window', {
      api: {
        history: {
          get: vi.fn(() => new Promise(() => {})),
        },
      },
      __APP_ENV__: { mode: 'production' },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('HistoryFeature 首帧同步渲染 4 行静态骨架，不出现「还没有翻译记录」空态', () => {
    const html = renderToStaticMarkup(createElement(HistoryFeature));

    expect(html).toContain('ant-skeleton');
    expect(html).not.toContain('ant-skeleton-active');
    // 左栏列表空态未误闪（右栏「选择左侧记录查看详情」空态属预期）
    expect(html).not.toContain('还没有翻译记录');
    // 4 行灰条均内联 100% 宽度（覆盖末行默认 61%），骨架带 8px 上下留白
    const listMatch = html.match(/<ul class="ant-skeleton-paragraph">([\s\S]*?)<\/ul>/);
    expect(listMatch).not.toBeNull();
    expect((listMatch?.[1]?.match(/<li style="width:100%"><\/li>/g) ?? []).length).toBe(4);
    expect(html).toContain('style="padding-block:8px"');
  });

  it('Skeleton loading=true 拦截 Empty 子节点；loading=false 渲染空态且不残留骨架 wrapper', () => {
    const emptyBranch = createElement(
      'div',
      { className: 'flex-1 flex items-center justify-center py-6 text-center' },
      createElement(Empty, { description: '还没有翻译记录' }),
    );

    const pendingHtml = renderToStaticMarkup(
      createElement(
        ConfigProvider,
        { theme: LOCAL_THEME },
        createElement(Skeleton, { ...SKELETON_PROPS, loading: true }, emptyBranch),
      ),
    );
    expect(pendingHtml).toContain('ant-skeleton');
    expect(pendingHtml).not.toContain('ant-empty');
    expect(pendingHtml).not.toContain('还没有翻译记录');

    const emptyHtml = renderToStaticMarkup(
      createElement(
        ConfigProvider,
        { theme: LOCAL_THEME },
        createElement(Skeleton, { ...SKELETON_PROPS, loading: false }, emptyBranch),
      ),
    );
    expect(emptyHtml).not.toContain('ant-skeleton');
    expect(emptyHtml).toContain('ant-empty');
    expect(emptyHtml).toContain('还没有翻译记录');

    // loading=false 时 Skeleton 直接返回 children，列表 flex 滚动容器保持原样
    const listHtml = renderToStaticMarkup(
      createElement(
        Skeleton,
        { ...SKELETON_PROPS, loading: false },
        createElement(
          'div',
          { className: 'flex flex-1 min-h-0 flex-col gap-1 overflow-y-auto pr-1' },
          '列表内容',
        ),
      ),
    );
    expect(listHtml).toBe(
      '<div class="flex flex-1 min-h-0 flex-col gap-1 overflow-y-auto pr-1">列表内容</div>',
    );
  });
});
