import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { TranslationHistoryItem } from '@app/shared/schemas/history';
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
import { RecentTranslations } from '@/features/translation/components/RecentTranslations';

/**
 * spec #93（工单 #99）：「已终止」条目在两处历史列表的状态标记与摘录兜底。
 *
 * 渲染层无 RTL（`environment: 'node'`），组件行为走 `renderToStaticMarkup`，
 * 跨文件装配走源码契约断言。
 */

const recentSource = readFileSync(
  fileURLToPath(
    new URL(
      '../../src/features/translation/components/RecentTranslations/index.tsx',
      import.meta.url,
    ),
  ),
  'utf8',
);
const historyScopeSource = readFileSync(
  fileURLToPath(
    new URL(
      '../../src/components/layout/CommandPalette/components/HistoryScopeList/index.tsx',
      import.meta.url,
    ),
  ),
  'utf8',
);

function makeItem(overrides: Partial<TranslationHistoryItem>): TranslationHistoryItem {
  return {
    id: 'hist-1',
    timestamp: Date.now() - 60_000,
    source: 'home',
    mode: 'sentence',
    text: 'An interrupted sentence.',
    result: { mode: 'sentence', data: { text: '' } },
    ...overrides,
  };
}

const abortedItem = makeItem({
  id: 'hist-aborted',
  status: 'aborted',
  abortReason: 'superseded',
});

const completedItem = makeItem({
  id: 'hist-completed',
  status: 'completed',
  result: { mode: 'sentence', data: { text: '完整译文' } },
});

const noop = () => {};

describe('侧栏「最近翻译」已终止条目', () => {
  const html = renderToStaticMarkup(
    createElement(RecentTranslations, {
      items: [abortedItem, completedItem],
      activeId: null,
      onSelect: noop,
      onOpenHistoryPalette: noop,
    }),
  );

  it('展示「已终止」状态胶囊与终止原因摘要，不留空白行', () => {
    expect(html).toContain('已终止');
    expect(html).toContain('因发起新翻译已终止');
    expect(html).toContain('data-status="aborted"');
  });

  it('完成条目不带「已终止」标记，仍展示译文摘录', () => {
    expect(html).toContain('data-status="completed"');
    expect(html).toContain('完整译文');
    // 「已终止」只属于 aborted 条目：完成条目所在片段不应包含该文案
    const completedSlice = html.slice(html.indexOf('data-status="completed"'));
    expect(completedSlice).not.toContain('已终止');
  });

  it('源码契约：复用 <StatusTag tone="warning">，终止文案经 t 宏注入共享纯函数', () => {
    expect(recentSource).toContain("import { StatusTag } from '@/components/ui/StatusTag'");
    expect(recentSource).toContain('<StatusTag tone="warning">{t`已终止`}</StatusTag>');
    expect(recentSource).toMatch(
      /formatHistoryPreview\(item,\s*\{[\s\S]{0,160}?superseded: t`因发起新翻译已终止`[\s\S]{0,160}?userStopped: t`用户手动停止`/,
    );
    expect(recentSource).toContain("data-status={item.status ?? 'completed'}");
  });
});

describe('命令面板「历史」已终止条目', () => {
  const html = renderToStaticMarkup(
    createElement(HistoryScopeList, {
      items: [abortedItem, completedItem],
      total: 2,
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
    }),
  );

  it('展示「已终止」状态胶囊与终止原因摘要', () => {
    expect(html).toContain('已终止');
    expect(html).toContain('因发起新翻译已终止');
    expect(html).toContain('data-status="aborted"');
  });

  it('源码契约：同一份注入文案、同一档 StatusTag', () => {
    expect(historyScopeSource).toContain("import { StatusTag } from '@/components/ui/StatusTag'");
    expect(historyScopeSource).toContain('<StatusTag tone="warning">{t`已终止`}</StatusTag>');
    expect(historyScopeSource).toMatch(
      /formatHistoryPreview\(item,\s*\{[\s\S]{0,160}?superseded: t`因发起新翻译已终止`[\s\S]{0,160}?userStopped: t`用户手动停止`/,
    );
    expect(historyScopeSource).toContain("data-status={item.status ?? 'completed'}");
  });
});
