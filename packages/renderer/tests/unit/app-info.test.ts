import type { AppDisplayInfo } from '@app/shared/types/env';
import { describe, expect, it } from 'vitest';
import { resolveAppInfo } from '../../src/lib/app-info';

const DISPLAY_FIXTURE: AppDisplayInfo = {
  name: 'Snapword',
  author: 'BanShan-Alec',
  authorUrl: 'https://github.com/BanShan-Alec',
  license: 'MIT',
  repositoryUrl: 'https://github.com/BanShan-Alec/Snapword',
};

describe('resolveAppInfo（从 AppRuntimeEnv.appInfo 解析应用身份信息）', () => {
  it('直接消费运行时快照 appInfo 并派生仓库子路径，不读取编译期全局', () => {
    const info = resolveAppInfo(DISPLAY_FIXTURE);

    expect(info).toEqual({
      ...DISPLAY_FIXTURE,
      releasesUrl: 'https://github.com/BanShan-Alec/Snapword/releases',
      issuesUrl: 'https://github.com/BanShan-Alec/Snapword/issues',
    });
  });

  it('appInfo 缺失（preload 解包失败 / 旧产物）时返回安全兜底且不拼死链', () => {
    const fallback = resolveAppInfo(undefined);

    expect(fallback.name).toBe('Snapword');
    expect(fallback.repositoryUrl).toBe('');
    expect(fallback.releasesUrl).toBe('');
    expect(fallback.issuesUrl).toBe('');
  });
});
