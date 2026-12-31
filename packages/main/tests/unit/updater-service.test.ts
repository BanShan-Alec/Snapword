import { EventEmitter } from 'node:events';
import { AppError } from '@app/main/errors/app-error';
import { UpdaterService, type UpdaterServiceDeps } from '@app/main/services/updater.service';
import { getTracer } from '@app/main/telemetry/tracer';
import { ErrorCode } from '@app/shared/constants/error-codes';
import type { UpdaterCheckSource } from '@app/shared/schemas/updater';
import { encodeEmbeddedChangelog } from '@app/shared/utils/changelog-codec';
import { net } from 'electron';
import type { AppUpdater } from 'electron-updater';
import { describe, expect, it, vi } from 'vitest';

// electron 在 Vitest node 环境下不可用（导出为二进制路径字符串）：按外部协作方 mock。
// 本 PR 让快照出口注入 currentVersion（app.getVersion），取消分支还会读托盘偏好决定是否 app.quit
// @sentry/electron 在 Vitest node 环境下不可用（其 ESM 入口从 electron 取具名导出）：按外部协作方 mock。
vi.mock('@sentry/electron/main', () => ({
  captureException: vi.fn(),
  captureMessage: vi.fn(),
  init: vi.fn(),
}));

vi.mock('electron', () => {
  return {
    app: {
      getVersion: () => '1.14.0',
      getName: () => 'Snapword',
      isPackaged: false,
      quit: vi.fn(),
    },
    net: { fetch: vi.fn() },
    Notification: Object.assign(
      class MockNotification {
        on() {
          return this;
        }
        show() {}
      },
      { isSupported: () => false },
    ),
  };
});

// 取消分支会读取托盘偏好决定是否退出：mock 为 true 避免单测触发 app.quit / 真实落盘
vi.mock('@app/main/modules/config.module', () => {
  return {
    getAppConfigStore: () => ({
      get: (key: string) => (key === 'minimizeToTray' ? true : undefined),
      set: vi.fn(),
    }),
  };
});

const TEST_REPOSITORY = { owner: 'test-owner', repo: 'test-repo' } as const;

const MOCK_CHANGELOG = {
  version: '2.0.0',
  sections: [{ title: '🚀 新增特性', tier: 'primary' as const, items: ['笔记'] }],
  hiddenCount: 0,
  truncatedCount: 0,
  fullLogUrl: 'https://github.com/test-owner/test-repo/blob/v2.0.0/CHANGELOG.md',
};

function changelogSample(version = '1.15.0'): string {
  return `# Changelog

## v${version}

[compare changes](https://example.com/compare)

### 🚀 新增特性 (Features)

- **settings:** 支持开机自启 ([#104](https://example.com/pull/104))
- **updater:** 更新窗口还原布局 ([#108](https://example.com/pull/108))

### 🩹 缺陷修复 (Bug Fixes)

- 打包期补齐 app-update.yml ([#106](https://example.com/pull/106))

### 💅 代码重构 (Refactoring)

- 统一开机自启词汇 ([#105](https://example.com/pull/105))

### 📖 文档更新 (Documentation)

- 同步文档漂移 ([#100](https://example.com/pull/100))

### ❤️ Contributors

- 半山Alec ([@BanShan-Alec](https://github.com/BanShan-Alec))

## v1.14.0

### 🚀 新增特性

- 旧版本才会出现的条目
`;
}

const ATOM_NOTES = `<p>📖 完整变更日志见 <a href="https://github.com/test-owner/test-repo/blob/v1.15.0/CHANGELOG.md">CHANGELOG.md</a></p>
<h2>What's Changed</h2>
<ul>
<li>docs: 同步 PR 94-98 的文档漂移 by <a class="user-mention" href="https://github.com/BanShan-Alec">@BanShan-Alec</a> in <a class="issue-link" href="https://github.com/test-owner/test-repo/pull/100">#100</a></li>
<li>fix: 补齐 app-update.yml by <a class="user-mention" href="https://github.com/BanShan-Alec">@BanShan-Alec</a> in <a class="issue-link" href="https://github.com/test-owner/test-repo/pull/106">#106</a></li>
</ul>
<h2>Contributors</h2>
<ul><li><a href="https://github.com/BanShan-Alec">@BanShan-Alec</a></li></ul>`;

function emitAvailable(updater: AppUpdater, version: string, releaseNotes?: string): void {
  // 事件载荷按 update-available 的真实形状注入；AppUpdater 的 emit 重载要求完整 UpdateInfo
  (updater as unknown as EventEmitter).emit('update-available', {
    version,
    releaseDate: '2026-12-01',
    releaseNotes,
  });
}

function createService(updater: AppUpdater, overrides: UpdaterServiceDeps = {}): UpdaterService {
  return new UpdaterService({
    updater,
    repository: TEST_REPOSITORY,
    ...overrides,
  });
}

function createMockUpdater(overrides?: {
  checkForUpdates?: () => Promise<unknown>;
  // 传入 token 以便模拟「取消后 reject」的真实 electron-updater 行为
  downloadUpdate?: (token?: unknown) => Promise<unknown>;
}): AppUpdater {
  const emitter = new EventEmitter();
  return Object.assign(emitter, {
    checkForUpdates: overrides?.checkForUpdates ?? vi.fn().mockResolvedValue(null),
    downloadUpdate: overrides?.downloadUpdate ?? vi.fn().mockResolvedValue([]),
    setFeedURL: vi.fn(),
  }) as unknown as AppUpdater;
}

describe('UpdaterService error classification through public API', () => {
  it('adopts the code of a tagged AppError on check failure', async () => {
    const timeout = new AppError(
      '检查更新请求超时（15 秒），请检查网络连接后重试',
      ErrorCode.UPDATER_NETWORK_ERROR,
    );
    const mockUpdater = createMockUpdater({
      checkForUpdates: vi.fn().mockRejectedValue(timeout),
    });

    const service = createService(mockUpdater);

    await expect(service.check('window-manual')).rejects.toSatisfy((err) => {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).code).toBe(ErrorCode.UPDATER_NETWORK_ERROR);
      return true;
    });

    const snapshot = service.getSnapshot();
    expect(snapshot.state).toBe('error');
    expect(snapshot.code).toBe(ErrorCode.UPDATER_NETWORK_ERROR);
  });

  it('classifies electron-updater network failures by net::ERR_ prefix', async () => {
    const netErr = new Error('Error: net::ERR_CONNECTION_TIMED_OUT');
    const mockUpdater = createMockUpdater({
      checkForUpdates: vi.fn().mockRejectedValue(netErr),
    });

    const service = createService(mockUpdater);

    await expect(service.check('window-manual')).rejects.toSatisfy((err) => {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).code).toBe(ErrorCode.UPDATER_NETWORK_ERROR);
      return true;
    });

    const snapshot = service.getSnapshot();
    expect(snapshot.state).toBe('error');
    expect(snapshot.code).toBe(ErrorCode.UPDATER_NETWORK_ERROR);
  });

  it('falls back to UPDATER_CHECK_FAILED for unclassified check errors', async () => {
    const unclassified = new Error('ENOENT: no such file');
    const mockUpdater = createMockUpdater({
      checkForUpdates: vi.fn().mockRejectedValue(unclassified),
    });

    const service = createService(mockUpdater);

    await expect(service.check('window-manual')).rejects.toSatisfy((err) => {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).code).toBe(ErrorCode.UPDATER_CHECK_FAILED);
      return true;
    });

    const snapshot = service.getSnapshot();
    expect(snapshot.state).toBe('error');
    expect(snapshot.code).toBe(ErrorCode.UPDATER_CHECK_FAILED);
  });

  it('handles non-Error throwables via fallback code', async () => {
    const mockUpdater = createMockUpdater({
      checkForUpdates: vi.fn().mockRejectedValue('raw string failure'),
    });

    const service = createService(mockUpdater);

    await expect(service.check('window-manual')).rejects.toSatisfy((err) => {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).code).toBe(ErrorCode.UPDATER_CHECK_FAILED);
      return true;
    });

    const snapshot = service.getSnapshot();
    expect(snapshot.state).toBe('error');
    expect(snapshot.code).toBe(ErrorCode.UPDATER_CHECK_FAILED);
  });

  it('classifies download failures through download() interface', async () => {
    const downloadErr = new Error('sha256 checksum mismatch');
    const mockUpdater = createMockUpdater({
      downloadUpdate: vi.fn().mockRejectedValue(downloadErr),
    });

    const service = createService(mockUpdater);
    service.mockEmit({ type: 'available', version: '2.0.0' });

    await expect(service.download()).rejects.toSatisfy((err) => {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).code).toBe(ErrorCode.UPDATER_DOWNLOAD_FAILED);
      return true;
    });

    const snapshot = service.getSnapshot();
    expect(snapshot.state).toBe('error');
    expect(snapshot.code).toBe(ErrorCode.UPDATER_DOWNLOAD_FAILED);
  });
});

describe('UpdaterService publish feed resolution', () => {
  const repository = {
    owner: 'BanShan-Alec',
    repo: 'Snapword',
  };

  it('falls back to bundled repository feed when packaged build ships without app-update.yml', () => {
    const mockUpdater = createMockUpdater();

    new UpdaterService({
      updater: mockUpdater,
      isPackaged: () => true,
      hasAppUpdateConfig: () => false,
      repository,
    });

    expect(mockUpdater.setFeedURL).toHaveBeenCalledWith({
      provider: 'github',
      ...repository,
    });
  });

  it('keeps app-update.yml publish config when the packaged build ships the file', () => {
    const mockUpdater = createMockUpdater();

    new UpdaterService({
      updater: mockUpdater,
      isPackaged: () => true,
      hasAppUpdateConfig: () => true,
      repository,
    });

    expect(mockUpdater.setFeedURL).not.toHaveBeenCalled();
  });

  it('runs the check through the fallback feed instead of failing on a missing app-update.yml', async () => {
    const checkForUpdates = vi.fn().mockResolvedValue(null);
    const service = createService(createMockUpdater({ checkForUpdates }), {
      isPackaged: () => true,
      hasAppUpdateConfig: () => false,
    });

    await service.check('window-manual');

    expect(checkForUpdates).toHaveBeenCalledTimes(1);
  });

  it('rejects with UPDATER_NOT_CONFIGURED when both app-update.yml and repository.url are missing', async () => {
    const checkForUpdates = vi.fn().mockResolvedValue(null);
    const service = new UpdaterService({
      updater: createMockUpdater({ checkForUpdates }),
      isPackaged: () => true,
      hasAppUpdateConfig: () => false,
      repository: { owner: '', repo: '' },
    });

    await expect(service.check('window-manual')).rejects.toSatisfy((err) => {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).code).toBe(ErrorCode.UPDATER_NOT_CONFIGURED);
      return true;
    });

    expect(checkForUpdates).not.toHaveBeenCalled();
    const snapshot = service.getSnapshot();
    expect(snapshot.state).toBe('error');
    expect(snapshot.code).toBe(ErrorCode.UPDATER_NOT_CONFIGURED);
  });
});

describe('UpdaterService snapshot contract and cancelled state machine', () => {
  it('injects currentVersion into every snapshot returned by getSnapshot()', () => {
    const service = createService(createMockUpdater());

    const snapshot = service.getSnapshot();

    expect(snapshot.currentVersion).toBe('1.14.0');
  });

  it('transitions downloading to cancelled on cancel() and keeps version metadata', async () => {
    const service = createService(createMockUpdater());
    service.mockEmit({ type: 'available', version: '2.0.0' });
    service.mockEmit({ type: 'progress', percent: 40 });

    await service.cancel();

    const snapshot = service.getSnapshot();
    expect(snapshot.state).toBe('cancelled');
    expect(snapshot.version).toBe('2.0.0');
    expect(snapshot.progress).toBeNull();
    expect(snapshot.error).toBeNull();
    expect(snapshot.code).toBeNull();
  });

  it('mockEmit cancelled keeps current mock metadata', () => {
    const service = createService(createMockUpdater());
    service.mockEmit({
      type: 'available',
      version: '2.0.0',
      changelog: MOCK_CHANGELOG,
    });
    service.mockEmit({ type: 'progress', percent: 60 });

    service.mockEmit({ type: 'cancelled' });

    const snapshot = service.getSnapshot();
    expect(snapshot.state).toBe('cancelled');
    expect(snapshot.version).toBe('2.0.0');
    expect(snapshot.changelog?.sections[0].items).toEqual(['笔记']);
    expect(snapshot.progress).toBeNull();
  });

  it('cancel() 期间 downloadUpdate 的 reject 不得把 cancelled 覆盖成 error', async () => {
    // 复刻 electron-updater：token 取消后 downloadUpdate 才 reject，
    // 此时 cancel() 已把实例字段置空，catch 若读字段就会误判为下载失败
    const mockUpdater = createMockUpdater({
      downloadUpdate: (token) =>
        new Promise((_resolve, reject) => {
          const tick = () => {
            if ((token as { cancelled?: boolean } | undefined)?.cancelled) {
              reject(new Error('Cancelled'));
              return;
            }
            setTimeout(tick, 5);
          };
          tick();
        }),
    });

    const service = createService(mockUpdater);
    service.mockEmit({ type: 'available', version: '2.0.0' });

    const pending = service.download();
    await new Promise((resolve) => setTimeout(resolve, 20));
    await service.cancel();
    await pending;

    const snapshot = service.getSnapshot();
    expect(snapshot.state).toBe('cancelled');
    expect(snapshot.version).toBe('2.0.0');
    expect(snapshot.error).toBeNull();
  });

  it('allows re-download from cancelled state', async () => {
    const service = createService(createMockUpdater());
    service.mockEmit({ type: 'available', version: '2.0.0' });
    service.mockEmit({ type: 'progress', percent: 30 });
    service.mockEmit({ type: 'cancelled' });

    const snapshot = await service.download();

    expect(snapshot.state).toBe('downloading');
  });
});

describe('Changelog 归一化：CHANGELOG.md 主源 + release notes 回落', () => {
  it('按版本切片并分级：用户关心的变更进 primary，工程噪音进 secondary', async () => {
    const updater = createMockUpdater();
    const service = createService(updater, {
      fetchChangelog: vi.fn().mockResolvedValue(changelogSample()),
    });

    emitAvailable(updater, '1.15.0');
    await vi.waitFor(() => expect(service.getSnapshot().changelog).toBeTruthy());

    const changelog = service.getSnapshot().changelog;
    const primary = changelog?.sections.filter((section) => section.tier === 'primary') ?? [];
    const secondary = changelog?.sections.filter((section) => section.tier === 'secondary') ?? [];

    expect(primary.map((section) => section.title)).toEqual(['🚀 新增特性', '🩹 缺陷修复']);
    expect(primary[0].items).toEqual([
      '**settings:** 支持开机自启 ([#104](https://example.com/pull/104))',
      '**updater:** 更新窗口还原布局 ([#108](https://example.com/pull/108))',
    ]);
    expect(secondary.map((section) => section.title)).toEqual(['💅 代码重构', '📖 文档更新']);
    expect(changelog?.hiddenCount).toBe(2);
    expect(changelog?.truncatedCount).toBe(0);
    expect(changelog?.fullLogUrl).toBe(
      'https://github.com/test-owner/test-repo/blob/v1.15.0/CHANGELOG.md',
    );

    // 其他版本、compare 行与 Contributors 不得泄漏
    const serialized = JSON.stringify(changelog);
    expect(serialized).not.toContain('旧版本才会出现的条目');
    expect(serialized).not.toContain('Contributors');
    expect(serialized).not.toContain('compare changes');
  });

  it('同名小节合并（历史版本里同一标题会重复出现）', async () => {
    const sample = `## v1.15.0

### 🚀 新增特性

- 第一条

### 🚀 新增特性 (Features)

- 第二条
`;
    const updater = createMockUpdater();
    const service = createService(updater, {
      fetchChangelog: vi.fn().mockResolvedValue(sample),
    });

    emitAvailable(updater, '1.15.0');
    await vi.waitFor(() => expect(service.getSnapshot().changelog).toBeTruthy());

    const sections = service.getSnapshot().changelog?.sections ?? [];
    expect(sections).toHaveLength(1);
    expect(sections[0].title).toBe('🚀 新增特性');
    expect(sections[0].items).toEqual(['第一条', '第二条']);
  });

  it('primary 超出上限时截断并记录 truncatedCount', async () => {
    const items = Array.from({ length: 24 }, (_, index) => `- 条目 ${index + 1}`).join('\n');
    const sample = `## v1.15.0

### 🚀 新增特性

${items}
`;
    const updater = createMockUpdater();
    const service = createService(updater, {
      fetchChangelog: vi.fn().mockResolvedValue(sample),
    });

    emitAvailable(updater, '1.15.0');
    await vi.waitFor(() => expect(service.getSnapshot().changelog).toBeTruthy());

    const changelog = service.getSnapshot().changelog;
    expect(changelog?.sections[0].items).toHaveLength(20);
    expect(changelog?.truncatedCount).toBe(4);
  });

  it('纯文档版本：primary 为空时整体提级，不出现空日志', async () => {
    const sample = `## v1.15.0

### 📖 文档更新

- 只改文档
`;
    const updater = createMockUpdater();
    const service = createService(updater, {
      fetchChangelog: vi.fn().mockResolvedValue(sample),
    });

    emitAvailable(updater, '1.15.0');
    await vi.waitFor(() => expect(service.getSnapshot().changelog).toBeTruthy());

    const changelog = service.getSnapshot().changelog;
    expect(changelog?.sections[0].tier).toBe('primary');
    expect(changelog?.hiddenCount).toBe(0);
  });

  it('CHANGELOG.md 不可用时回落 release notes，并剔除作者提及与样板段', async () => {
    const updater = createMockUpdater();
    const service = createService(updater, {
      fetchChangelog: vi.fn().mockResolvedValue(null),
    });

    emitAvailable(updater, '1.15.0', ATOM_NOTES);
    await vi.waitFor(() => expect(service.getSnapshot().changelog).toBeTruthy());

    const changelog = service.getSnapshot().changelog;
    const primary = changelog?.sections.filter((section) => section.tier === 'primary') ?? [];
    const secondary = changelog?.sections.filter((section) => section.tier === 'secondary') ?? [];

    expect(primary).toHaveLength(1);
    expect(primary[0].title).toBe('');
    expect(primary[0].items).toEqual([
      'fix: 补齐 app-update.yml [#106](https://github.com/test-owner/test-repo/pull/106)',
    ]);
    // docs:/chore:/ci: 这类 PR 标题对用户无信息量，不得占用 primary 预算
    expect(secondary[0].items).toEqual([
      'docs: 同步 PR 94-98 的文档漂移 [#100](https://github.com/test-owner/test-repo/pull/100)',
    ]);
    expect(changelog?.hiddenCount).toBe(1);
    expect(JSON.stringify(changelog)).not.toContain('@BanShan-Alec');
  });

  it('release notes 中的实体化标签不会以尖括号形态存活', async () => {
    const updater = createMockUpdater();
    const service = createService(updater, { fetchChangelog: vi.fn().mockResolvedValue(null) });

    emitAvailable(
      updater,
      '1.15.0',
      "<p>标题 &lt;script&gt;alert(1)&lt;/script&gt; 尾巴</p><h2>What's Changed</h2><ul><li>fix: 修复渲染</li></ul>",
    );
    await vi.waitFor(() => expect(service.getSnapshot().changelog).toBeTruthy());

    const serialized = JSON.stringify(service.getSnapshot().changelog);
    expect(serialized).not.toContain('<');
    expect(service.getSnapshot().changelog?.sections[0].items).toEqual(['fix: 修复渲染']);
  });

  it('release notes 中的嵌套标签残片不会重组出完整标签', async () => {
    const updater = createMockUpdater();
    const service = createService(updater, { fetchChangelog: vi.fn().mockResolvedValue(null) });

    emitAvailable(
      updater,
      '1.15.0',
      "<p>头 <scr<script>ipt>alert(1)</scr</script>ipt> 尾</p><h2>What's Changed</h2><ul><li>fix: 修复渲染</li></ul>",
    );
    await vi.waitFor(() => expect(service.getSnapshot().changelog).toBeTruthy());

    const serialized = JSON.stringify(service.getSnapshot().changelog);
    expect(serialized).not.toContain('<');
    expect(serialized).not.toContain('>alert');
    expect(service.getSnapshot().changelog?.sections[0].items).toEqual(['fix: 修复渲染']);
  });

  it('Keep a Changelog 惯例标题（## [1.15.0] - 日期 / ## 1.15.0 (日期)）也能命中版本小节', async () => {
    const markdown = `# Changelog

## [1.15.0] - 2026-01-01

### 🚀 新增特性 (Features)

- **settings:** KAC 标题适配 ([#104](https://example.com/pull/104))

## [1.14.0] - 2025-12-01

### 🩹 缺陷修复 (Bug Fixes)

- 旧版本条目不应被抓到
`;
    const updater = createMockUpdater();
    const service = createService(updater, {
      fetchChangelog: vi.fn().mockResolvedValue(markdown),
    });

    emitAvailable(updater, '1.15.0');
    await vi.waitFor(() => expect(service.getSnapshot().changelog).toBeTruthy());

    const items = service.getSnapshot().changelog?.sections.flatMap((s) => s.items) ?? [];
    expect(items).toContain('**settings:** KAC 标题适配 ([#104](https://example.com/pull/104))');
    expect(items.some((item) => item.includes('旧版本条目'))).toBe(false);
  });

  it('有序列表条目被归一化保留，不再整行丢弃', async () => {
    const markdown = `## 1.15.0

### 🩹 缺陷修复 (Bug Fixes)

1. 修复有序列表条目丢失
2) 兼容另一种有序语法
`;
    const updater = createMockUpdater();
    const service = createService(updater, {
      fetchChangelog: vi.fn().mockResolvedValue(markdown),
    });

    emitAvailable(updater, '1.15.0');
    await vi.waitFor(() => expect(service.getSnapshot().changelog).toBeTruthy());

    expect(service.getSnapshot().changelog?.sections[0].items).toEqual([
      '修复有序列表条目丢失',
      '兼容另一种有序语法',
    ]);
  });

  it('常用字符实体与数字实体被解码，且不二次展开', async () => {
    const updater = createMockUpdater();
    const service = createService(updater, { fetchChangelog: vi.fn().mockResolvedValue(null) });

    emitAvailable(
      updater,
      '1.15.0',
      "<p>引导段</p><h2>What's Changed</h2><ul><li>fix: &copy; 2026 &mdash; &#8212; &amp;lt;b&amp;gt;</li></ul>",
    );
    await vi.waitFor(() => expect(service.getSnapshot().changelog).toBeTruthy());

    const serialized = JSON.stringify(service.getSnapshot().changelog);
    expect(serialized).toContain('fix: © 2026 — — &lt;b&gt;');
    // &amp;lt; 单遍解码后是字面 &lt; 文本，不应再展开成 < 被剝掉
    expect(serialized).not.toContain('<b>');
  });

  it('抓取期间状态离开 available/cancelled 则丢弃，避免注入下载/检查界面', async () => {
    const pending: Array<{ resolve: (text: string | null) => void }> = [];
    const fetchChangelog = vi.fn(
      () =>
        new Promise<string | null>((resolve) => {
          pending.push({ resolve });
        }),
    );
    const updater = createMockUpdater();
    const service = createService(updater, { fetchChangelog });

    emitAvailable(updater, '1.15.0');
    await vi.waitFor(() => expect(pending).toHaveLength(1));
    // 版本未变、但用户重新点了检查：state 离开 available
    await service.check('window-manual');

    pending[0].resolve(changelogSample('1.15.0'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(service.getSnapshot().changelog).toBeNull();
  });

  it('默认实现：tag 无 v 前缀时按无前缀重试，fullLogUrl 同步切换', async () => {
    const netFetch = vi.mocked(net.fetch);
    netFetch.mockImplementation(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('/v1.15.0/')) {
        return { ok: false, status: 404 } as unknown as Response;
      }
      return {
        ok: true,
        status: 200,
        text: () => Promise.resolve(changelogSample()),
      } as unknown as Response;
    });

    const updater = createMockUpdater();
    const service = createService(updater);

    emitAvailable(updater, '1.15.0');
    await vi.waitFor(() => expect(service.getSnapshot().changelog).toBeTruthy());

    expect(netFetch).toHaveBeenCalledWith(
      'https://raw.githubusercontent.com/test-owner/test-repo/v1.15.0/CHANGELOG.md',
      expect.objectContaining({ signal: expect.anything() }),
    );
    expect(netFetch).toHaveBeenCalledWith(
      'https://raw.githubusercontent.com/test-owner/test-repo/1.15.0/CHANGELOG.md',
      expect.objectContaining({ signal: expect.anything() }),
    );
    expect(service.getSnapshot().changelog?.fullLogUrl).toBe(
      'https://github.com/test-owner/test-repo/blob/1.15.0/CHANGELOG.md',
    );
  });

  it('两源都不可用时 changelog 保持 undefined，交给渲染端兜底文案', async () => {
    const updater = createMockUpdater();
    const service = createService(updater, {
      fetchChangelog: vi.fn().mockResolvedValue(null),
    });

    emitAvailable(updater, '1.15.0');
    await new Promise((resolve) => setTimeout(resolve, 20));

    const snapshot = service.getSnapshot();
    expect(snapshot.state).toBe('available');
    expect(snapshot.changelog).toBeUndefined();
  });

  it('抓取结果返回时版本已变则丢弃，避免串版本', async () => {
    const pending: Array<{
      version: string;
      resolve: (text: string | null) => void;
    }> = [];
    const fetchChangelog = vi.fn(
      (version: string) =>
        new Promise<string | null>((resolve) => {
          pending.push({ version, resolve });
        }),
    );
    const updater = createMockUpdater();
    const service = createService(updater, { fetchChangelog });

    emitAvailable(updater, '1.15.0');
    await vi.waitFor(() => expect(pending).toHaveLength(1));
    emitAvailable(updater, '1.16.0');
    await vi.waitFor(() => expect(pending).toHaveLength(2));

    pending[0].resolve(changelogSample('1.15.0'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(service.getSnapshot().changelog).toBeNull();

    pending[1].resolve(changelogSample('1.16.0'));
    await vi.waitFor(() => expect(service.getSnapshot().changelog?.version).toBe('1.16.0'));
  });

  it('默认实现：net.fetch 404 时回落 release notes', async () => {
    const netFetch = vi.mocked(net.fetch);
    netFetch.mockResolvedValue({ ok: false, status: 404 } as unknown as Response);

    const updater = createMockUpdater();
    const service = createService(updater);

    emitAvailable(updater, '1.15.0', ATOM_NOTES);
    await vi.waitFor(() => expect(service.getSnapshot().changelog).toBeTruthy());

    expect(netFetch).toHaveBeenCalledWith(
      'https://raw.githubusercontent.com/test-owner/test-repo/v1.15.0/CHANGELOG.md',
      expect.objectContaining({ signal: expect.anything() }),
    );
    expect(service.getSnapshot().changelog?.sections[0].tier).toBe('primary');
  });

  it('默认实现：net.fetch 抛错时回落 release notes，不阻断状态机', async () => {
    const netFetch = vi.mocked(net.fetch);
    netFetch.mockRejectedValue(new Error('net::ERR_NAME_NOT_RESOLVED'));

    const updater = createMockUpdater();
    const service = createService(updater);

    emitAvailable(updater, '1.15.0', ATOM_NOTES);
    await vi.waitFor(() => expect(service.getSnapshot().changelog).toBeTruthy());

    expect(service.getSnapshot().state).toBe('available');
    expect(service.getSnapshot().changelog?.sections.length).toBeGreaterThan(0);
  });
});

describe('内嵌 changelog 优先路径：release 正文 HTML 注释直达', () => {
  it('正文含内嵌注释时同步写入快照且不发 changelog: null，版本以事件为准', () => {
    const embedded = encodeEmbeddedChangelog({
      ...MOCK_CHANGELOG,
      version: '9.9.9',
      sections: [{ title: '🚀 新增特性', tier: 'primary', items: ['内嵌条目'] }],
    });
    const fetchChangelog = vi.fn().mockResolvedValue(changelogSample());
    const updater = createMockUpdater();
    const service = createService(updater, { fetchChangelog });

    emitAvailable(updater, '1.15.0', `📖 导航行\n${embedded}\n## What's Changed`);

    // 同步直达：无需等待后台异步补发即可直接读取完整 changelog
    expect(fetchChangelog).not.toHaveBeenCalled();
    expect(service.getSnapshot().changelog?.sections[0].items).toEqual(['内嵌条目']);
    // 版本字段以 update-available 事件为准，不信任正文载荷中的 9.9.9
    expect(service.getSnapshot().changelog?.version).toBe('1.15.0');
  });

  it('数组形态 releaseNotes（旧版 electron-updater）也能同步提取内嵌注释', () => {
    const embedded = encodeEmbeddedChangelog({
      ...MOCK_CHANGELOG,
      version: '9.9.9',
      sections: [{ title: '🚀 新增特性', tier: 'primary', items: ['数组载荷条目'] }],
    });
    const fetchChangelog = vi.fn().mockResolvedValue(null);
    const updater = createMockUpdater();
    const service = createService(updater, { fetchChangelog });

    (updater as unknown as EventEmitter).emit('update-available', {
      version: '1.15.0',
      releaseDate: '2026-12-01',
      releaseNotes: [{ note: `📖 导航行\n${embedded}` }],
    });

    expect(fetchChangelog).not.toHaveBeenCalled();
    expect(service.getSnapshot().changelog?.sections[0].items).toEqual(['数组载荷条目']);
    expect(service.getSnapshot().changelog?.version).toBe('1.15.0');
  });

  it('同步命中内嵌 changelog 时仍消费并清空当次 pendingTraceId，不漏给下一轮事件', async () => {
    const embedded = encodeEmbeddedChangelog({
      ...MOCK_CHANGELOG,
      version: '1.15.0',
      sections: [{ title: '🚀 新增特性', tier: 'primary', items: ['内嵌条目'] }],
    });
    const fetchChangelog = vi.fn().mockResolvedValue(null);
    const updater = createMockUpdater();
    const service = createService(updater, {
      fetchChangelog,
      isPackaged: () => true,
      hasAppUpdateConfig: () => false,
    });

    await getTracer().startActiveSpan('ipc.receive:updater.check', undefined, async () => {
      await service.check('window-manual');
    });
    emitAvailable(updater, '1.15.0', embedded);
    expect(fetchChangelog).not.toHaveBeenCalled();

    // 后续事件走回退抓取链时，不得捡到上一次已被内嵌路径消费掉的 traceId
    emitAvailable(updater, '1.16.0');
    await vi.waitFor(() => expect(fetchChangelog).toHaveBeenCalledTimes(1));
    expect(fetchChangelog.mock.calls[0][1]).toBeUndefined();
  });

  it('内嵌注释载荷损坏时回落既有抓取链', async () => {
    const fetchChangelog = vi.fn().mockResolvedValue(changelogSample());
    const updater = createMockUpdater();
    const service = createService(updater, { fetchChangelog });

    emitAvailable(updater, '1.15.0', '<!--app-changelog:!!!损坏载荷!!!-->');
    await vi.waitFor(() => expect(service.getSnapshot().changelog).toBeTruthy());

    expect(fetchChangelog).toHaveBeenCalled();
    expect(service.getSnapshot().changelog?.sections[0].items).toContain(
      '**settings:** 支持开机自启 ([#104](https://example.com/pull/104))',
    );
  });
});

describe('检查来源显式声明：X-Trace-Id 只随窗口来源透传到 CHANGELOG 抓取', () => {
  const REACH_CHECK = {
    isPackaged: () => true,
    hasAppUpdateConfig: () => false,
  };

  /**
   * 窗口来源的语境：渲染端 callIpc(IPC_CHANNELS.UPDATER_CHECK) 经 handleTraced 建立的 span
   * 在本次 await 链内是 active context，check() 从这里取 traceId。
   */
  async function checkInsideSpan(
    service: UpdaterService,
    source: UpdaterCheckSource = 'window-manual',
  ): Promise<string> {
    let traceId = '';
    await getTracer().startActiveSpan('ipc.receive:updater.check', undefined, async () => {
      traceId = getTracer().getActiveContext()?.traceId ?? '';
      await service.check(source);
    });
    return traceId;
  }

  it('窗口手动检查把当次 traceId 带到 update-available 之后的抓取', async () => {
    const fetchChangelog = vi.fn().mockResolvedValue(null);
    const updater = createMockUpdater();
    const service = createService(updater, { fetchChangelog, ...REACH_CHECK });

    const traceId = await checkInsideSpan(service, 'window-manual');
    expect(traceId).toMatch(/^[0-9a-f]{32}$/);

    emitAvailable(updater, '1.15.0');
    await vi.waitFor(() => expect(fetchChangelog).toHaveBeenCalled());

    // 事件在 check() 退栈之后才到，traceId 靠 service 存一手才没丢
    expect(fetchChangelog.mock.calls[0][1]).toBe(traceId);
  });

  it('窗口自动检查（开窗即查）同样属于窗口来源，照样带 traceId', async () => {
    const fetchChangelog = vi.fn().mockResolvedValue(null);
    const updater = createMockUpdater();
    const service = createService(updater, { fetchChangelog, ...REACH_CHECK });

    const traceId = await checkInsideSpan(service, 'window-auto');
    emitAvailable(updater, '1.15.0');
    await vi.waitFor(() => expect(fetchChangelog).toHaveBeenCalled());

    expect(fetchChangelog.mock.calls[0][1]).toBe(traceId);
  });

  it('托盘来源即便嵌在 IPC span 内也不带 traceId——判据是来源，不是上下文', async () => {
    const fetchChangelog = vi.fn().mockResolvedValue(null);
    const updater = createMockUpdater();
    const service = createService(updater, { fetchChangelog, ...REACH_CHECK });

    // 刻意让托盘那次检查也跑在 active context 里：来源一旦显式声明，上下文不再能左右结果
    const traceId = await checkInsideSpan(service, 'tray');
    expect(traceId).toMatch(/^[0-9a-f]{32}$/);

    emitAvailable(updater, '1.15.0');
    await vi.waitFor(() => expect(fetchChangelog).toHaveBeenCalled());

    expect(fetchChangelog.mock.calls[0][1]).toBeUndefined();
  });

  it('traceId 单次消费：下一次事件不会复用上一次检查的值', async () => {
    const fetchChangelog = vi.fn().mockResolvedValue(null);
    const updater = createMockUpdater();
    const service = createService(updater, { fetchChangelog, ...REACH_CHECK });

    await checkInsideSpan(service);
    emitAvailable(updater, '1.15.0');
    await vi.waitFor(() => expect(fetchChangelog).toHaveBeenCalledTimes(1));

    // 第二轮：窗口来源之外的检查把残留清掉，事件拿不到旧值
    await service.check('tray');
    emitAvailable(updater, '1.16.0');
    await vi.waitFor(() => expect(fetchChangelog).toHaveBeenCalledTimes(2));

    expect(fetchChangelog.mock.calls[1][1]).toBeUndefined();
  });

  it('静默检查清掉残留：上次窗口检查没等到 update-available 也不得漏给下一次事件', async () => {
    const fetchChangelog = vi.fn().mockResolvedValue(null);
    const updater = createMockUpdater({
      checkForUpdates: vi.fn().mockRejectedValue(new Error('net::ERR_INTERNET_DISCONNECTED')),
    });
    const service = createService(updater, { fetchChangelog, ...REACH_CHECK });

    // 窗口检查以失败收场：它已经把 traceId 存好，但 update-available 永不到来，值悬在 service 里
    await expect(checkInsideSpan(service)).rejects.toBeInstanceOf(AppError);

    await service.checkSilently();

    emitAvailable(updater, '1.15.0');
    await vi.waitFor(() => expect(fetchChangelog).toHaveBeenCalled());

    expect(fetchChangelog.mock.calls[0][1]).toBeUndefined();
  });

  it('被拒的检查不得顶替在跑那次检查的 traceId（守卫先于落值）', async () => {
    const fetchChangelog = vi.fn().mockResolvedValue(null);
    let release!: () => void;
    const inflight = new Promise<void>((resolve) => {
      release = resolve;
    });
    const updater = createMockUpdater({ checkForUpdates: vi.fn(() => inflight) });
    const service = createService(updater, { fetchChangelog, ...REACH_CHECK });

    // 窗口手动检查卡在 checking：入口已把这次 traceId 存好
    let firstTraceId = '';
    let firstCheck: Promise<unknown> = Promise.resolve();
    getTracer().startActiveSpan('ipc.receive:updater.check', undefined, () => {
      firstTraceId = getTracer().getActiveContext()?.traceId ?? '';
      firstCheck = service.check('window-manual');
      return firstCheck;
    });

    // 检查还没完就又触发：托盘、重复点按、启动静默检查。三者都不许动在跑那次的链路
    for (const rejected of ['tray', 'window-manual'] as const) {
      await expect(service.check(rejected)).rejects.toSatisfy((err) => {
        expect((err as AppError).code).toBe(ErrorCode.UPDATER_ALREADY_RUNNING);
        return true;
      });
    }
    await service.checkSilently();

    release();
    await firstCheck;
    emitAvailable(updater, '1.15.0');
    await vi.waitFor(() => expect(fetchChangelog).toHaveBeenCalled());

    expect(fetchChangelog.mock.calls[0][1]).toBe(firstTraceId);
  });

  it('X-Trace-Id 真的落进 net.fetch 的请求头，非窗口来源下请求头为空', async () => {
    const fetchMock = vi.mocked(net.fetch as unknown as (...args: unknown[]) => Promise<unknown>);
    const response = { ok: true, text: async () => changelogSample() };

    // ① 窗口来源：头里是那次的 traceId
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(response);
    const manualUpdater = createMockUpdater();
    const manualService = createService(manualUpdater, REACH_CHECK);

    const traceId = await checkInsideSpan(manualService);
    emitAvailable(manualUpdater, '1.15.0');
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const [url, manualInit] = fetchMock.mock.calls[0] as [string, { headers: unknown }];
    expect(url).toBe('https://raw.githubusercontent.com/test-owner/test-repo/v1.15.0/CHANGELOG.md');
    expect(manualInit.headers).toEqual({ 'X-Trace-Id': traceId });

    // ② 托盘来源（即便有上下文）：请求头是空对象，不是带空值的头
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(response);
    const silentUpdater = createMockUpdater();
    const silentService = createService(silentUpdater, REACH_CHECK);

    await checkInsideSpan(silentService, 'tray');
    emitAvailable(silentUpdater, '1.15.0');
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const [, silentInit] = fetchMock.mock.calls[0] as [string, { headers: unknown }];
    expect(silentInit.headers).toEqual({});
  });
});
