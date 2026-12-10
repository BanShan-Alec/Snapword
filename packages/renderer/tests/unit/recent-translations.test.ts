import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { HISTORY_MAX_ITEMS } from '@app/shared/schemas/history';
import { describe, expect, it } from 'vitest';
import { resolveShellShortcutAction } from '@/components/layout/Sidebar/lib/sidebar';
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

const translationFeatureSource = readFileSync(
  fileURLToPath(new URL('../../src/features/translation/index.tsx', import.meta.url)),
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

    // 底部轻量脚注：`8/500` 紧凑容量 + 不换行；检索入口统一收敛在标题行右端
    expect(recentSource).toContain('HISTORY_MAX_ITEMS');
    expect(recentSource).toContain('data-testid="recent-translations-capacity"');
    expect(recentSource).toContain('whitespace-nowrap');
    // 决策 ⑥：删除与标题行重复的「检索全部 / Ctrl+P」入口
    expect(recentSource).not.toContain('检索全部');
    expect(recentSource).not.toContain('data-testid="sidebar-open-history"');

    // 既有 e2e 测点必须保留
    expect(recentSource).toContain('data-testid="recent-translation-item"');
    expect(recentSource).toContain('data-testid="recent-translations-empty"');
    expect(recentSource).toContain('data-testid="translation-sidebar-recent"');
  });
});

describe('侧栏「最近翻译」标题行检索入口（Issue #76 故事 12）', () => {
  it('标题行右端提供 20×20 Search 图标按钮，静息弱墨、hover 升到正文墨色', () => {
    const headerSlice = recentSource.slice(
      recentSource.indexOf('recent-translations-search') - 400,
      recentSource.indexOf('recent-translations-empty'),
    );

    // 图标来源唯一（lucide-react），不引入 antd 图标
    expect(recentSource).toContain("import { Search } from 'lucide-react'");
    expect(headerSlice).toContain('data-testid="recent-translations-search"');
    expect(headerSlice).toContain('h-5 w-5');
    expect(headerSlice).toContain('text-foreground-muted');
    expect(headerSlice).toContain('hover:text-foreground');

    // 检索入口在标题行内，且在速览列表之前（顶右，不在列表下方）
    expect(recentSource.indexOf('recent-translations-search')).toBeLessThan(
      recentSource.indexOf('recent-translation-item'),
    );
  });

  it('无障碍语义：中文 aria-label + Ctrl+P 键位提示', () => {
    expect(recentSource).toContain('aria-label={t`检索历史与命令`}');
    expect(recentSource).toContain('title={t`检索历史与命令（Ctrl+P）`}');
  });

  it('点击即走既有命令面板打开能力：onOpenHistoryPalette → Ctrl+P 快捷键 → open-palette', () => {
    // 按钮 click 处理器直指命令面板开启 prop，不自造全局事件 / 新增 IPC
    expect(recentSource).toContain('onClick={onOpenHistoryPalette}');
    expect(recentSource).not.toContain('dispatchEvent');
    expect(recentSource).not.toContain('window.api');

    // 翻译页唯一侧栏挂载点把该 prop 接到既有 Ctrl+P 触发链
    expect(translationFeatureSource).toContain(
      'onOpenHistoryPalette={triggerCommandPaletteShortcut}',
    );
    expect(translationFeatureSource).toContain("new KeyboardEvent('keydown'");
    expect(translationFeatureSource).toContain("key: 'p'");
    expect(translationFeatureSource).toContain('ctrlKey: true');

    // 壳层快捷键裁决把 Ctrl+P 映射为打开命令面板（同一能力，非新事件）
    expect(
      resolveShellShortcutAction({
        key: 'p',
        ctrlKey: true,
        metaKey: false,
        altKey: false,
        shiftKey: false,
      }),
    ).toBe('open-palette');
  });
});
