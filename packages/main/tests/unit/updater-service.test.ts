import { EventEmitter } from 'node:events';
import { AppError } from '@app/main/errors/AppError';
import { UpdaterService, type UpdaterServiceDeps } from '@app/main/services/updater.service';
import { ErrorCode } from '@app/shared/constants/error-codes';
import { net } from 'electron';
import type { AppUpdater } from 'electron-updater';
import { describe, expect, it, vi } from 'vitest';

// electron 在 Vitest node 环境下不可用（导出为二进制路径字符串）：按外部协作方 mock。
// 本 PR 让快照出口注入 currentVersion（app.getVersion），取消分支还会读托盘偏好决定是否 app.quit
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

    await expect(service.check()).rejects.toSatisfy((err) => {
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

    await expect(service.check()).rejects.toSatisfy((err) => {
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

    await expect(service.check()).rejects.toSatisfy((err) => {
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

    await expect(service.check()).rejects.toSatisfy((err) => {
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

    await service.check();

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

    await expect(service.check()).rejects.toSatisfy((err) => {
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
    await service.check();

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
