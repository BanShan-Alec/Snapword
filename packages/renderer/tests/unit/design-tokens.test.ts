import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { getAntdThemeConfig, lightAntdTheme } from '@/styles/antd-theme';
import {
  applyLightTheme,
  CSS_VAR_KEY,
  FONT_FAMILY_MONO,
  FONT_FAMILY_SANS,
  FONT_SIZE_SCALE,
  PALETTE,
  SUPPLEMENTAL_CSS_VARS,
  WINDOW_SURFACE_COLORS,
} from '@/styles/design-tokens';

const tokensCss = readFileSync(
  fileURLToPath(new URL('../../src/styles/tokens.css', import.meta.url)),
  'utf8',
);

const indexCss = readFileSync(
  fileURLToPath(new URL('../../src/styles/index.css', import.meta.url)),
  'utf8',
);

const rendererPackageJson = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf8'),
) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };

const titlebarOverlaySource = readFileSync(
  fileURLToPath(new URL('../../../main/src/modules/window/titlebar-overlay.ts', import.meta.url)),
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
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function readSingleTokenVar(css: string, name: string): string {
  const matches = [...css.matchAll(new RegExp(`${name}:\\s*([^;]+);`, 'g'))].map((m) =>
    m[1].trim(),
  );
  expect(matches).toHaveLength(1);
  return matches[0];
}

describe('纸感版 v3 浅色单主题色板真源与令牌链路（Issue #47 / ADR-0010）', () => {
  it('彻底移除 paseo-antd-themes 依赖，并随包内置 Plus Jakarta Sans 与 JetBrains Mono', () => {
    expect(rendererPackageJson.dependencies?.['paseo-antd-themes']).toBeUndefined();
    expect(rendererPackageJson.devDependencies?.['paseo-antd-themes']).toBeUndefined();
    expect(rendererPackageJson.dependencies?.['@fontsource/plus-jakarta-sans']).toBeTruthy();
    expect(rendererPackageJson.dependencies?.['@fontsource/jetbrains-mono']).toBeTruthy();
  });

  it('单一浅色 ThemeConfig 由 design-tokens.ts 的 PALETTE 驱动且注入 css-var-app', () => {
    const config = getAntdThemeConfig();
    expect(config).toBe(lightAntdTheme);
    expect(config.cssVar).toEqual({ key: CSS_VAR_KEY });
    expect(CSS_VAR_KEY).toBe('css-var-app');
    expect(Object.isFrozen(PALETTE)).toBe(true);

    // 三层暖灰表面与中性化派生面
    expect(PALETTE.bgStage).toBe('#E7E5DF');
    expect(config.token?.colorBgLayout).toBe(PALETTE.bgShell);
    expect(config.token?.colorBgContainer).toBe(PALETTE.bgCanvas);
    expect(config.token?.colorBgElevated).toBe(PALETTE.bgCanvas);
    expect(config.token?.colorFillAlter).toBe(PALETTE.bgSunken);
    expect(config.token?.colorFillTertiary).toBe(PALETTE.bgHover);

    // 三档暖墨与限用品牌栗棕（严禁 antd 默认蓝 #1677ff 与浅棕底）
    expect(config.token?.colorText).toBe(PALETTE.textPrimary);
    expect(config.token?.colorTextSecondary).toBe(PALETTE.textSecondary);
    expect(config.token?.colorTextTertiary).toBe(PALETTE.textMuted);
    expect(config.token?.colorPrimary).toBe('#7D553B');
    expect(config.token?.colorPrimaryHover).toBe('#66432D');
    expect(config.token?.colorPrimaryActive).toBe('#583925');
    expect(config.token?.colorPrimaryBg).toBe('#F3F2EE');
    expect(config.token?.colorInfo).toBe('#7D553B');

    // 四套校准语义辅助色
    expect(config.token?.colorSuccess).toBe('#236B42');
    expect(config.token?.colorSuccessBg).toBe('#ECF5EF');
    expect(config.token?.colorSuccessBorder).toBe('#C8E1D1');
    expect(config.token?.colorWarning).toBe('#855E12');
    expect(config.token?.colorWarningBg).toBe('#FAF1DC');
    expect(config.token?.colorWarningBorder).toBe('#E7D9AC');
    expect(config.token?.colorError).toBe('#AB2B3F');
    expect(config.token?.colorErrorHover).toBe('#8F2436');
    expect(config.token?.colorErrorBg).toBe('#F5E6E3');
    expect(config.token?.colorErrorBorder).toBe('#E5C6C2');

    // 字体族映射
    expect(config.token?.fontFamily).toBe(FONT_FAMILY_SANS);
    expect(config.token?.fontFamilyCode).toBe(FONT_FAMILY_MONO);
  });

  it('tokens.css 仅含浅色单主题，首帧窗口底色与 PALETTE / 主进程 titlebar-overlay 严格同源', () => {
    expect(tokensCss).not.toContain('data-theme="dark"');
    expect(tokensCss).toContain('color-scheme: light;');

    expect(readSingleTokenVar(tokensCss, '--window-bg').toLowerCase()).toBe(
      PALETTE.bgShell.toLowerCase(),
    );
    expect(readSingleTokenVar(tokensCss, '--window-canvas-bg').toLowerCase()).toBe(
      PALETTE.bgCanvas.toLowerCase(),
    );
    expect(readSingleTokenVar(tokensCss, '--window-fg').toLowerCase()).toBe(
      PALETTE.textPrimary.toLowerCase(),
    );

    expect(tokensCss.match(/--color-scrollbar-thumb:/g)).toHaveLength(1);
    expect(tokensCss.match(/--color-scrollbar-thumb-hover:/g)).toHaveLength(1);
    expect(tokensCss.match(/--color-scrollbar-thumb-active:/g)).toHaveLength(1);

    // 守卫主进程首帧底色常量与渲染层 PALETTE 同源
    expect(WINDOW_SURFACE_COLORS.home).toBe('#F7F7F4');
    expect(WINDOW_SURFACE_COLORS.card).toBe('#FCFCFA');
    expect(WINDOW_SURFACE_COLORS.updater).toBe('#FCFCFA');
    expect(titlebarOverlaySource).toContain(`'${WINDOW_SURFACE_COLORS.home}'`);
    expect(titlebarOverlaySource).toContain(`'${WINDOW_SURFACE_COLORS.card}'`);
    expect(titlebarOverlaySource).toContain(`'${PALETTE.textPrimary}'`);
  });

  it('index.css 完成本地字体导入、离散标准字阶 (>=12px)、语义映射，且无暗色残留与硬编码 hex', () => {
    expect(indexCss).not.toContain('data-theme="dark"');
    expect(indexCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(indexCss).not.toMatch(/color-mix\([^)]*--color-text-primary/);

    // 本地内置字体 400/500/600/700
    for (const weight of [400, 500, 600, 700]) {
      expect(indexCss).toContain(`@fontsource/plus-jakarta-sans/latin-${weight}.css`);
      expect(indexCss).toContain(`@fontsource/jetbrains-mono/latin-${weight}.css`);
    }

    // 离散字阶 12/13/14/16/18/22/28 px
    expect([...Object.values(FONT_SIZE_SCALE)].sort((a, b) => a - b)).toEqual([
      12, 13, 14, 16, 18, 22, 28,
    ]);
    for (const px of Object.values(FONT_SIZE_SCALE)) {
      expect(px).toBeGreaterThanOrEqual(12);
    }
    expect(indexCss).toContain('--text-xs: 0.75rem;');
    expect(indexCss).toContain('--text-13: 0.8125rem;');
    expect(indexCss).toContain('--text-sm: 0.875rem;');
    expect(indexCss).toContain('--text-base: 1rem;');
    expect(indexCss).toContain('--text-lg: 1.125rem;');
    expect(indexCss).toContain('--text-xl: 1.375rem;');
    expect(indexCss).toContain('--text-2xl: 1.75rem;');

    // 核心 --ant-* -> --color-* 映射
    expect(indexCss).toContain('--color-bg-shell: var(--ant-color-bg-layout);');
    expect(indexCss).toContain('--color-bg-canvas: var(--ant-color-bg-container);');
    expect(indexCss).toContain('--color-primary-text: var(--ant-color-primary-text);');
    expect(indexCss).toContain('--color-bg-mask: var(--ant-color-bg-mask);');
    expect(indexCss).toContain('--color-split: var(--ant-color-split);');
    expect(indexCss).toContain('--color-border-secondary: var(--ant-color-border-secondary);');
    expect(indexCss).toContain('--shadow-raised: var(--ant-box-shadow-tertiary);');
    expect(indexCss).toContain('--shadow-overlay: var(--ant-box-shadow-secondary);');
  });

  it('WCAG 对比度基线：正文与语义字 >= 4.5:1，弱化元信息 >= 3:1', () => {
    const aaPairs: Array<[string, string, string]> = [
      ['主墨 / 画布', PALETTE.textPrimary, PALETTE.bgCanvas],
      ['主墨 / 外壳', PALETTE.textPrimary, PALETTE.bgShell],
      ['主墨 / 凹槽', PALETTE.textPrimary, PALETTE.bgSunken],
      ['主墨 / 高亮 mark', PALETTE.textPrimary, PALETTE.bgMark],
      ['二级墨 / 画布', PALETTE.textSecondary, PALETTE.bgCanvas],
      ['二级墨 / 外壳', PALETTE.textSecondary, PALETTE.bgShell],
      ['二级墨 / 凹槽', PALETTE.textSecondary, PALETTE.bgSunken],
      ['纯白 / 品牌栗棕主按钮', PALETTE.textOnPrimary, PALETTE.primary],
      ['品牌栗棕 / 画布', PALETTE.primary, PALETTE.bgCanvas],
      ['品牌栗棕 / 中性浅底', PALETTE.primary, PALETTE.primaryBg],
      ['品牌深棕 / 中性浅底', PALETTE.primaryHover, PALETTE.primaryBg],
      ['Success 深字 / 浅底', PALETTE.successText, PALETTE.successBg],
      ['Success 深字 / 画布', PALETTE.successText, PALETTE.bgCanvas],
      ['Amber 深字 / 浅底', PALETTE.warningText, PALETTE.warningBg],
      ['Amber 深字 / 画布', PALETTE.warningText, PALETTE.bgCanvas],
      ['Danger 标签 / 浅底', PALETTE.danger, PALETTE.dangerBg],
      ['Danger 正文 / 浅底', PALETTE.dangerText, PALETTE.dangerBg],
      ['Info 深字 / 浅底', PALETTE.infoText, PALETTE.infoBg],
      ['划词来源微徽标', PALETTE.sourceCaptureText, PALETTE.sourceCaptureBg],
      ['撤销条白字 / 深底', PALETTE.undoToastText, PALETTE.undoToastBg],
    ];

    for (const [label, fg, bg] of aaPairs) {
      expect(contrastRatio(fg, bg), `${label} (${fg} on ${bg})`).toBeGreaterThanOrEqual(4.5);
    }

    const mutedPairs: Array<[string, string, string]> = [
      ['弱化元信息 / 画布', PALETTE.textMuted, PALETTE.bgCanvas],
      ['弱化元信息 / 外壳', PALETTE.textMuted, PALETTE.bgShell],
    ];

    for (const [label, fg, bg] of mutedPairs) {
      expect(contrastRatio(fg, bg), `${label} (${fg} on ${bg})`).toBeGreaterThanOrEqual(3);
    }
  });

  it('applyLightTheme 清除 data-theme、挂载 css-var-app 并注入扩展语义变量', () => {
    const classSet = new Set<string>();
    const styleMap = new Map<string, string>();
    let removedAttr: string | null = null;

    const originalDocument = globalThis.document;
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        documentElement: {
          removeAttribute: (name: string) => {
            removedAttr = name;
          },
          classList: {
            add: (cls: string) => {
              classSet.add(cls);
            },
          },
          style: {
            setProperty: (name: string, value: string) => {
              styleMap.set(name, value);
            },
          },
        },
      },
    });

    try {
      applyLightTheme();
      expect(removedAttr).toBe('data-theme');
      expect(classSet.has(CSS_VAR_KEY)).toBe(true);
      for (const [key, value] of Object.entries(SUPPLEMENTAL_CSS_VARS)) {
        expect(styleMap.get(key)).toBe(value);
      }
    } finally {
      Object.defineProperty(globalThis, 'document', {
        configurable: true,
        value: originalDocument,
      });
    }
  });
});
