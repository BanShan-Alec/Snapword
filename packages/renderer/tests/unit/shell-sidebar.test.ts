import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  resolveNavBadgeLayout,
  SIDEBAR_COLLAPSED_WIDTH,
  SIDEBAR_EXPANDED_WIDTH,
  SIDEBAR_RAIL_BUTTON_SIZE,
} from '@/components/layout/Sidebar/lib/sidebar';

const sidebarSource = readFileSync(
  fileURLToPath(new URL('../../src/components/layout/Sidebar/index.tsx', import.meta.url)),
  'utf8',
);
const vocabSidebarSource = readFileSync(
  fileURLToPath(
    new URL(
      '../../src/features/vocabulary/components/VocabularySidebarContext/index.tsx',
      import.meta.url,
    ),
  ),
  'utf8',
);

describe('折叠态图标轨（Issue #76）', () => {
  it('图标轨按钮为 40×40 正方形：56px 轨宽减去左右各 8px 内边距', () => {
    expect(SIDEBAR_RAIL_BUTTON_SIZE).toBe(40);
    expect(SIDEBAR_RAIL_BUTTON_SIZE).toBe(SIDEBAR_COLLAPSED_WIDTH - 16);
    expect(SIDEBAR_EXPANDED_WIDTH).toBe(244);
  });

  it('角标布局裁决：折叠态走描边圆点角标，展开态走计数胶囊，零计数不渲染', () => {
    expect(resolveNavBadgeLayout(true, 0)).toBe('none');
    expect(resolveNavBadgeLayout(false, 0)).toBe('none');
    expect(resolveNavBadgeLayout(true, 3)).toBe('rail');
    expect(resolveNavBadgeLayout(false, 3)).toBe('pill');
    // 折叠态即便有数据也只画角标，绝不撑开 56px 图标轨
    expect(resolveNavBadgeLayout(true, 128)).toBe('rail');
    expect(resolveNavBadgeLayout(false, 128)).toBe('pill');
  });

  it('侧栏源码契约：正方形图标轨 + 纸面抬升选中 + 角标不再被折叠态吞掉', () => {
    expect(sidebarSource).toContain('SIDEBAR_RAIL_BUTTON_SIZE');
    expect(sidebarSource).toContain('resolveNavBadgeLayout');
    // 旧的非正方形 36×40 折叠按钮尺寸必须消失
    expect(sidebarSource).not.toContain('h-9 w-10');
    // 选中项：暖灰浅底 + 发丝暖灰边 + 深棕字
    expect(sidebarSource).toContain('border-border-accent');
    expect(sidebarSource).toContain('bg-primary-light');
    // 折叠态角标以绝对定位描边圆点呈现
    expect(sidebarSource).toContain('absolute');
    expect(sidebarSource).toContain('nav-vocabulary-count');
  });
});

describe('生词本语境区「清空生词本」危险按钮（Issue #76）', () => {
  it('静息透明无框、悬停柔红警示，禁用态保留弱化提示', () => {
    const clearButtonSlice = vocabSidebarSource.slice(
      vocabSidebarSource.indexOf('sidebar-clear-vocab-btn'),
    );

    expect(clearButtonSlice).toContain('border-transparent');
    expect(clearButtonSlice).toContain('hover:bg-danger-soft');
    expect(clearButtonSlice).toContain('hover:border-danger-border');
    expect(clearButtonSlice).toContain('hover:text-danger');
    // 静息态不得自带红底红边（旧实现）
    expect(clearButtonSlice).not.toContain('border-danger-border bg-danger-soft text-danger');
    expect(clearButtonSlice).toContain('cursor-not-allowed');
  });
});
