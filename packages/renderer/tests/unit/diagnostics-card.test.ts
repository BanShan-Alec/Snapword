import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { SelfCheckReport } from '@app/shared/types/diagnostics';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@lingui/core/macro', () => {
  const t = (strings: TemplateStringsArray, ...values: unknown[]) =>
    strings.reduce(
      (acc, chunk, index) => acc + chunk + (index < values.length ? String(values[index]) : ''),
      '',
    );
  return { t };
});

vi.mock('@lingui/react', () => ({
  useLingui: () => ({}),
}));

import { UpdatesDiagnosticsCard } from '@/features/settings/components/UpdatesDiagnosticsCard';
import {
  EXPECTED_DIAGNOSTIC_CHECK_IDS,
  resolveDiagnosticTone,
} from '@/features/settings/lib/diagnostic-status';

const readRendererSource = (relativePath: string) =>
  readFileSync(fileURLToPath(new URL(`../../src/${relativePath}`, import.meta.url)), 'utf8');

const diagnosticsCardSource = readRendererSource(
  'features/settings/components/UpdatesDiagnosticsCard/index.tsx',
);
const registrySource = readRendererSource(
  'features/settings/components/SettingsGroupRegistry/index.tsx',
);

const sampleReport: SelfCheckReport = {
  checkedAt: '2026-12-07T10:00:00.000Z',
  appVersion: '1.2.0',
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
      summary: 'Snapword v1.2.0',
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

function createCardProps(overrides?: { report?: SelfCheckReport | null }) {
  return {
    appVersion: '1.2.0',
    report: overrides?.report ?? null,
    isRunningSelfCheck: false,
    isClearingLogs: false,
    hasCopiedReport: false,
    onRunSelfCheck: vi.fn(),
    onClearLogs: vi.fn(),
    onOpenLogFolder: vi.fn(),
    onOpenUpdaterWindow: vi.fn(),
    onOpenIssues: vi.fn(),
    onCopyReport: vi.fn(),
  };
}

describe('软件更新与自检诊断分组纸面化（Issue #83 / spec #74 §5）', () => {
  it('状态胶囊语气映射覆盖 pass / warn / fail / unknown 四态', () => {
    expect(resolveDiagnosticTone('pass')).toBe('success');
    expect(resolveDiagnosticTone('warn')).toBe('warning');
    expect(resolveDiagnosticTone('fail')).toBe('danger');
    expect(resolveDiagnosticTone('unknown')).toBe('info');
  });

  it('8 项自检的 id 与顺序原样保留，一项都不裁', () => {
    expect([...EXPECTED_DIAGNOSTIC_CHECK_IDS]).toEqual([
      'version',
      'uia',
      'whitelist',
      'hotkey',
      'api',
      'proxy',
      'storage',
      'logs',
    ]);
  });

  it('空态仍完整列出 8 项检查，并保留既有 data-testid 供 e2e 定位', () => {
    const html = renderToStaticMarkup(createElement(UpdatesDiagnosticsCard, createCardProps()));

    expect(html).toContain('data-testid="diagnostics-empty-state"');
    expect(html).toContain('data-testid="run-diagnostics-btn"');
    expect(html).toContain('data-testid="copy-diagnostics-btn"');
    for (const title of [
      '版本与运行时',
      'UIA 取词与钩子',
      '取词范围与隐私保护',
      '全局划词热键',
      '模型接口连通性',
      '系统网络代理',
      '本地词典与数据存储',
      '错误日志（最近 50 条）',
    ]) {
      expect(html).toContain(title);
    }
  });

  it('自检结果收敛为单框发丝线行：结果容器与逐项 testid 不变', () => {
    const html = renderToStaticMarkup(
      createElement(UpdatesDiagnosticsCard, createCardProps({ report: sampleReport })),
    );

    expect(html).toContain('data-testid="diagnostics-results-list"');
    expect(html).toContain('data-testid="diagnostic-item-version"');
    expect(html).toContain('data-testid="diagnostic-item-api"');
    expect(html).toContain('data-testid="diagnostics-error-logs"');
    // 通过/失败语义与可选中的原始细节都不得丢
    expect(html).toContain('正常');
    expect(html).toContain('异常');
    expect(html).toContain('Snapword v1.2.0');
    expect(html).toContain('请检查 Base URL');
    expect(html).toContain('sk-[REDACTED]');
    // 空态在已有结果时不再渲染
    expect(html).not.toContain('diagnostics-empty-state');
  });

  it('「检查更新」是分组内唯一实心主按钮，诊断动作全部降为次级', () => {
    expect(diagnosticsCardSource).toContain('PaperCard');
    expect(diagnosticsCardSource).toContain('HairlineRow');
    // 页头由 SettingsGroupPage 提供，卡内不再重复标题
    expect(diagnosticsCardSource).not.toContain('AppCard');
    expect(diagnosticsCardSource).not.toContain('bg-background-sunken p-3');

    const primaryCount = diagnosticsCardSource.split('type="primary"').length - 1;
    expect(primaryCount).toBe(1);
    // 唯一主按钮就是唤起更新窗的那个
    expect(diagnosticsCardSource).toMatch(/type="primary"[\s\S]{0,160}onOpenUpdaterWindow/u);
  });

  it('清空日志常态为弱化文字态危险动作，二次确认不可省', () => {
    expect(diagnosticsCardSource).toContain('type="text"');
    expect(diagnosticsCardSource).toContain('danger');
    expect(diagnosticsCardSource).toContain('Popconfirm');
    expect(diagnosticsCardSource).toContain('SETTINGS_POPUP_CLASS_NAMES');
    // 既有动作文案不回归
    for (const label of ['运行诊断', '复制诊断信息', '打开日志目录', '清空日志']) {
      expect(diagnosticsCardSource).toContain(label);
    }
  });

  it('备份与迁移 / 软件更新与自检诊断都挂进单页骨架容器', () => {
    expect(registrySource).toContain('groupId="backup"');
    expect(registrySource).toContain('groupId="diagnostics"');
  });

  describe('license 为空时的副标题降级', () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    function stubLicense(license: string) {
      vi.stubGlobal('window', {
        __APP_ENV__: {
          appInfo: {
            name: 'Snapword',
            author: 'Snapword',
            authorUrl: '',
            license,
            repositoryUrl: 'https://github.com/BanShan-Alec/Snapword',
          },
        },
      });
    }

    it('license 非空时保留含开源协议前缀的原副标题', () => {
      stubLicense('MIT');
      const html = renderToStaticMarkup(createElement(UpdatesDiagnosticsCard, createCardProps()));
      expect(html).toContain('MIT 开源协议 · 本地优先无账号体系 · 检查最新版本与下载安装');
    });

    it('license 为空串时渲染无协议前缀文案且不带前导空格破句', () => {
      stubLicense('');
      const html = renderToStaticMarkup(createElement(UpdatesDiagnosticsCard, createCardProps()));
      expect(html).toContain('本地优先无账号体系 · 检查最新版本与下载安装');
      expect(html).not.toContain(' 开源协议');
      expect(html).not.toMatch(/>\s+本地优先无账号体系/u);
    });
  });
});
