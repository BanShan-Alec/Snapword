import type { ThemeConfig } from 'antd';
import {
  CONTROL_HEIGHTS,
  CSS_VAR_KEY,
  FONT_FAMILY_MONO,
  FONT_FAMILY_SANS,
  PALETTE,
  RADIUS_SCALE,
} from './design-tokens';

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
    // 同心圆角阶梯（DESIGN.md §2）：不再出现 4px 断层
    borderRadius: RADIUS_SCALE.control,
    borderRadiusSM: RADIUS_SCALE.control,
    borderRadiusLG: RADIUS_SCALE.panel,
    borderRadiusXS: RADIUS_SCALE.chip,
    // 同排控件等高（按钮 / 输入框 / 下拉选择器统一 36 / 32）
    controlHeight: CONTROL_HEIGHTS.regular,
    controlHeightSM: CONTROL_HEIGHTS.compact,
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
      borderRadius: RADIUS_SCALE.button,
      borderRadiusSM: RADIUS_SCALE.button,
      controlHeight: CONTROL_HEIGHTS.regular,
      controlHeightSM: CONTROL_HEIGHTS.compact,
    },
    Card: {
      borderRadiusLG: RADIUS_SCALE.card,
      colorBorderSecondary: PALETTE.split,
      colorBgContainer: PALETTE.bgPaper,
    },
    Modal: {
      borderRadiusLG: RADIUS_SCALE.window,
      contentBg: PALETTE.bgPaper,
      headerBg: PALETTE.bgPaper,
    },
    Popover: {
      borderRadiusLG: RADIUS_SCALE.panel,
      colorBgElevated: PALETTE.bgPaper,
    },
    Tooltip: {
      colorBgSpotlight: PALETTE.textPrimary,
      colorTextLightSolid: PALETTE.textOnPrimary,
      borderRadius: RADIUS_SCALE.control,
    },
    Switch: {
      colorTextQuaternary: PALETTE.controlTrack,
      colorTextTertiary: PALETTE.controlTrack,
      colorPrimary: PALETTE.primary,
      colorPrimaryHover: PALETTE.primaryHover,
    },
    Input: {
      borderRadius: RADIUS_SCALE.control,
      borderRadiusSM: RADIUS_SCALE.control,
      controlHeight: CONTROL_HEIGHTS.regular,
      controlHeightSM: CONTROL_HEIGHTS.compact,
      activeShadow: 'none',
      hoverBorderColor: PALETTE.border,
      activeBorderColor: PALETTE.textPrimary,
    },
    Select: {
      borderRadius: RADIUS_SCALE.control,
      borderRadiusSM: RADIUS_SCALE.control,
      controlHeight: CONTROL_HEIGHTS.regular,
      controlHeightSM: CONTROL_HEIGHTS.compact,
      optionSelectedBg: PALETTE.bgSunken,
      optionSelectedColor: PALETTE.primaryHover,
      optionActiveBg: PALETTE.bgHover,
    },
    Segmented: {
      trackBg: PALETTE.bgSunken,
      itemSelectedBg: PALETTE.bgPaper,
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
      borderRadiusSM: RADIUS_SCALE.chip,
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
