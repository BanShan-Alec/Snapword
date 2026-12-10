import fs from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PALETTE, SUPPLEMENTAL_CSS_VARS } from '@/styles/design-tokens';

/**
 * 验收反馈第 1 批（2026-12-10 产品方截图走查）—— 6 条决策的客观契约。
 * 只断言令牌与源码契约，不锁类名细节：重构样式结构时这些断言应保持稳定。
 */

const rendererSrc = fileURLToPath(new URL('../../src/', import.meta.url));

function readSource(relativePath: string): string {
  return fs.readFileSync(join(rendererSrc, relativePath), 'utf8');
}

/** WCAG 2.x 相对亮度与对比度（用于主墨 / 焦点环的可访问性底线） */
function relativeLuminance(hex: string): number {
  const channels = [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16));
  const [r, g, b] = channels.map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(foreground: string, background: string): number {
  const a = relativeLuminance(foreground);
  const b = relativeLuminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

describe('决策 ④：一级主墨降一档至 #232221', () => {
  it('PALETTE.textPrimary 使用降档后的主墨，且仍满足 AAA 正文对比度', () => {
    expect(PALETTE.textPrimary.toUpperCase()).toBe('#232221');
    // 纸面 #FFFFFF / 画布 #FCFCFA / 外壳 #F7F7F4 三档表面都要 >= 7:1（AAA）
    expect(contrast(PALETTE.textPrimary, '#FFFFFF')).toBeGreaterThan(7);
    expect(contrast(PALETTE.textPrimary, PALETTE.bgCanvas)).toBeGreaterThan(7);
    expect(contrast(PALETTE.textPrimary, PALETTE.bgShell)).toBeGreaterThan(7);
  });

  it('撤销条深底保持独立，不随主墨一起变浅', () => {
    expect(PALETTE.undoToastBg).not.toBe(PALETTE.textPrimary);
    expect(contrast(PALETTE.undoToastText, PALETTE.undoToastBg)).toBeGreaterThan(7);
  });

  it('主墨与次级强调墨仍构成可分辨的一档梯度（不出现重复档位）', () => {
    expect(PALETTE.textStrong).not.toBe(PALETTE.textPrimary);
    const delta = Math.abs(
      contrast(PALETTE.textStrong, PALETTE.bgCanvas) -
        contrast(PALETTE.textPrimary, PALETTE.bgCanvas),
    );
    expect(delta).toBeGreaterThan(0.5);
  });
});

describe('决策 ③：焦点环独立取值 + 纸面软环', () => {
  it('focusRing 不再复用一级主墨，且在纸面/画布上满足 3:1 可见性', () => {
    expect(PALETTE.focusRing).not.toBe(PALETTE.textPrimary);
    expect(contrast(PALETTE.focusRing, '#FFFFFF')).toBeGreaterThanOrEqual(3);
    expect(contrast(PALETTE.focusRing, PALETTE.bgCanvas)).toBeGreaterThanOrEqual(3);
  });

  it('软环令牌成对暴露为 --color-focus-border / --color-focus-halo', () => {
    expect(SUPPLEMENTAL_CSS_VARS['--color-focus-border']).toBe(PALETTE.focusBorder);
    expect(SUPPLEMENTAL_CSS_VARS['--color-focus-halo']).toBe(PALETTE.focusHalo);
    // 软环必须是低透明度晕，而不是近黑实心环
    expect(PALETTE.focusHalo).toMatch(/^rgba\(/);
    expect(PALETTE.focusBorder).toMatch(/^rgba\(/);
  });

  it('强环只在键盘模态下叠加（html[data-input-modality=keyboard]），指针聚焦只留软晕', async () => {
    const cssSource = fs.readFileSync(
      new URL('../../src/styles/index.css', import.meta.url),
      'utf8',
    );
    expect(cssSource).toContain('.focus-ring-soft:focus-within');
    // 不能用 :has(:focus-visible) 判键盘意图——文本框点击也会命中它，会退化成「点击即黑框」
    expect(cssSource).not.toContain('.focus-ring-soft:has(:focus-visible)');
    const strongRuleAt = cssSource.search(
      /html\[data-input-modality=["']keyboard["']\] \.focus-ring-soft:focus-within/,
    );
    expect(strongRuleAt, 'CSS 缺少键盘模态强环规则').toBeGreaterThan(-1);
    const strongRule = cssSource.slice(strongRuleAt);
    expect(strongRule.slice(0, 200)).toContain('var(--color-focus-ring)');

    const { shouldSwitchToKeyboardModality } = await import('@/hooks/useInputModality');
    expect(shouldSwitchToKeyboardModality({ key: 'Tab' })).toBe(true);
    expect(shouldSwitchToKeyboardModality({ key: 'ArrowDown' })).toBe(true);
    // 文本框里打字不算键盘导航意图
    expect(shouldSwitchToKeyboardModality({ key: 'b' })).toBe(false);
    expect(shouldSwitchToKeyboardModality({ key: 'Tab', ctrlKey: true })).toBe(false);
  });

  it('文本域自身零描边零轮廓：聚焦指示只由外层纸卡承担（消除内层多余边框）', () => {
    const inputSource = readSource('features/translation/components/TranslationInput/index.tsx');
    const textareaAt = inputSource.indexOf('data-testid="translation-textarea"');
    expect(textareaAt).toBeGreaterThan(-1);
    const block = inputSource.slice(textareaAt, textareaAt + 900);
    // antd borderless 负责去边框；UA 焦点轮廓必须显式关掉，否则 Chromium 会画一圈内框
    expect(block).toContain('variant="borderless"');
    expect(block).toContain('focus-visible:outline-none');
  });

  it('输入卡聚焦走 .focus-ring-soft，键盘外框仍保留 focus-visible 轮廓', () => {
    const inputSource = readSource('features/translation/components/TranslationInput/index.tsx');
    expect(inputSource).toContain('focus-ring-soft');
    expect(inputSource).not.toContain('focus-within:ring-focus-ring');
    expect(inputSource).toContain('focus-visible:outline-focus-ring');
  });
});

describe('决策 ①：快捷键 tooltip 只留给图标型控件', () => {
  it('顶栏带可见文字的控件不再叠加重复 tooltip，折叠按钮（纯图标）仍保留', () => {
    const headerSource = readSource('components/layout/Header/index.tsx');
    // 三处快捷键提示里只剩折叠按钮一处（纯图标）
    expect(headerSource.match(/renderShortcutTooltip\(/g)?.length ?? 0).toBe(2); // 1 定义 + 1 使用
    expect(headerSource).toContain('sidebar-toggle');
    expect(headerSource).toContain('command-palette-trigger');
    expect(headerSource).toContain('new-translation-btn');
    // 带文字控件不再被 Tooltip 包裹
    expect(headerSource).not.toContain('title={renderShortcutTooltip(t`新建翻译`');
    expect(headerSource).not.toContain('title={renderShortcutTooltip(t`检索历史与命令`');
  });
});

describe('决策 ②：侧栏计数徽标只服务生词本且 0 不渲染', () => {
  it('徽标渲染受 badgeCount > 0 与 vocabulary 双约束', () => {
    const sidebarSource = readSource('components/layout/Sidebar/index.tsx');
    expect(sidebarSource).toContain(
      "const badgeCount = item.key === 'vocabulary' ? vocabCount : 0;",
    );
    expect(sidebarSource).toContain('const showBadge = badgeCount > 0;');
    expect(sidebarSource).toContain("showBadge && badgeLayout === 'pill'");
    expect(sidebarSource).toContain("showBadge && badgeLayout === 'rail'");
  });
});

describe('决策 ⑤：捕获原句改为下沉淡底块，消除卡中卡', () => {
  it('不再使用画布底 + 3px 栗棕刻线，改用下沉面与紧凑圆角', () => {
    const resultSource = readSource('features/translation/components/TranslationResult/index.tsx');
    expect(resultSource).toContain('data-testid="captured-context-quote"');
    const quoteStart = resultSource.indexOf('data-testid="captured-context-quote"');
    expect(quoteStart).toBeGreaterThan(-1);
    // 引用块自身不再带栗棕刻线与画布底（外层「本句含义」卡仍保留 3px 语境左刻线）
    const quoteClassStart = resultSource.indexOf('className="', quoteStart);
    const quoteClassEnd = resultSource.indexOf('"', quoteClassStart + 11);
    const quoteClassName = resultSource.slice(quoteClassStart, quoteClassEnd);
    // 外层「本句含义」卡本身是 sunken 底，内层必须再浅一阶才有内嵌区层级
    expect(quoteClassName).toContain('bg-paper');
    expect(quoteClassName).not.toContain('bg-background-sunken');
    expect(quoteClassName).toContain('rounded-control');
    expect(quoteClassName).not.toContain('border-l-[3px]');
    expect(quoteClassName).not.toContain('border-l-primary');
    expect(quoteClassName).not.toContain('bg-canvas');
  });
});

describe('决策 ⑥：侧栏脚注紧凑且不重复检索入口', () => {
  it('只留 8/500 容量且不换行，重复的「检索全部」入口已删除', () => {
    const recentSource = readSource('features/translation/components/RecentTranslations/index.tsx');
    expect(recentSource).toContain('data-testid="recent-translations-capacity"');
    expect(recentSource).toContain('whitespace-nowrap');
    expect(recentSource).not.toContain('检索全部');
    expect(recentSource).not.toContain('data-testid="sidebar-open-history"');
    // 标题行右端的检索入口保留（唯一入口）
    expect(recentSource).toContain('data-testid="recent-translations-search"');
  });
});
