import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

function readSource(relativePath: string): string {
  return readFileSync(fileURLToPath(new URL(`../../src/${relativePath}`, import.meta.url)), 'utf8');
}

const homeEntrySource = readSource('entries/home/index.tsx');
const updaterEntrySource = readSource('entries/updater/index.tsx');
const updaterFeatureSource = readSource('features/updater/index.tsx');
const statusSectionSource = readSource('features/updater/components/StatusSection/index.tsx');
const stageFooterSource = readSource('features/updater/components/StageFooter/index.tsx');
const preloadedSource = readSource('locales/preloaded-messages.ts');

describe('首帧语言入口挂载前激活契约', () => {
  it('updater 入口静态内联语言包并在 createRoot render 前同步激活', () => {
    expect(preloadedSource).toContain("from './en-US/messages.po'");
    expect(preloadedSource).toContain("from './zh-CN/messages.po'");
    expect(preloadedSource).toContain('白名单');

    const activateIndex = updaterEntrySource.indexOf(
      'activateStartupLocaleSync(PRELOADED_MESSAGES)',
    );
    const renderIndex = updaterEntrySource.indexOf('createRoot(');
    expect(activateIndex).toBeGreaterThan(0);
    expect(renderIndex).toBeGreaterThan(activateIndex);
  });

  it('home 入口在 React createRoot 挂载前 await 动态语言包预激活（失败安全兜底后仍挂载）', () => {
    const activateIndex = homeEntrySource.indexOf('await activateStartupLocaleSafely()');
    const renderIndex = homeEntrySource.indexOf('createRoot(');
    expect(activateIndex).toBeGreaterThan(0);
    expect(renderIndex).toBeGreaterThan(activateIndex);
  });

  it('保留本地纸感 UpdaterFeature / StatusSection / StageFooter 结构，不带入 #156 骨架分支', () => {
    expect(updaterFeatureSource).not.toContain('Skeleton');
    expect(updaterFeatureSource).toContain('<StatusSection snapshot={snapshot} />');
    expect(updaterFeatureSource).toContain('<StageFooter');
    expect(statusSectionSource).toContain('showsCompactStatus(snapshot)');
    expect(stageFooterSource.length).toBeGreaterThan(0);
  });
});
