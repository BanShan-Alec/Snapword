import type { ThemeConfig } from 'antd';
import { CSS_VAR_KEY, FONT_FAMILY_MONO, FONT_FAMILY_SANS, PALETTE } from './design-tokens';

/**
 * antd v6 浅色单主题配置（燕子编辑部 · 纸感版 v3，DESIGN.md §3.5）。
 *
 * 所有色值唯一源自 design-tokens.ts 的 PALETTE，不引入任何第三方主题包；
 * 经 ConfigProvider 在 `.css-var-app` 作用域输出 --ant-* 变量，再由 index.css 映射为 --color-*。
 */
export const lightAntdTheme: ThemeConfig = {
  cssVar: { key: CSS_VAR_KEY },
  token: {
    colorPrimary: PALETTE.primary,
    colorPrimaryHover: PALETTE.primaryHover,
    colorPrimaryActive: PALETTE.primaryActive,
    colorPrimaryBg: PALETTE.primaryBg,
    colorPrimaryBgHover: PALETTE.bgHover,
    colorPrimaryBorder: PALETTE.primaryBorder,
    colorPrimaryBorderHover: PALETTE.border,
    colorPrimaryText: PALETTE.primaryHover,
    colorPrimaryTextHover: PALETTE.primaryActive,
    colorPrimaryTextActive: PALETTE.primaryActive,
    colorLink: PALETTE.primaryHover,
    colorLinkHover: PALETTE.primaryActive,
    colorLinkActive: PALETTE.primaryActive,
    colorInfo: PALETTE.info,
    colorInfoBg: PALETTE.infoBg,
    colorInfoBorder: PALETTE.infoBorder,
    colorInfoText: PALETTE.infoText,
    colorSuccess: PALETTE.successText,
    colorSuccessBg: PALETTE.successBg,
    colorSuccessBorder: PALETTE.successBorder,
    colorWarning: PALETTE.warningText,
    colorWarningBg: PALETTE.warningBg,
    colorWarningBorder: PALETTE.warningBorder,
    colorError: PALETTE.danger,
    colorErrorHover: PALETTE.dangerHover,
    colorErrorBg: PALETTE.dangerBg,
    colorErrorBorder: PALETTE.dangerBorder,
    colorBgBase: PALETTE.bgCanvas,
    colorBgLayout: PALETTE.bgShell,
    colorBgContainer: PALETTE.bgCanvas,
    colorBgElevated: PALETTE.bgCanvas,
    colorBgMask: PALETTE.mask,
    colorFillAlter: PALETTE.bgSunken,
    colorFillSecondary: PALETTE.bgSunken,
    colorFillTertiary: PALETTE.bgHover,
    colorTextBase: PALETTE.textPrimary,
    colorText: PALETTE.textPrimary,
    colorTextSecondary: PALETTE.textSecondary,
    colorTextTertiary: PALETTE.textMuted,
    colorTextQuaternary: PALETTE.textMuted,
    colorTextLightSolid: PALETTE.textOnPrimary,
    colorBorder: PALETTE.border,
    colorBorderSecondary: PALETTE.borderAccent,
    colorSplit: PALETTE.split,
    controlOutline: 'transparent',
    borderRadius: 6,
    borderRadiusSM: 4,
    borderRadiusLG: 12,
    borderRadiusXS: 4,
    fontFamily: FONT_FAMILY_SANS,
    fontFamilyCode: FONT_FAMILY_MONO,
    fontSize: 14,
    boxShadow: PALETTE.shadowCanvas,
    boxShadowSecondary: PALETTE.shadowPopover,
    boxShadowTertiary: PALETTE.shadowCanvas,
    motionDurationFast: '0.1s',
    motionDurationMid: '0.15s',
    motionDurationSlow: '0.22s',
  },
  components: {
    Button: {
      primaryShadow: 'none',
      defaultShadow: 'none',
      dangerShadow: 'none',
      borderRadius: 6,
      borderRadiusSM: 6,
      controlHeight: 36,
      controlHeightSM: 32,
    },
    Card: {
      borderRadiusLG: 10,
      colorBorderSecondary: PALETTE.split,
    },
    Modal: {
      borderRadiusLG: 14,
      contentBg: PALETTE.bgCanvas,
      headerBg: PALETTE.bgCanvas,
    },
    Popover: {
      borderRadiusLG: 12,
      colorBgElevated: PALETTE.bgCanvas,
    },
    Tooltip: {
      colorBgSpotlight: PALETTE.textPrimary,
      colorTextLightSolid: PALETTE.textOnPrimary,
      borderRadius: 6,
    },
    Switch: {
      colorTextQuaternary: PALETTE.controlTrack,
      colorTextTertiary: PALETTE.controlTrack,
      colorPrimary: PALETTE.primary,
      colorPrimaryHover: PALETTE.primaryHover,
    },
    Input: {
      borderRadius: 6,
      borderRadiusSM: 6,
      activeShadow: 'none',
      hoverBorderColor: PALETTE.border,
      activeBorderColor: PALETTE.textPrimary,
    },
    Select: {
      borderRadius: 6,
      borderRadiusSM: 6,
      optionSelectedBg: PALETTE.bgSunken,
      optionSelectedColor: PALETTE.primaryHover,
      optionActiveBg: PALETTE.bgHover,
    },
    Segmented: {
      trackBg: PALETTE.bgSunken,
      itemSelectedBg: PALETTE.bgCanvas,
      itemSelectedColor: PALETTE.primaryHover,
      itemColor: PALETTE.textSecondary,
      itemHoverColor: PALETTE.textPrimary,
      itemHoverBg: PALETTE.bgHover,
    },
    Progress: {
      defaultColor: PALETTE.primary,
      remainingColor: PALETTE.bgHover,
    },
    Tag: {
      borderRadiusSM: 6,
      defaultBg: PALETTE.bgSunken,
      defaultColor: PALETTE.textSecondary,
    },
    Radio: {
      colorPrimary: PALETTE.primary,
    },
  },
};

export function getAntdThemeConfig(): ThemeConfig {
  return lightAntdTheme;
}
