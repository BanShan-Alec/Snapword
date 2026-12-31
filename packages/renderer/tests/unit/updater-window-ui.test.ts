import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { UPDATER_WINDOW_HEIGHT, UPDATER_WINDOW_WIDTH } from '@app/shared/constants/window-geometry';
import type { AppDisplayInfo } from '@app/shared/types/env';
import type { AutoLaunchStatus } from '@app/shared/types/system';
import type { UpdaterSnapshot } from '@app/shared/types/updater';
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
  useLingui: () => ({ i18n: { locale: 'zh-CN' } }),
}));

import { AppInfoHeader } from '@/features/updater/components/AppInfoHeader';
import { ChangelogCard } from '@/features/updater/components/ChangelogCard';
import { DistributionBoundaryBar } from '@/features/updater/components/DistributionBoundaryBar';
import { ProgressCard } from '@/features/updater/components/ProgressCard';
import { StageFooter } from '@/features/updater/components/StageFooter';
import { StatusSection } from '@/features/updater/components/StatusSection';
import { UpdaterTopbar } from '@/features/updater/components/UpdaterTopbar';
import { resolveAppInfo } from '@/lib/app-info';

function readSource(relativePath: string): string {
  return readFileSync(
    fileURLToPath(new URL(`../../src/features/updater/${relativePath}`, import.meta.url)),
    'utf8',
  );
}

const updaterFeatureSource = readSource('index.tsx');
const statusSectionSource = readSource('components/StatusSection/index.tsx');
const headerActionsSource = readSource('components/HeaderActions/index.tsx');
const progressCardSource = readSource('components/ProgressCard/index.tsx');
const changelogCardSource = readSource('components/ChangelogCard/index.tsx');

function makeSnapshot(overrides: Partial<UpdaterSnapshot>): UpdaterSnapshot {
  return {
    state: 'idle',
    progress: null,
    error: null,
    code: null,
    ...overrides,
  };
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

/** 状态舞台 = 上半段结论区（StatusSection）+ 沉底动作行（StageFooter） */
function renderStage(snapshot: UpdaterSnapshot, handlers = makeHandlers()): string {
  return renderToStaticMarkup(
    createElement(
      'div',
      null,
      createElement(StatusSection, { snapshot }),
      createElement(StageFooter, { snapshot, handlers }),
    ),
  );
}

function countOccurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

const mockAutoCheck = {
  checked: true,
  ready: true,
  handleChange: vi.fn(async () => true),
};

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubAppInfoEnv(): AppDisplayInfo {
  const appInfo: AppDisplayInfo = {
    name: 'Snapword',
    author: 'BanShan-Alec',
    authorUrl: 'https://github.com/BanShan-Alec',
    license: 'MIT',
    repositoryUrl: 'https://github.com/BanShan-Alec/Snapword',
  };
  vi.stubGlobal('window', { __APP_ENV__: { appInfo } });
  return appInfo;
}

describe('更新与关于窗口（700×460）纸感视觉与交互对齐 (#50)', () => {
  it('窗口几何契约维持 700×460 且根容器采用 #FCFCFA 内浮纸面底色', () => {
    expect(UPDATER_WINDOW_WIDTH).toBe(700);
    expect(UPDATER_WINDOW_HEIGHT).toBe(460);
    expect(updaterFeatureSource).toContain('bg-canvas');
    expect(updaterFeatureSource).not.toContain('bg-background ');
  });

  it('42px 统一顶栏采用 #F7F7F4 外壳底，交互按钮挂接 .no-drag', () => {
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
  });

  it('应用信息头呈现 64×64 完整飞燕圆标、22px/700 标题、等宽版本胶囊、MIT 协议与全部外链', () => {
    stubAppInfoEnv();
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
    expect(html).toContain('仓库');
    expect(html).toContain('更新日志');
    expect(html).toContain('问题反馈');
    expect(html).toContain('bg-canvas');
  });

  it('四种更新状态（检查中、已是最新、下载中、就绪安装）文案与动作组合保持不变', () => {
    const h = makeHandlers();

    const checkingHtml = renderStage(makeSnapshot({ state: 'checking' }), h);
    expect(checkingHtml).toContain('正在检查更新…');
    expect(checkingHtml).toContain('通常几秒内完成');
    expect(checkingHtml).toContain('正在检查…');

    const latestHtml = renderStage(
      makeSnapshot({ state: 'up-to-date', currentVersion: '0.1.0' }),
      h,
    );
    expect(latestHtml).toContain('检查完成');
    expect(latestHtml).toContain('已是最新版本');
    expect(latestHtml).toContain('检查更新');

    const downloadingHtml = renderStage(
      makeSnapshot({
        state: 'downloading',
        version: '2.0.0',
        progress: {
          percent: 64,
          bytesPerSecond: 2048,
          transferred: 1024,
          total: 2048,
        },
      }),
      h,
    );
    expect(downloadingHtml).toContain('你可以关闭此窗口，下载会在后台继续。');
    expect(downloadingHtml).toContain('64%');
    expect(downloadingHtml).toContain('取消下载');

    const downloadedHtml = renderStage(makeSnapshot({ state: 'downloaded', version: '2.0.0' }), h);
    expect(downloadedHtml).toContain('校验通过 · 可安装');
    expect(downloadedHtml).toContain('更新已可安装');
    expect(downloadedHtml).toContain('重启并安装');

    const errorHtml = renderStage(
      makeSnapshot({
        state: 'error',
        code: 'UPDATER_NETWORK_ERROR',
        error: 'ETIMEDOUT',
      }),
      h,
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
});

describe('更新窗口四态状态舞台纸感对齐（#85）', () => {
  it('内容区水平内边距收敛到 32px 且仍是链上唯一滚动容器', () => {
    expect(updaterFeatureSource).toContain('px-8');
    expect(updaterFeatureSource).toContain('overflow-y-auto');
    // 舞台靠 min-h-full + justify-between 把动作沉到右下角；空态不再整窗居中
    expect(updaterFeatureSource).toContain('min-h-full');
    expect(updaterFeatureSource).toContain('justify-between');
    expect(statusSectionSource).not.toContain('my-auto');
    expect(statusSectionSource).not.toContain('text-center');
  });

  it('四态主/次动作统一沉底右下角：动作不再与状态标题同行', () => {
    const availableSection = renderToStaticMarkup(
      createElement(StatusSection, {
        snapshot: makeSnapshot({ state: 'available', version: '2.0.0' }),
      }),
    );
    expect(availableSection).not.toContain('下载更新');

    const availableFooter = renderToStaticMarkup(
      createElement(StageFooter, {
        snapshot: makeSnapshot({ state: 'available', version: '2.0.0' }),
        handlers: makeHandlers(),
      }),
    );
    expect(availableFooter).toContain('下载更新');
    expect(availableFooter).toContain('justify-end');
  });

  it('检查失败为三段式红框：语义结论 + 可选中原文，动作行左说明右主按钮', () => {
    const html = renderStage(
      makeSnapshot({
        state: 'error',
        code: 'UPDATER_NETWORK_ERROR',
        error: 'ETIMEDOUT',
      }),
    );

    expect(html).toContain('bg-danger-soft');
    expect(html).toContain('border-danger-border');
    expect(html).toContain('rounded-card');
    expect(html).toContain('text-danger-text');
    expect(html).toContain('网络连接失败或超时，请检查网络后重试。');
    expect(html).toContain('select-text');
    // antd Alert 的默认图标与信息架构被手写三段式面板取代
    expect(html).not.toContain('ant-alert');
    // 动作行：左说明 + 右主按钮
    expect(html).toContain('justify-between');
    expect(html).toContain('不影响本地词典与翻译功能使用');
    expect(html).toContain('重试');
  });

  it('已是最新为左对齐暖灰提示块（context-box），不再是居中 hero', () => {
    const html = renderToStaticMarkup(
      createElement(StatusSection, {
        snapshot: makeSnapshot({
          state: 'up-to-date',
          currentVersion: '0.1.0',
        }),
      }),
    );

    expect(html).toContain('bg-background-sunken');
    expect(html).toContain('border-border');
    expect(html).toContain('rounded-card');
    expect(html).toContain('items-start');
    expect(html).toContain('检查完成');
    expect(html).toContain('已是最新版本');
    expect(html).toContain('版本 v0.1.0 是当前可用的最新版本。');
  });

  it('下载中为裸排进度条：无外包卡片、仅一处百分比读数', () => {
    const progressHtml = renderToStaticMarkup(
      createElement(ProgressCard, {
        progress: {
          percent: 64,
          bytesPerSecond: 2.5 * 1024 * 1024,
          transferred: 64 * 1024 * 1024,
          total: 100 * 1024 * 1024,
        },
      }),
    );

    expect(progressCardSource).not.toContain('AppCard');
    expect(progressHtml).not.toContain('ant-card');
    expect(progressHtml).toContain('下载进度');
    expect(progressHtml).toContain('传输速率');
    expect(progressHtml).toContain('2.50 MB/s');
    expect(progressHtml).toContain('64.0 MB / 100.0 MB');
    expect(progressHtml).toContain('ant-progress');
    expect(progressHtml).not.toContain('ant-progress-status-active');

    // 整个下载中舞台（进度条 + 动作行）只允许一处百分比读数。
    const stageHtml = `${renderStage(
      makeSnapshot({
        state: 'downloading',
        version: '2.0.0',
        progress: {
          percent: 64,
          bytesPerSecond: 2.5 * 1024 * 1024,
          transferred: 64 * 1024 * 1024,
          total: 100 * 1024 * 1024,
        },
      }),
    )}${progressHtml}`;
    // 先剥掉标签与内联 style（antd Progress 的 width 才是 64%/100%），只数可见文本：
    // 这个断言守的是「用户读到的百分比只有一处」，不是 CSS 里出现了多少个数
    const visibleText = stageHtml.replace(/<[^>]*>/g, ' ');
    expect(visibleText.match(/\d+%/g) ?? []).toHaveLength(1);
  });

  it('变更日志为纯灰日志盒，保留「另有 N 项」折叠与截断语义', () => {
    const html = renderToStaticMarkup(
      createElement(ChangelogCard, {
        version: '2.0.0',
        releaseDate: '2026-12-06',
        changelog: {
          version: '2.0.0',
          sections: [
            { title: '新增特性', tier: 'primary', items: ['纸感视觉对齐'] },
            { title: '文档', tier: 'secondary', items: ['补充 DESIGN.md'] },
          ],
          hiddenCount: 3,
          truncatedCount: 2,
          fullLogUrl: 'https://github.com/BanShan-Alec/Snapword/releases/tag/v2.0.0',
        },
        onOpenExternal: vi.fn(),
      }),
    );

    expect(changelogCardSource).not.toContain('AppCard');
    expect(html).not.toContain('ant-card');
    expect(html).toContain('bg-background-sunken');
    expect(html).toContain('border-border');
    expect(html).toContain('rounded-card');
    expect(html).toContain('另有 3 项文档与重构变更');
    expect(html).toContain('另有 2 项未在此显示。');
    expect(html).toContain('在 GitHub 查看完整日志');
  });

  it('安装版不再渲染常驻底部能力边界条（便携版/源码运行仍保留说明）', () => {
    const installed: AutoLaunchStatus = {
      isSupported: true,
      isEnabled: true,
      isBlockedBySystem: false,
      unsupportedReason: null,
    };
    expect(
      renderToStaticMarkup(createElement(DistributionBoundaryBar, { autoLaunchStatus: installed })),
    ).toBe('');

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

    const sourceRun: AutoLaunchStatus = {
      isSupported: false,
      isEnabled: false,
      isBlockedBySystem: false,
      unsupportedReason: 'source-run',
    };
    expect(
      renderToStaticMarkup(createElement(DistributionBoundaryBar, { autoLaunchStatus: sourceRun })),
    ).toContain('开发预览');

    const platform: AutoLaunchStatus = {
      isSupported: false,
      isEnabled: false,
      isBlockedBySystem: true,
      unsupportedReason: 'platform',
    };
    expect(
      renderToStaticMarkup(createElement(DistributionBoundaryBar, { autoLaunchStatus: platform })),
    ).toContain('版本说明');
  });

  it('应用信息头消除重复仓库外链：每个快照 appInfo 派生 URL 只出现一次', () => {
    const appInfo = stubAppInfoEnv();
    const expected = resolveAppInfo(appInfo);
    const html = renderToStaticMarkup(
      createElement(AppInfoHeader, {
        currentVersion: '0.1.0',
        onOpenExternal: vi.fn(),
      }),
    );

    expect(countOccurrences(html, `href="${expected.repositoryUrl}"`)).toBe(1);
    expect(countOccurrences(html, `href="${expected.releasesUrl}"`)).toBe(1);
    expect(countOccurrences(html, `href="${expected.issuesUrl}"`)).toBe(1);
    expect(countOccurrences(html, `href="${expected.authorUrl}"`)).toBe(1);
    expect(html).toContain('MIT 许可证');
    // 内联「开源仓库」与导航「仓库」曾指向同一 URL，现合并为单行外链
    expect(html).not.toContain('开源仓库');
  });

  it('应用信息头只从 window.__APP_ENV__.appInfo 读取名称/协议/链接，快照缺失时不渲染死链', () => {
    vi.stubGlobal('window', {
      __APP_ENV__: {
        appInfo: {
          name: 'CustomApp',
          author: 'CustomAuthor',
          authorUrl: 'https://github.com/custom-author',
          license: 'Apache-2.0',
          repositoryUrl: 'https://github.com/custom-owner/CustomRepo',
        } satisfies AppDisplayInfo,
      },
    });
    const html = renderToStaticMarkup(
      createElement(AppInfoHeader, {
        currentVersion: '2.3.4',
        onOpenExternal: vi.fn(),
      }),
    );
    expect(html).toContain('CustomApp');
    expect(html).toContain('Apache-2.0 许可证');
    expect(html).toContain('https://github.com/custom-owner/CustomRepo/releases');
    expect(html).not.toContain('Snapword');

    vi.stubGlobal('window', { __APP_ENV__: {} });
    const fallbackHtml = renderToStaticMarkup(
      createElement(AppInfoHeader, {
        currentVersion: '2.3.4',
        onOpenExternal: vi.fn(),
      }),
    );
    expect(fallbackHtml).toContain('Snapword');
    expect(fallbackHtml).not.toContain('href=""');
    expect(fallbackHtml).not.toContain('许可证');
  });

  it('应用信息头舒展留白：水平 32px 内边距 + 全圆角纸感胶囊（不借 antd Tag 方角）', () => {
    const html = renderToStaticMarkup(
      createElement(AppInfoHeader, {
        currentVersion: '0.1.0',
        onOpenExternal: vi.fn(),
      }),
    );

    expect(html).toContain('px-8');
    expect(html).toContain('pt-6.5');
    expect(html).toContain('pb-5.5');
    expect(html).toContain('rounded-full');
    expect(html).toContain('font-mono');
    expect(html).not.toContain('ant-tag');
  });

  it('顶栏「更多」为轻巧纸面气泡：自定义面板 + aria-expanded + 面板根节点 .no-drag', () => {
    const html = renderToStaticMarkup(
      createElement(UpdaterTopbar, {
        autoCheck: mockAutoCheck,
        isDownloading: false,
        onClose: vi.fn(),
      }),
    );

    // 默认收起：aria-expanded 由状态驱动，气泡节点不存在
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('shadow-popover');

    // 气泡是自定义纸面面板（w-56 / padding 10px / 白色 canvas 底 / shadow-popover）
    expect(headerActionsSource).toContain('shadow-popover');
    expect(headerActionsSource).toContain('w-56');
    expect(headerActionsSource).toContain('bg-canvas');
    expect(headerActionsSource).toContain('role="dialog"');
    // 面板根节点落在 42px 拖拽区内，必须显式挂 .no-drag，否则真窗点不到
    expect(headerActionsSource).toContain('no-drag absolute');
    // 不再使用 antd Dropdown 默认菜单容器（阴影/圆角/项高与原型不符）
    expect(headerActionsSource).not.toContain('Dropdown');
  });
});
