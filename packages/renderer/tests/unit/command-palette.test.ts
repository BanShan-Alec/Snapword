import { describe, expect, it } from 'vitest';
import {
  filterPaletteEntries,
  type PaletteEntry,
} from '@/components/layout/CommandPalette/lib/palette';

const entries: PaletteEntry[] = [
  { key: 'nav-translation', label: '翻译', group: '页面', keywords: 'translation', run: () => {} },
  {
    key: 'nav-settings',
    label: '设置',
    group: '页面',
    keywords: 'settings preference',
    run: () => {},
  },
  {
    key: 'word-ephemeral',
    label: 'ephemeral',
    group: '生词',
    keywords: 'vocabulary word',
    run: () => {},
  },
];

describe('命令面板过滤（Issue #25 / #32）', () => {
  it('空查询返回全部条目', () => {
    expect(filterPaletteEntries(entries, '')).toHaveLength(3);
    expect(filterPaletteEntries(entries, '   ')).toHaveLength(3);
  });

  it('按中文标签过滤页面', () => {
    const result = filterPaletteEntries(entries, '设');
    expect(result.map((e) => e.key)).toEqual(['nav-settings']);
  });

  it('按英文关键词过滤且不区分大小写', () => {
    expect(filterPaletteEntries(entries, 'TRANS').map((e) => e.key)).toEqual(['nav-translation']);
    expect(filterPaletteEntries(entries, 'EPHE').map((e) => e.key)).toEqual(['word-ephemeral']);
  });

  it('无匹配返回空数组', () => {
    expect(filterPaletteEntries(entries, 'zzz-不存在')).toEqual([]);
  });
});
