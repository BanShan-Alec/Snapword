import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { UPDATER_WINDOW_HEIGHT, UPDATER_WINDOW_WIDTH } from '@app/shared/constants/window-geometry';
import type { AutoLaunchStatus } from '@app/shared/types/system';
import type { UpdaterSnapshot } from '@app/shared/types/updater';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@lingui/core/macro', () => {
  const t = (strings: TemplateStringsArray, ...values: unknown[]) =>
    strings.reduce(
      (acc, chunk, index) => acc + chunk + (index < values.length ? String(values[index]) : ''),
      '',
    );
  return { t };
});

vi.mock('@lingui/react', () => ({
  useLingui: () => ({ i18n: { locale: 'zh-CN' } }),
}));

import { AppInfoHeader } from '@/features/updater/components/AppInfoHeader';
import { ChangelogCard } from '@/features/updater/components/ChangelogCard';
import { DistributionBoundaryBar } from '@/features/updater/components/DistributionBoundaryBar';
import { ProgressCard } from '@/features/updater/components/ProgressCard';
import { StatusSection } from '@/features/updater/components/StatusSection';
import { UpdaterTopbar } from '@/features/updater/components/UpdaterTopbar';

const updaterFeatureSource = readFileSync(
  fileURLToPath(new URL('../../src/features/updater/index.tsx', import.meta.url)),
  'utf8',
);

const headerActionsSource = readFileSync(
  fileURLToPath(
    new URL('../../src/features/updater/components/HeaderActions/index.tsx', import.meta.url),
  ),
  'utf8',
);

function makeSnapshot(overrides: Partial<UpdaterSnapshot>): UpdaterSnapshot {
  return { state: 'idle', progress: null, error: null, code: null, ...overrides };
}

function makeHandlers() {
  return {
    check: vi.fn(),
    download: vi.fn(),
    cancel: vi.fn(),
    install: vi.fn(),
    retry: vi.fn(),
  };
}

const mockAutoCheck = {
  checked: true,
  ready: true,
  handleChange: vi.fn(async () => true),
};

describe('更新与关于窗口（700×460）纸感视觉与交互对齐 (#50)', () => {
  it('窗口几何契约维持 700×460 且根容器采用 #FCFCFA 内浮纸面底色', () => {
    expect(UPDATER_WINDOW_WIDTH).toBe(700);
    expect(UPDATER_WINDOW_HEIGHT).toBe(460);
    expect(updaterFeatureSource).toContain('bg-canvas');
    expect(updaterFeatureSource).not.toContain('bg-background ');
  });

  it('42px 统一顶栏采用 #F7F7F4 外壳底，交互按钮与 Dropdown 浮层均挂接 .no-drag', () => {
    const html = renderToStaticMarkup(
      createElement(UpdaterTopbar, {
        autoCheck: mockAutoCheck,
        isDownloading: false,
        onClose: vi.fn(),
      }),
    );

    expect(html).toContain('关于与软件更新');
    expect(html).toContain('h-10.5');
    expect(html).toContain('bg-shell');
    expect(html).toContain('drag-region');
    expect(html).toContain('no-drag');
    expect(html).toContain('aria-label="更多"');
    expect(html).toContain('aria-label="关闭"');

    // Dropdown 弹出根节点与菜单项必须挂载 no-drag，防止无边框拖拽区吞掉点击事件
    expect(headerActionsSource).toContain('rootClassName="no-drag');
    expect(headerActionsSource).toContain("classNames={{ root: 'no-drag', item: 'no-drag' }}");
  });

  it('应用信息头呈现 64×64 完整飞燕圆标、22px/700 标题、等宽版本胶囊、MIT 协议与全部外链', () => {
    const html = renderToStaticMarkup(
      createElement(AppInfoHeader, {
        currentVersion: '0.1.0',
        onOpenExternal: vi.fn(),
      }),
    );

    expect(html).toContain('size-16');
    expect(html).toContain('text-xl font-bold');
    expect(html).toContain('items-baseline');
    expect(html).toContain('Snapword');
    expect(html).toContain('版本 v0.1.0');
    expect(html).toContain('MIT 许可证');
    expect(html).toContain('开源仓库');
    expect(html).toContain('仓库');
    expect(html).toContain('更新日志');
    expect(html).toContain('问题反馈');
    expect(html).toContain('bg-canvas');
  });

  it('四种更新状态（检查中、已是最新、下载中、就绪安装）与错误态视图完整对齐纸感规范', () => {
    const h = makeHandlers();

    const checkingHtml = renderToStaticMarkup(
      createElement(StatusSection, {
        snapshot: makeSnapshot({ state: 'checking' }),
        handlers: h,
      }),
    );
    expect(checkingHtml).toContain('正在检查更新…');
    expect(checkingHtml).toContain('通常几秒内完成');

    const latestHtml = renderToStaticMarkup(
      createElement(StatusSection, {
        snapshot: makeSnapshot({ state: 'up-to-date', currentVersion: '0.1.0' }),
        handlers: h,
      }),
    );
    expect(latestHtml).toContain('检查完成');
    expect(latestHtml).toContain('已是最新版本');
    expect(latestHtml).toContain('检查更新');

    const downloadingStatusHtml = renderToStaticMarkup(
      createElement(StatusSection, {
        snapshot: makeSnapshot({
          state: 'downloading',
          version: '2.0.0',
          progress: { percent: 64, bytesPerSecond: 2048, transferred: 1024, total: 2048 },
        }),
        handlers: h,
      }),
    );
    expect(downloadingStatusHtml).toContain('你可以关闭此窗口，下载会在后台继续。');
    expect(downloadingStatusHtml).toContain('64%');
    expect(downloadingStatusHtml).toContain('取消下载');

    const progressCardHtml = renderToStaticMarkup(
      createElement(ProgressCard, {
        progress: {
          percent: 64,
          bytesPerSecond: 2.5 * 1024 * 1024,
          transferred: 64 * 1024 * 1024,
          total: 100 * 1024 * 1024,
        },
      }),
    );
    expect(progressCardHtml).toContain('bg-background-sunken');
    expect(progressCardHtml).not.toContain('ant-progress-status-active');
    expect(progressCardHtml).toContain('64%');

    const downloadedHtml = renderToStaticMarkup(
      createElement(StatusSection, {
        snapshot: makeSnapshot({ state: 'downloaded', version: '2.0.0' }),
        handlers: h,
      }),
    );
    expect(downloadedHtml).toContain('校验通过 · 可安装');
    expect(downloadedHtml).toContain('更新已可安装');
    expect(downloadedHtml).toContain('重启并安装');

    const errorHtml = renderToStaticMarkup(
      createElement(StatusSection, {
        snapshot: makeSnapshot({
          state: 'error',
          code: 'UPDATER_NETWORK_ERROR',
          error: 'ETIMEDOUT',
        }),
        handlers: h,
      }),
    );
    expect(errorHtml).toContain('无法更新');
    expect(errorHtml).toContain('ETIMEDOUT');
    expect(errorHtml).toContain('不影响本地词典与翻译功能使用');
  });

  it('变更日志卡片使用纸感凹槽底与中性版本胶囊，禁用 antd 默认蓝', () => {
    const html = renderToStaticMarkup(
      createElement(ChangelogCard, {
        version: '2.0.0',
        releaseDate: '2026-12-06',
        changelog: {
          version: '2.0.0',
          sections: [{ title: '新增特性', tier: 'primary', items: ['纸感视觉对齐'] }],
          hiddenCount: 0,
          truncatedCount: 0,
          fullLogUrl: 'https://github.com/BanShan-Alec/Snapword/releases/tag/v2.0.0',
        },
        onOpenExternal: vi.fn(),
      }),
    );

    expect(html).toContain('bg-background-sunken');
    expect(html).toContain('v2.0.0');
    expect(html).not.toContain('ant-tag-blue');
  });

  it('底部能力边界条清晰区分安装版与便携版在开机自启与自动更新上的差异', () => {
    const installed: AutoLaunchStatus = {
      isSupported: true,
      isEnabled: false,
      isBlockedBySystem: false,
      unsupportedReason: null,
    };
    const installedHtml = renderToStaticMarkup(
      createElement(DistributionBoundaryBar, { autoLaunchStatus: installed }),
    );
    expect(installedHtml).toContain('安装版');
    expect(installedHtml).toContain('安装版支持开机自启与应用内更新');
    expect(installedHtml).toContain('便携版不支持自启与自动更新');

    const portable: AutoLaunchStatus = {
      isSupported: false,
      isEnabled: false,
      isBlockedBySystem: false,
      unsupportedReason: 'unpacked-copy',
    };
    const portableHtml = renderToStaticMarkup(
      createElement(DistributionBoundaryBar, { autoLaunchStatus: portable }),
    );
    expect(portableHtml).toContain('免安装 / 便携版');
    expect(portableHtml).toContain('不支持开机自启与应用内自动更新');
  });
});
