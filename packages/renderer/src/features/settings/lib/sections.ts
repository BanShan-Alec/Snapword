import type { DiagnosticCheckStatus, SelfCheckReport } from '@shared/types/diagnostics';

export const SETTINGS_SECTION_IDS = [
  'general',
  'capture',
  'models',
  'personas',
  'glossary',
  'backup',
  'diagnostics',
] as const;

export type SettingsSectionId = (typeof SETTINGS_SECTION_IDS)[number];

export const SETTINGS_SECTION_STORAGE_KEY = 'snapword:settings-section';
export const SETTINGS_SECTION_NAVIGATE_EVENT = 'snapword:navigate-settings-section';
export const VOCAB_TAB_STORAGE_KEY = 'snapword:vocab-tab';
export const VOCAB_TAB_NAVIGATE_EVENT = 'snapword:navigate-vocab-tab';

const SECTION_ALIASES: Readonly<Record<string, SettingsSectionId>> = {
  general: 'general',
  capture: 'capture',
  model: 'models',
  models: 'models',
  personas: 'personas',
  persona: 'personas',
  glossary: 'glossary',
  backup: 'backup',
  diagnostics: 'diagnostics',
  updates: 'diagnostics',
  updater: 'diagnostics',
};

/**
 * 将外部传入的设置分组标识归一化为 7 个规范锚点之一。
 */
export function resolveSettingsSectionId(raw?: string | null): SettingsSectionId | null {
  if (!raw) return null;
  const normalized = raw.trim().toLowerCase();
  return SECTION_ALIASES[normalized] ?? null;
}

/**
 * 一次性读取并清除跨页跳转写入的设置分组锚点。
 */
export function consumePendingSettingsSection(
  storage: Pick<Storage, 'getItem' | 'removeItem'> | null = typeof window !== 'undefined'
    ? window.sessionStorage
    : null,
): SettingsSectionId | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(SETTINGS_SECTION_STORAGE_KEY);
    if (!raw) return null;
    storage.removeItem(SETTINGS_SECTION_STORAGE_KEY);
    return resolveSettingsSectionId(raw);
  } catch {
    return null;
  }
}

export type DotPreviewMode = 'standard' | 'inverted' | 'solid' | 'inverted-solid';

export interface DotPreviewAppearance {
  mode: DotPreviewMode;
  showLogo: boolean;
  inverted: boolean;
  backgroundCssVar: string;
  borderCssVar: string;
}

/**
 * 推导 20×20 划词圆点实时预览的三态+反色纯点视觉令牌（对齐 DESIGN.md §3.4 与原生圆点绘制）。
 */
export function resolveDotPreviewAppearance(
  dotShowLogo: boolean,
  dotInverted: boolean,
): DotPreviewAppearance {
  if (dotShowLogo) {
    return dotInverted
      ? {
          mode: 'inverted',
          showLogo: true,
          inverted: true,
          backgroundCssVar: 'var(--color-dot-inverted-bg)',
          borderCssVar: 'var(--color-dot-inverted-border)',
        }
      : {
          mode: 'standard',
          showLogo: true,
          inverted: false,
          backgroundCssVar: 'var(--color-dot-standard-bg)',
          borderCssVar: 'var(--color-dot-standard-border)',
        };
  }

  return dotInverted
    ? {
        mode: 'inverted-solid',
        showLogo: false,
        inverted: true,
        backgroundCssVar: 'var(--color-dot-inverted-bg)',
        borderCssVar: 'var(--color-dot-inverted-border)',
      }
    : {
        mode: 'solid',
        showLogo: false,
        inverted: false,
        backgroundCssVar: 'var(--color-dot-solid-bg)',
        borderCssVar: 'var(--color-text-on-primary)',
      };
}

const STATUS_BADGE_TEXT: Readonly<Record<DiagnosticCheckStatus, string>> = {
  pass: 'PASS',
  warn: 'WARN',
  fail: 'FAIL',
  unknown: 'UNKNOWN',
};

/**
 * 将 8 项自检报告格式化为可直接附在 Issue 中的脱敏纯文本诊断摘要。
 */
export function formatDiagnosticsReportText(report: SelfCheckReport): string {
  const header = [
    `Snapword Diagnostics Report`,
    `Checked At: ${report.checkedAt}`,
    `Version: v${report.appVersion} (${report.platform}/${report.arch})`,
    `Runtime: Electron ${report.electronVersion} | Node ${report.nodeVersion} | Chromium ${report.chromeVersion}`,
    `Capture Service: ${report.serviceVersion} (Addon ${report.addonVersion})`,
    '',
    '=== 8-Item Self Check ===',
  ];

  const items = report.items.map((item, idx) => {
    const lines = [
      `${idx + 1}. [${STATUS_BADGE_TEXT[item.status]}] ${item.label}: ${item.summary}`,
      `   Detail: ${item.detail}`,
    ];
    if (item.nextStep) {
      lines.push(`   Next: ${item.nextStep}`);
    }
    return lines.join('\n');
  });

  const errorSection = [
    '',
    `=== Recent Sanitized Errors (${report.recentErrors.length}) ===`,
    ...(report.recentErrors.length > 0 ? report.recentErrors : ['(none)']),
  ];

  return [...header, ...items, ...errorSection].join('\n');
}
