import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PALETTE, RADIUS_SCALE, SUPPLEMENTAL_CSS_VARS } from '@/styles/design-tokens';

const indexCss = readFileSync(
  fileURLToPath(new URL('../../src/styles/index.css', import.meta.url)),
  'utf8',
);

function parseHexToRgb(hex: string): [number, number, number] {
  const normalized = hex.replace('#', '');
  expect(normalized).toMatch(/^[0-9a-fA-F]{6}$/);
  return [
    Number.parseInt(normalized.slice(0, 2), 16),
    Number.parseInt(normalized.slice(2, 4), 16),
    Number.parseInt(normalized.slice(4, 6), 16),
  ];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHexToRgb(hex).map((channel) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(foregroundHex: string, backgroundHex: string): number {
  const l1 = relativeLuminance(foregroundHex);
  const l2 = relativeLuminance(backgroundHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe('纯白纸面阶层令牌链路（Issue #75 / spec #74 §2）', () => {
  it('PALETTE 补入纯白纸面表面，并维持四阶纸感层次', () => {
    expect(Object.isFrozen(PALETTE)).toBe(true);
    expect(PALETTE.bgPaper).toBe('#FFFFFF');
    // 四阶层次：外壳 → 内浮画布 → 纸面卡（辅以凹槽与悬停）
    expect([PALETTE.bgShell, PALETTE.bgCanvas, PALETTE.bgPaper]).toEqual([
      '#F7F7F4',
      '#FCFCFA',
      '#FFFFFF',
    ]);
    expect([PALETTE.bgSunken, PALETTE.bgHover]).toEqual(['#F3F2EE', '#EDECE7']);
  });

  it('纸面表面经 SUPPLEMENTAL_CSS_VARS 注入 --color-bg-paper，并暴露为 Tailwind 语义类', () => {
    expect(SUPPLEMENTAL_CSS_VARS['--color-bg-paper']).toBe(PALETTE.bgPaper);
    // 纸面阶层的每个令牌都必须有对应的 Tailwind 别名，避免业务侧回退硬编码
    for (const className of ['--color-shell', '--color-canvas', '--color-paper']) {
      expect(indexCss).toContain(`${className}: var(--color-bg-`);
    }
  });

  it('纸面 #FFFFFF 的文字对比度基线不低于既有内浮画布 #FCFCFA', () => {
    const pairs: Array<[string, string]> = [
      ['主墨', PALETTE.textPrimary],
      ['二级墨', PALETTE.textSecondary],
      ['弱化墨', PALETTE.textMuted],
      ['品牌栗棕', PALETTE.primary],
      ['Success 深字', PALETTE.successText],
      ['Amber 深字', PALETTE.warningText],
      ['Danger 正文', PALETTE.dangerText],
      ['Info 深字', PALETTE.infoText],
    ];

    for (const [label, fg] of pairs) {
      const onPaper = contrastRatio(fg, PALETTE.bgPaper);
      const onCanvas = contrastRatio(fg, PALETTE.bgCanvas);
      expect(onPaper, `${label} 在纸面上的对比度不得低于画布`).toBeGreaterThanOrEqual(onCanvas);
    }

    // 正文与语义标签在纸面上稳定过 WCAG AA
    for (const fg of [PALETTE.textPrimary, PALETTE.textSecondary, PALETTE.primary]) {
      expect(contrastRatio(fg, PALETTE.bgPaper)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('圆角阶梯在 index.css 落地为 5/6/8/9/10/12/14/9999 的同心阶梯', () => {
    expect(RADIUS_SCALE).toEqual({
      chip: 5,
      control: 6,
      button: 8,
      row: 9,
      card: 10,
      panel: 12,
      window: 14,
      pill: 9999,
    });

    expect(indexCss).toContain('--radius-chip: 5px;');
    expect(indexCss).toContain('--radius-control: 6px;');
    expect(indexCss).toContain('--radius-button: 8px;');
    expect(indexCss).toContain('--radius-row: 9px;');
    expect(indexCss).toContain('--radius-card: 10px;');
    expect(indexCss).toContain('--radius-panel: 12px;');
    expect(indexCss).toContain('--radius-window: 14px;');
    expect(indexCss).toContain('--radius-pill: 9999px;');
  });

  it('快捷键帽补齐「弱边框半透」与「暖棕浅强调」两个变体，且色值只走语义变量', () => {
    const weakRule = indexCss.match(/\.kbd-weak\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(weakRule).toContain('var(--color-border)');
    expect(weakRule).toContain('var(--color-bg-shell)');

    const accentRule = indexCss.match(/\.kbd-accent\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(accentRule).toContain('var(--color-primary-light)');
    expect(accentRule).toContain('var(--color-primary-text)');
  });
});
