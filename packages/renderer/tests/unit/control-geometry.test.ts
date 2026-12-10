import { describe, expect, it } from 'vitest';
import { getAntdThemeConfig, lightAntdTheme } from '@/styles/antd-theme';
import { CONTROL_HEIGHTS, RADIUS_SCALE } from '@/styles/design-tokens';

/** DESIGN.md §2 的合法圆角阶梯（含全圆角胶囊），顺序即由外到内的同心阶梯 */
const RADIUS_LADDER = [5, 6, 8, 9, 10, 12, 14, 9999];

type TokenRecord = Record<string, unknown>;

function asRecord(value: unknown): TokenRecord {
  return (value ?? {}) as TokenRecord;
}

function pickRadiusValues(source: unknown): number[] {
  return Object.entries(asRecord(source))
    .filter(([key, value]) => key.startsWith('borderRadius') && typeof value === 'number')
    .map(([, value]) => value as number);
}

function controlHeights(component: unknown): {
  regular: unknown;
  compact: unknown;
} {
  const record = asRecord(component);
  return { regular: record.controlHeight, compact: record.controlHeightSM };
}

describe('组件库主题几何对齐（Issue #75 / spec #74 §2）', () => {
  it('按钮 / 输入框 / 下拉选择器在同一档位严格等高（消除 8px 与 4px 断层）', () => {
    const { components, token } = getAntdThemeConfig();

    const button = controlHeights(components?.Button);
    const input = controlHeights(components?.Input);
    const select = controlHeights(components?.Select);

    // 期望值来自 DESIGN.md §2：常规控件 36px（MD）/ 紧凑控件 32px（SM）
    expect(button).toEqual({ regular: 36, compact: 32 });
    expect(input).toEqual(button);
    expect(select).toEqual(button);

    // 全局 token 与组件级配置同源，避免未显式覆写的组件回落到 antd 默认 32/24
    expect(token?.controlHeight).toBe(CONTROL_HEIGHTS.regular);
    expect(token?.controlHeightSM).toBe(CONTROL_HEIGHTS.compact);
    expect(button.regular).toBe(token?.controlHeight);
    expect(button.compact).toBe(token?.controlHeightSM);
  });

  it('圆角收敛为 5/6/8/9/10/12/14/9999 的同心阶梯，不再出现 4px', () => {
    for (const value of Object.values(RADIUS_SCALE)) {
      expect(RADIUS_LADDER, `圆角 ${value}px 不在治理阶梯内`).toContain(value);
    }

    const used = new Set<number>(pickRadiusValues(lightAntdTheme.token));
    for (const component of Object.values(lightAntdTheme.components ?? {})) {
      for (const value of pickRadiusValues(component)) {
        used.add(value);
      }
    }

    expect(used.size).toBeGreaterThan(0);
    for (const value of used) {
      expect(RADIUS_LADDER, `圆角 ${value}px 不在治理阶梯内`).toContain(value);
    }
    expect(used.has(4)).toBe(false);
  });

  it('圆角阶梯从外到内单调收窄，外层不小于内层', () => {
    const ladder = [
      RADIUS_SCALE.pill,
      RADIUS_SCALE.window,
      RADIUS_SCALE.panel,
      RADIUS_SCALE.card,
      RADIUS_SCALE.row,
      RADIUS_SCALE.button,
      RADIUS_SCALE.control,
      RADIUS_SCALE.chip,
    ];
    for (let index = 1; index < ladder.length; index += 1) {
      expect(ladder[index]).toBeLessThan(ladder[index - 1]);
    }
  });

  it('边框与暖黑阴影统一走 PALETTE，不引入冷色或硬编码', () => {
    const { token } = lightAntdTheme;
    expect(token?.colorBorder).toBe('rgba(20, 20, 19, 0.15)');
    expect(token?.colorSplit).toBe('rgba(20, 20, 19, 0.09)');
    expect(token?.boxShadow).toContain('rgba(20, 20, 19');
    expect(token?.boxShadowSecondary).toContain('rgba(20, 20, 19');
  });
});
