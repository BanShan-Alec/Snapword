import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CHOICE_CARD_STATE_CLASS } from '@/components/ui/ChoiceCard/tokens';
import { EMPTY_STATE_TEXT_CLASS } from '@/components/ui/EmptyState/tokens';
import { HAIRLINE_ROW_CLASS } from '@/components/ui/HairlineRow/tokens';
import { ICON_SIZE_STEPS, ICON_STROKE_WIDTH } from '@/components/ui/Icon/constants';
import { PAPER_CARD_CLASS } from '@/components/ui/PaperCard/tokens';

const rendererPackageJson = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf8'),
) as {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

describe('纸感语义微件与 Lucide 图标体系（Issue #75 / spec #74 §1/§2）', () => {
  it('lucide-react 作为渲染层依赖可被解析（替代中后台线性图标）', () => {
    expect(rendererPackageJson.dependencies?.['lucide-react']).toBeTruthy();
    expect(typeof ICON_STROKE_WIDTH).toBe('number');
    expect(ICON_SIZE_STEPS).toEqual({ sm: 14, md: 16, lg: 20 });
    // 极简圆头线性：线宽固定在 1.5–2 之间，避免后台风粗线
    expect(ICON_STROKE_WIDTH).toBeGreaterThanOrEqual(1.5);
    expect(ICON_STROKE_WIDTH).toBeLessThanOrEqual(2);
  });

  it('纸面卡默认纯白纸面 + 发丝线 + 零投影，不再无条件 hover 加深边框', () => {
    expect(PAPER_CARD_CLASS).toContain('bg-paper');
    expect(PAPER_CARD_CLASS).toContain('border-split');
    expect(PAPER_CARD_CLASS).toContain('rounded-card');
    expect(PAPER_CARD_CLASS).not.toMatch(/hover:/);
    expect(PAPER_CARD_CLASS).not.toMatch(/shadow-/);
  });

  it('发丝线分隔行透明无圆角，仅保留 1px 上发丝线', () => {
    expect(HAIRLINE_ROW_CLASS).toContain('border-t');
    expect(HAIRLINE_ROW_CLASS).toContain('border-split');
    expect(HAIRLINE_ROW_CLASS).not.toMatch(/rounded/);
    expect(HAIRLINE_ROW_CLASS).not.toMatch(/bg-(?!transparent\b)/);
  });

  it('安静文字空态只用墨阶文字表达，不带灰盒插画与卡片底', () => {
    expect(EMPTY_STATE_TEXT_CLASS).toContain('text-foreground-secondary');
    expect(EMPTY_STATE_TEXT_CLASS).not.toMatch(/bg-(?!transparent\b)/);
    expect(EMPTY_STATE_TEXT_CLASS).not.toMatch(/border/);
  });

  it('可点击单选卡：选中态用中性强调边而非品牌棕实边', () => {
    const { idle, selected } = CHOICE_CARD_STATE_CLASS;
    expect(idle).toContain('border-split');
    expect(selected).toContain('border-foreground');
    expect(selected).toContain('bg-paper');
    expect(selected).not.toContain('border-primary');
  });
});
