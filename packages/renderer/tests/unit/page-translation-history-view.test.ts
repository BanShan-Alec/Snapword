import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { PageTranslationHistoryItem } from '@app/shared/schemas/page-translation-history';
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

import { HistoryScopeList } from '@/components/layout/CommandPalette/components/HistoryScopeList';
import { PageTranslationHistory } from '@/features/translation/components/PageTranslationHistory';
import {
  PAGE_TRANSLATION_STATUS_TONES,
  pageTranslationCostText,
  pageTranslationStatusLabel,
} from '@/lib/page-translation-history';

/**
 * 桌面端既有历史视图的网页翻译记录只读展示（工单 #125 / spec #116）。
 *
 * 渲染层无 RTL（`environment: 'node'`），组件行为走 `renderToStaticMarkup`，
 * 跨文件装配与「只读」纪律走源码契约断言。
 */

const readSource = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8');

const sidebarSource = readSource(
  '../../src/features/translation/components/PageTranslationHistory/index.tsx',
);
const sidebarHookSource = readSource(
  '../../src/features/translation/hooks/usePageTranslationHistory.ts',
);
const paletteListSource = readSource(
  '../../src/components/layout/CommandPalette/components/HistoryScopeList/index.tsx',
);
const paletteHookSource = readSource(
  '../../src/components/layout/CommandPalette/hooks/useCommandPalette.ts',
);

const ALL_STATUSES = ['running', 'ok', 'partial', 'aborted', 'limit-reached'] as const;

function makePageItem(
  overrides: Partial<PageTranslationHistoryItem> = {},
): PageTranslationHistoryItem {
  return {
    recordId: 'rec-1',
    url: 'https://example.com/article',
    title: 'Example Article',
    chars: 400,
    segments: 4,
    estimatedTokens: 100,
    cacheHits: 2,
    status: 'ok',
    triggerCount: 1,
    createdAt: '2026-12-15T00:00:00.000Z',
    updatedAt: '2026-12-15T00:10:00.000Z',
    ...overrides,
  };
}

const noop = () => {};

describe('网页翻译记录状态与消耗文案（唯一产出点）', () => {
  it('五种状态各有语义档位与中文标识', () => {
    expect(Object.keys(PAGE_TRANSLATION_STATUS_TONES).sort()).toEqual([...ALL_STATUSES].sort());

    expect(PAGE_TRANSLATION_STATUS_TONES.running).toBe('info');
    expect(PAGE_TRANSLATION_STATUS_TONES.ok).toBe('success');
    expect(PAGE_TRANSLATION_STATUS_TONES.partial).toBe('warning');
    expect(PAGE_TRANSLATION_STATUS_TONES.aborted).toBe('neutral');
    expect(PAGE_TRANSLATION_STATUS_TONES['limit-reached']).toBe('warning');

    expect(pageTranslationStatusLabel('running')).toBe('翻译中');
    expect(pageTranslationStatusLabel('ok')).toBe('已完成');
    expect(pageTranslationStatusLabel('partial')).toBe('部分完成');
    expect(pageTranslationStatusLabel('aborted')).toBe('已中止');
    expect(pageTranslationStatusLabel('limit-reached')).toBe('已达上限');
  });

  it('消耗摘要同时给出合并触发次数、估算 token 与缓存命中段数', () => {
    const text = pageTranslationCostText(
      makePageItem({ triggerCount: 3, estimatedTokens: 120, cacheHits: 4 }),
    );

    expect(text).toContain('触发 3 次');
    expect(text).toContain('估算 120 token');
    expect(text).toContain('缓存命中 4 段');
  });

  it('零缓存命中与零估算如实展示，不改写成「无」', () => {
    const text = pageTranslationCostText(
      makePageItem({ triggerCount: 1, estimatedTokens: 0, cacheHits: 0 }),
    );

    expect(text).toContain('触发 1 次');
    expect(text).toContain('估算 0 token');
    expect(text).toContain('缓存命中 0 段');
  });
});

describe('语境侧栏「网页翻译记录」只读条目', () => {
  const items = ALL_STATUSES.map((status, index) =>
    makePageItem({
      recordId: `rec-${status}`,
      status,
      title: `Article ${index}`,
      url: `https://example.com/${status}`,
      triggerCount: index + 1,
    }),
  );

  const html = renderToStaticMarkup(
    createElement(PageTranslationHistory, { items, onOpenSource: noop }),
  );

  it('五种状态各自渲染状态标识与 data-status', () => {
    for (const status of ALL_STATUSES) {
      expect(html).toContain(`data-status="${status}"`);
      expect(html).toContain(pageTranslationStatusLabel(status));
    }
  });

  it('条目展示页面标题、消耗摘要与来源外链入口', () => {
    expect(html).toContain('data-testid="page-translation-history"');
    expect(html).toContain('data-testid="page-translation-history-item"');
    expect(html).toContain('Article 0');
    expect(html).toContain('触发 1 次');
    expect(html).toContain('估算 100 token');
    expect(html).toContain('缓存命中 2 段');
    expect(html).toContain('aria-label="打开来源页面"');
    expect(html).toContain('data-page-url="https://example.com/running"');
  });

  it('无记录时给出安静空态而不是空白', () => {
    const emptyHtml = renderToStaticMarkup(
      createElement(PageTranslationHistory, { items: [], onOpenSource: noop }),
    );

    expect(emptyHtml).toContain('data-testid="page-translation-history-empty"');
    expect(emptyHtml).toContain('暂无网页翻译记录');
    expect(emptyHtml).not.toContain('data-testid="page-translation-history-item"');
  });
});

describe('命令面板「历史」作用域网页翻译条目', () => {
  const pageItems = [
    makePageItem({ recordId: 'rec-ok', status: 'ok', title: 'Page OK', url: 'https://a.example' }),
    makePageItem({
      recordId: 'rec-limit',
      status: 'limit-reached',
      title: 'Page Limit',
      url: 'https://b.example',
    }),
  ];

  const html = renderToStaticMarkup(
    createElement(HistoryScopeList, {
      items: [],
      total: 0,
      maxItems: 500,
      loading: false,
      nowMs: Date.now(),
      modeFilter: 'all',
      sourceFilter: 'all',
      activeIndex: 0,
      clearConfirmOpen: false,
      clearing: false,
      onModeFilterChange: noop,
      onSourceFilterChange: noop,
      onRequestClear: noop,
      onCancelClear: noop,
      onConfirmClear: noop,
      onSelectItem: noop,
      onDeleteItem: noop,
      onHoverIndex: noop,
      pageItems,
      pageTotal: 2,
      pageMaxItems: 500,
      pageLoading: false,
      onOpenPageItem: noop,
    }),
  );

  it('渲染只读网页翻译条目：标题、状态、消耗摘要与外链入口', () => {
    expect(html).toContain('data-testid="palette-page-history-item"');
    expect(html).toContain('Page OK');
    expect(html).toContain('Page Limit');
    expect(html).toContain('data-status="ok"');
    expect(html).toContain('data-status="limit-reached"');
    expect(html).toContain('估算 100 token');
    expect(html).toContain('缓存命中 2 段');
    expect(html).toContain('aria-label="打开来源页面"');
    expect(html).toContain('data-page-url="https://a.example"');
  });

  it('网页翻译条目不提供删除入口（桌面端只读）', () => {
    const pageSlice = html.slice(html.indexOf('palette-page-history-item'));
    expect(pageSlice).not.toContain('history-item-delete');
  });

  it('无网页翻译记录时给出空态说明', () => {
    const emptyHtml = renderToStaticMarkup(
      createElement(HistoryScopeList, {
        items: [],
        total: 0,
        maxItems: 500,
        loading: false,
        nowMs: Date.now(),
        modeFilter: 'all',
        sourceFilter: 'all',
        activeIndex: -1,
        clearConfirmOpen: false,
        clearing: false,
        onModeFilterChange: noop,
        onSourceFilterChange: noop,
        onRequestClear: noop,
        onCancelClear: noop,
        onConfirmClear: noop,
        onSelectItem: noop,
        onDeleteItem: noop,
        onHoverIndex: noop,
        pageItems: [],
        pageTotal: 0,
        pageMaxItems: 500,
        pageLoading: false,
        onOpenPageItem: noop,
      }),
    );

    expect(emptyHtml).toContain('data-testid="palette-page-history-empty"');
    expect(emptyHtml).toContain('暂无网页翻译记录');
    expect(emptyHtml).not.toContain('data-testid="palette-page-history-item"');
  });

  it('有记录但关键词过滤后无匹配时给出「未找到匹配」文案，而不是「暂无记录」', () => {
    const filteredHtml = renderToStaticMarkup(
      createElement(HistoryScopeList, {
        items: [],
        total: 0,
        maxItems: 500,
        loading: false,
        nowMs: Date.now(),
        modeFilter: 'all',
        sourceFilter: 'all',
        activeIndex: -1,
        clearConfirmOpen: false,
        clearing: false,
        onModeFilterChange: noop,
        onCancelClear: noop,
        onRequestClear: noop,
        onConfirmClear: noop,
        onSelectItem: noop,
        onDeleteItem: noop,
        onHoverIndex: noop,
        pageItems: [],
        pageTotal: 2,
        pageMaxItems: 500,
        pageLoading: false,
        onOpenPageItem: noop,
      }),
    );

    expect(filteredHtml).toContain('data-testid="palette-page-history-empty"');
    expect(filteredHtml).toContain('未找到匹配的网页翻译记录');
    expect(filteredHtml).not.toContain('暂无网页翻译记录');
  });
});

describe('装配与只读纪律（源码契约）', () => {
  it('语境侧栏挂载点：翻译页把只读条目挂进既有 SidebarSlot，不新增窗口或导航', () => {
    const featureSource = readSource('../../src/features/translation/index.tsx');

    expect(featureSource).toContain(
      "import { PageTranslationHistory } from './components/PageTranslationHistory'",
    );
    expect(featureSource).toContain('usePageTranslationHistory()');
    expect(featureSource).toContain('<PageTranslationHistory');
    expect(featureSource).toContain('<SidebarSlot>');
  });

  it('命令面板：网页翻译条目纳入键盘导航，回车只打开来源外链', () => {
    const paletteSource = readSource('../../src/components/layout/CommandPalette/index.tsx');

    expect(paletteSource).toContain('filterPageTranslationItems(pageItems, keyword)');
    expect(paletteSource).toContain('filteredPageItems.length + filteredHistory.length');
    expect(paletteSource).toContain('onOpenPageItem={openPageSource}');
    expect(paletteSource).toContain('openPageSource(pageItem)');
  });

  it('两处列表共用同一份状态与消耗文案，不各自内联', () => {
    for (const source of [sidebarSource, paletteListSource]) {
      expect(source).toContain('@/lib/page-translation-history');
      expect(source).toContain('pageTranslationStatusLabel(');
      expect(source).toContain('pageTranslationCostText(');
      expect(source).not.toContain('已达上限');
      expect(source).not.toContain('缓存命中');
    }
  });

  it('数据一律经 callIpc 只读列表通道，组件与 hook 严禁裸 window.api', () => {
    expect(sidebarHookSource).toContain('callIpc(IPC_CHANNELS.PAGE_TRANSLATION_HISTORY_LIST');
    expect(paletteHookSource).toContain('callIpc(IPC_CHANNELS.PAGE_TRANSLATION_HISTORY_LIST');

    for (const source of [sidebarSource, sidebarHookSource, paletteListSource, paletteHookSource]) {
      expect(source).not.toContain('window.api');
    }
  });

  it('来源页面外链走专用只读通道，失败对用户可见（不再静默吞掉）', () => {
    for (const source of [sidebarHookSource, paletteHookSource]) {
      expect(source).toContain('callIpc(IPC_CHANNELS.PAGE_TRANSLATION_HISTORY_OPEN_SOURCE');
      // 不再借道受 origin 白名单约束的 shell 外链通道（会被主进程静默拦截）
      expect(source).not.toContain('callIpc(IPC_CHANNELS.SHELL_OPEN_EXTERNAL');
      // 失败必须提示用户
      expect(source).toContain('message.error');
    }
  });

  it('桌面端不承载网页翻译控制：不存在删除 / 清空 / 触发类通道', () => {
    for (const source of [sidebarSource, sidebarHookSource, paletteListSource, paletteHookSource]) {
      expect(source).not.toContain('pageTranslationHistory.delete');
      expect(source).not.toContain('pageTranslationHistory.clear');
      expect(source).not.toContain('pageTranslationHistory.record');
    }
  });
});
