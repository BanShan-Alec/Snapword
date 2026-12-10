import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { SelfCheckReport } from '@app/shared/types/diagnostics';
import { describe, expect, it } from 'vitest';
import {
  formatDiagnosticsReportText,
  resolveDotPreviewAppearance,
} from '@/features/settings/lib/sections';
import {
  consumePendingSettingsSection,
  resolveSettingsSectionId,
  SETTINGS_SECTION_IDS,
  SETTINGS_SECTION_NAVIGATE_EVENT,
  SETTINGS_SECTION_STORAGE_KEY,
} from '@/lib/settings-sections';
import { PALETTE, SUPPLEMENTAL_CSS_VARS } from '@/styles/design-tokens';

const settingsEntrySource = readFileSync(
  fileURLToPath(new URL('../../src/features/settings/index.tsx', import.meta.url)),
  'utf8',
);
const sidebarNavSource = readFileSync(
  fileURLToPath(
    new URL('../../src/features/settings/components/SettingsSidebarNav/index.tsx', import.meta.url),
  ),
  'utf8',
);
const generalCardSource = readFileSync(
  fileURLToPath(
    new URL(
      '../../src/features/settings/components/GeneralSettingsCard/index.tsx',
      import.meta.url,
    ),
  ),
  'utf8',
);
const captureDotSource = readFileSync(
  fileURLToPath(
    new URL('../../src/features/settings/components/CaptureDotCard/index.tsx', import.meta.url),
  ),
  'utf8',
);
const modelCardSource = readFileSync(
  fileURLToPath(
    new URL('../../src/features/settings/components/ModelConfigCard/index.tsx', import.meta.url),
  ),
  'utf8',
);
const personasCardSource = readFileSync(
  fileURLToPath(
    new URL('../../src/features/settings/components/PersonasCard/index.tsx', import.meta.url),
  ),
  'utf8',
);
const glossaryCardSource = readFileSync(
  fileURLToPath(
    new URL(
      '../../src/features/settings/components/GlossarySettingsCard/index.tsx',
      import.meta.url,
    ),
  ),
  'utf8',
);
const backupModalSource = readFileSync(
  fileURLToPath(
    new URL('../../src/features/settings/components/BackupImportModal/index.tsx', import.meta.url),
  ),
  'utf8',
);
const diagnosticsCardSource = readFileSync(
  fileURLToPath(
    new URL(
      '../../src/features/settings/components/UpdatesDiagnosticsCard/index.tsx',
      import.meta.url,
    ),
  ),
  'utf8',
);
const surfaceStyleSource = readFileSync(
  fileURLToPath(new URL('../../src/features/settings/lib/surface-style.ts', import.meta.url)),
  'utf8',
);

function createMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

describe('主窗口设置与诊断页契约（Issue #55 / ADR-0010）', () => {
  it('7 项设置分组 ID 与深链锚点解析对齐统一协调协议', () => {
    expect(SETTINGS_SECTION_IDS).toEqual([
      'general',
      'capture',
      'models',
      'personas',
      'glossary',
      'backup',
      'diagnostics',
    ]);

    expect(resolveSettingsSectionId('general')).toBe('general');
    expect(resolveSettingsSectionId('model')).toBe('models');
    expect(resolveSettingsSectionId('models')).toBe('models');
    expect(resolveSettingsSectionId('updater')).toBe('diagnostics');
    expect(resolveSettingsSectionId('diagnostics')).toBe('diagnostics');
    expect(resolveSettingsSectionId('unknown-id')).toBeNull();

    const storage = createMemoryStorage({
      [SETTINGS_SECTION_STORAGE_KEY]: 'models',
    });
    expect(consumePendingSettingsSection(storage)).toBe('models');
    expect(storage.getItem(SETTINGS_SECTION_STORAGE_KEY)).toBeNull();
  });

  it('20×20 圆点预览三态令牌与 DESIGN.md §3.4 / PALETTE 同源对齐', () => {
    expect(PALETTE.dotStandardBg).toBe('#F3E0BE');
    expect(PALETTE.dotInvertedBg).toBe('#1F1E1C');
    expect(PALETTE.dotSolidBg).toBe('#7D553B');
    expect(PALETTE.dotDarkPreviewBg).toBe('#181715');

    const standard = resolveDotPreviewAppearance(true, false);
    expect(standard.mode).toBe('standard');
    expect(standard.showLogo).toBe(true);
    expect(SUPPLEMENTAL_CSS_VARS['--color-dot-standard-bg']).toBe('#F3E0BE');

    const inverted = resolveDotPreviewAppearance(true, true);
    expect(inverted.mode).toBe('inverted');
    expect(inverted.inverted).toBe(true);
    expect(SUPPLEMENTAL_CSS_VARS['--color-dot-inverted-bg']).toBe('#1F1E1C');

    const solid = resolveDotPreviewAppearance(false, false);
    expect(solid.mode).toBe('solid');
    expect(solid.showLogo).toBe(false);
    expect(SUPPLEMENTAL_CSS_VARS['--color-dot-solid-bg']).toBe('#7D553B');

    const invertedSolid = resolveDotPreviewAppearance(false, true);
    expect(invertedSolid.mode).toBe('inverted-solid');
    expect(invertedSolid.showLogo).toBe(false);
    expect(invertedSolid.inverted).toBe(true);
  });

  it('formatDiagnosticsReportText 格式化 8 项检查与脱敏错误日志', () => {
    const sample: SelfCheckReport = {
      checkedAt: '2026-12-07T10:00:00.000Z',
      appVersion: '1.0.0',
      platform: 'win32',
      arch: 'x64',
      electronVersion: '45.2.1',
      nodeVersion: '24.0.0',
      chromeVersion: '138.0.0',
      serviceVersion: '1.0.0',
      addonVersion: '0.2.0',
      logDirectory: 'C:\\Users\\demo\\logs',
      recentErrors: ['[main.log] [error] Request failed sk-[REDACTED]'],
      items: [
        {
          id: 'version',
          label: '版本与运行时',
          status: 'pass',
          summary: 'Snapword v1.0.0',
          detail: 'Electron 45.2.1',
        },
        {
          id: 'api',
          label: '模型接口连通性',
          status: 'fail',
          summary: '连接失败',
          detail: 'timeout',
          nextStep: '请检查 Base URL',
        },
      ],
    };

    const text = formatDiagnosticsReportText(sample);
    expect(text).toContain('Snapword Diagnostics Report');
    expect(text).toContain('[PASS] 版本与运行时: Snapword v1.0.0');
    expect(text).toContain('[FAIL] 模型接口连通性: 连接失败');
    expect(text).toContain('Next: 请检查 Base URL');
    expect(text).toContain('sk-[REDACTED]');
  });

  it('7 项分组直连左侧语境侧栏且彻底移除主题切换入口，浮层全挂 .no-drag', () => {
    expect(sidebarNavSource).toContain('SidebarSlot');
    expect(settingsEntrySource).toContain('SettingsSidebarNav');
    expect(settingsEntrySource).toContain(SETTINGS_SECTION_NAVIGATE_EVENT);

    // 通用与语言严格守住 v1.0 单浅色模式，不出现暗色/主题切换控件
    expect(generalCardSource).not.toContain('THEME_MODES');
    expect(generalCardSource).not.toContain('深色模式');
    expect(generalCardSource).not.toContain('暗色模式');
    expect(generalCardSource).toContain('Popconfirm');

    // 取词与圆点：浅/深双背景 + logo-compact.svg + 20px (h-5 w-5)
    expect(captureDotSource).toContain('dot-preview-light-tile');
    expect(captureDotSource).toContain('dot-preview-dark-tile');
    expect(captureDotSource).toContain('@/assets/logo-compact.svg?url');
    expect(captureDotSource).toContain('h-5 w-5');

    // 术语表：设置第 5 组内联增删改（#81 迁移完成），不再跨页跳往生词本
    expect(glossaryCardSource).not.toContain('@/features/vocabulary');
    expect(glossaryCardSource).not.toContain("navigate('/vocabulary')");
    expect(glossaryCardSource).toContain('glossary-submit-btn');

    // 更新与 8 项自检诊断：保留「检查更新」按钮与 8 项自检交互
    expect(diagnosticsCardSource).toContain('检查更新');
    expect(diagnosticsCardSource).toContain('运行诊断');
    expect(diagnosticsCardSource).toContain('复制诊断信息');
    expect(diagnosticsCardSource).toContain('打开日志目录');
    expect(diagnosticsCardSource).toContain('清空日志');

    // 全部 AntD 浮层组件均声明 .no-drag（备份弹层拆分至 BackupImportModal，一并校验）；
    // #74 复核定稿：no-drag 常量收敛到 lib/surface-style.ts 单一来源，各分组只引用该契约
    expect(surfaceStyleSource).toContain("SETTINGS_POPUP_CLASS_NAMES = { root: 'no-drag' }");
    expect(surfaceStyleSource).toContain(
      "SETTINGS_SELECT_POPUP_CLASS_NAMES = { popup: { root: 'no-drag' } }",
    );
    expect(surfaceStyleSource).toContain(
      "SETTINGS_MODAL_CLASS_NAMES = { root: 'no-drag', wrapper: 'no-drag' }",
    );
    for (const src of [
      generalCardSource,
      personasCardSource,
      glossaryCardSource,
      backupModalSource,
      diagnosticsCardSource,
    ]) {
      expect(src).toContain('surface-style');
    }
    // 模型分组不持浮层，只在外壳容器上直接打 .no-drag
    expect(modelCardSource).toContain('no-drag');
  });
});
