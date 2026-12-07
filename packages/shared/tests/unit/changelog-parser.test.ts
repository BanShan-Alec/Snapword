import {
  assembleChangelog,
  buildReleaseChangelog,
  extractVersionSection,
  parseChangelogSections,
} from '@app/shared/utils/changelog-parser';
import { describe, expect, it } from 'vitest';

const changelogSample = () => `# Changelog

## v1.16.0

[compare changes](https://github.com/test-owner/test-repo/compare/v1.15.2...v1.16.0)

### 🚀 新增特性 (Features)

- **settings:** 支持开机自启 ([#104](https://example.com/pull/104))
- **updater:** 更新窗口还原布局 ([#108](https://example.com/pull/108))

### 🩹 缺陷修复 (Bug Fixes)

- **main:** 修复托盘菜单闪烁 ([#105](https://example.com/pull/105))

### 💅 代码重构 (Refactoring)

- 拆分渲染层状态模块

### 📖 文档更新

- docs: 同步 AGENTS 文档

### 🏡 Contributors

- BanShan-Alec

## v1.15.2

### 🩹 缺陷修复 (Bug Fixes)

- 旧版本才会出现的条目
`;

const FULL_LOG_URL = 'https://github.com/test-owner/test-repo/blob/v1.16.0/CHANGELOG.md';

describe('changelog-parser 共享解析与归一化', () => {
  it('按版本切片并分级：用户关心的变更进 primary，工程噪音进 secondary', () => {
    const changelog = buildReleaseChangelog({
      version: '1.16.0',
      markdown: changelogSample(),
      fullLogUrl: FULL_LOG_URL,
    });
    if (!changelog) throw new Error('应能命中版本小节');

    const primary = changelog.sections.filter((section) => section.tier === 'primary');
    const secondary = changelog.sections.filter((section) => section.tier === 'secondary');

    expect(primary.map((section) => section.title)).toEqual(['🚀 新增特性', '🩹 缺陷修复']);
    expect(primary[0].items).toEqual([
      '**settings:** 支持开机自启 ([#104](https://example.com/pull/104))',
      '**updater:** 更新窗口还原布局 ([#108](https://example.com/pull/108))',
    ]);
    expect(secondary.map((section) => section.title)).toEqual(['💅 代码重构', '📖 文档更新']);
    expect(changelog.hiddenCount).toBe(2);
    expect(changelog.truncatedCount).toBe(0);
    expect(changelog.fullLogUrl).toBe(FULL_LOG_URL);

    // 其他版本、compare 行与 Contributors 不得泄漏
    const serialized = JSON.stringify(changelog);
    expect(serialized).not.toContain('旧版本才会出现的条目');
    expect(serialized).not.toContain('Contributors');
    expect(serialized).not.toContain('compare changes');
  });

  it('同名小节合并（历史版本里同一标题会重复出现）', () => {
    const markdown = `## v1.16.0

### 🚀 新增特性

- 第一条

### 🚀 新增特性 (Features)

- 第二条
`;
    const changelog = buildReleaseChangelog({
      version: '1.16.0',
      markdown,
      fullLogUrl: '',
    });
    expect(changelog?.sections).toHaveLength(1);
    expect(changelog?.sections[0].title).toBe('🚀 新增特性');
    expect(changelog?.sections[0].items).toEqual(['第一条', '第二条']);
  });

  it('primary 超出上限时截断并记录 truncatedCount', () => {
    const items = Array.from({ length: 24 }, (_, index) => `- 条目 ${index + 1}`).join('\n');
    const markdown = `## v1.16.0\n\n### 🚀 新增特性\n\n${items}\n`;
    const changelog = buildReleaseChangelog({
      version: '1.16.0',
      markdown,
      fullLogUrl: '',
    });
    expect(changelog?.sections[0].items).toHaveLength(20);
    expect(changelog?.truncatedCount).toBe(4);
  });

  it('纯文档版本：primary 为空时整体提级，不出现空日志', () => {
    const markdown = `## v1.16.0\n\n### 📖 文档更新\n\n- 只改文档\n`;
    const changelog = buildReleaseChangelog({
      version: '1.16.0',
      markdown,
      fullLogUrl: '',
    });
    expect(changelog?.sections[0].tier).toBe('primary');
    expect(changelog?.hiddenCount).toBe(0);
  });

  it('Keep a Changelog 惯例标题（## [1.16.0] - 日期 / ## 1.16.0 (日期)）也能命中版本小节', () => {
    const markdown = `# Changelog

## [1.16.0] - 2026-01-01

### 🚀 新增特性 (Features)

- **settings:** KAC 标题适配 ([#104](https://example.com/pull/104))

## [1.15.0] - 2025-12-01

### 🩹 缺陷修复 (Bug Fixes)

- 旧版本条目不应被抓到
`;
    const changelog = buildReleaseChangelog({
      version: '1.16.0',
      markdown,
      fullLogUrl: '',
    });
    const items = changelog?.sections.flatMap((section) => section.items) ?? [];
    expect(items).toContain('**settings:** KAC 标题适配 ([#104](https://example.com/pull/104))');
    expect(items.some((item) => item.includes('旧版本条目'))).toBe(false);
  });

  it('有序列表条目被归一化保留，不再整行丢弃', () => {
    const markdown = `## 1.16.0\n\n### 🩹 缺陷修复 (Bug Fixes)\n\n1. 修复有序列表条目丢失\n2) 兼容另一种有序语法\n`;
    const changelog = buildReleaseChangelog({
      version: '1.16.0',
      markdown,
      fullLogUrl: '',
    });
    expect(changelog?.sections[0].items).toEqual(['修复有序列表条目丢失', '兼容另一种有序语法']);
  });

  it("What's Changed 无标题小节按常规提交前缀拆入 primary/secondary", () => {
    const sections = parseChangelogSections(
      `## What's Changed\n\n- feat: 新增支持\n- docs: 补充说明\n`,
    );
    const changelog = assembleChangelog('1.16.0', sections, '');
    const primary = changelog?.sections.filter((section) => section.tier === 'primary') ?? [];
    const secondary = changelog?.sections.filter((section) => section.tier === 'secondary') ?? [];
    expect(primary[0]?.items).toEqual(['feat: 新增支持']);
    expect(secondary[0]?.items).toEqual(['docs: 补充说明']);
    expect(changelog?.hiddenCount).toBe(1);
  });

  it('目标版本无小节时返回 undefined（发版流水线据此阻断）', () => {
    expect(
      buildReleaseChangelog({
        version: '9.9.9',
        markdown: changelogSample(),
        fullLogUrl: '',
      }),
    ).toBeUndefined();
  });

  it('extractVersionSection 前缀匹配不误伤同前缀版本（1.16 不命中 1.16.0，反之亦然）', () => {
    const markdown = `## v1.16\n\n- 短版本条目\n\n## v1.16.0\n\n- 精确版本条目\n`;
    expect(extractVersionSection(markdown, '1.16.0')).not.toContain('短版本条目');
  });

  it('assembleChangelog 接受自定义 primary 上限', () => {
    const sections = [
      {
        title: '🚀 新增特性',
        tier: 'primary' as const,
        items: ['a', 'b', 'c'],
      },
    ];
    const changelog = assembleChangelog('1.0.0', sections, '', 2);
    expect(changelog?.sections[0].items).toEqual(['a', 'b']);
    expect(changelog?.truncatedCount).toBe(1);
  });
});
