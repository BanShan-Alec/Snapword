import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { HISTORY_MAX_ITEMS } from '@app/shared/schemas/history';
import { describe, expect, it } from 'vitest';
import {
  pickRecentItems,
  RECENT_HISTORY_LIMIT,
  RECENT_SIDEBAR_LIMIT,
  resolveRecentModeTone,
} from '@/features/translation/lib/translation-workbench';

const recentSource = readFileSync(
  fileURLToPath(
    new URL(
      '../../src/features/translation/components/RecentTranslations/index.tsx',
      import.meta.url,
    ),
  ),
  'utf8',
);

describe('侧栏「最近翻译」速览（Issue #76）', () => {
  it('速览上限 7 条，且不超过工作台抓取窗口（8 条）与历史容量（500 条）', () => {
    expect(RECENT_SIDEBAR_LIMIT).toBe(7);
    expect(RECENT_SIDEBAR_LIMIT).toBeLessThanOrEqual(RECENT_HISTORY_LIMIT);
    expect(HISTORY_MAX_ITEMS).toBe(500);
  });

  it('pickRecentItems 按原序截断到 7 条且不改写入参', () => {
    const items = Array.from({ length: 12 }, (_, index) => ({
      id: `item-${index}`,
    }));
    const picked = pickRecentItems(items);

    expect(picked).toHaveLength(RECENT_SIDEBAR_LIMIT);
    expect(picked.map((item) => item.id)).toEqual([
      'item-0',
      'item-1',
      'item-2',
      'item-3',
      'item-4',
      'item-5',
      'item-6',
    ]);
    // 原数组保持 12 条，未被原地裁剪
    expect(items).toHaveLength(12);

    expect(pickRecentItems([])).toEqual([]);
    expect(pickRecentItems(items.slice(0, 3))).toHaveLength(3);
  });

  it('词 / 句微徽标语义映射：word → word 强调色，sentence → 中性色', () => {
    expect(resolveRecentModeTone('word')).toBe('word');
    expect(resolveRecentModeTone('sentence')).toBe('neutral');
  });

  it('源码契约：两行纸片 + 抬升选中，移除时间戳 / 行内图标 / 常驻滚动条空槽', () => {
    // 两行纸片：rounded-row（9px）行圆角 + 选中抬升纸面
    expect(recentSource).toContain('pickRecentItems');
    expect(recentSource).toContain('rounded-row');
    expect(recentSource).toContain('shadow-canvas');
    expect(recentSource).toContain('border-border-accent');

    // 时间戳与行内小图标不再是侧栏速览的组成部分
    expect(recentSource).not.toContain('formatRelativeAge');
    expect(recentSource).not.toContain('renderRelativeAge');
    expect(recentSource).not.toContain('@ant-design/icons');

    // 窄侧栏不得常驻 14px 滚动条空槽
    expect(recentSource).not.toContain('stable-scrollbar');

    // 底部轻量脚注：已存 X / 500 条 + 检索全部
    expect(recentSource).toContain('HISTORY_MAX_ITEMS');
    expect(recentSource).toContain('已存');
    expect(recentSource).toContain('检索全部');

    // 既有 e2e 测点必须保留
    expect(recentSource).toContain('data-testid="recent-translation-item"');
    expect(recentSource).toContain('data-testid="recent-translations-empty"');
    expect(recentSource).toContain('data-testid="sidebar-open-history"');
    expect(recentSource).toContain('data-testid="translation-sidebar-recent"');
  });
});
