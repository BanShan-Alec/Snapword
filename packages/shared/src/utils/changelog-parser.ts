import type { Changelog, ChangelogSection } from '../types/updater';

// 更新日志解析与归一化（单一事实源）：供发布期脚本（scripts/generate-release-changelog.ts）
// 与主进程运行时回退路径（updater.service.ts）共同消费。
// 零 Node / Electron 依赖，不引入运行端日志或配置耦合；主进程可传入 CHANGELOG_MAX_PRIMARY_ITEMS
// 覆盖展示条数上限。

// 用户关心的分类（其余归档为 secondary，渲染层折叠）
const CHANGELOG_PRIMARY_MARKERS = ['🚀', '🩹', '⚠️', '⚡'] as const;
const CHANGELOG_PRIMARY_KEYWORDS = /新增特性|缺陷修复|行为变更|性能优化/u;
// GitHub 自动生成 release notes 的样板段（运行时回退路径消费；发布期 CHANGELOG.md 不含该段）
const CHANGELOG_TITLELESS_SECTION = /What'?s Changed/iu;
const CHANGELOG_DROPPED_SECTION = /Contributors/iu;
// GitHub 自动生成日志的条目就是 PR 标题（conventional commit）：这些前缀对用户无信息量
const CHANGELOG_ENGINEERING_PREFIX = /^(docs|chore|ci|test|tests|build|style|refactor)(\(|!|:)/i;
const DEFAULT_MAX_PRIMARY_ITEMS = 20;

function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 从 CHANGELOG.md 中取出目标版本小节；取不到返回 null */
export function extractVersionSection(markdown: string, version: string): string | null {
  // 前缀匹配而非整行匹配：兼容 Keep a Changelog 惯例标题（## [1.2.3] - 2026-01-01、
  // ## v1.2.3 (2026-01-01)），整行匹配会静默漏掉小节
  const target = new RegExp(`^##\\s+v?\\[?${escapeRegExp(version)}(?:\\]|\\s|\\[|\\(|$)`, 'i');
  const lines = markdown.split(/\r?\n/);
  const start = lines.findIndex((line) => target.test(line.trim()));
  if (start === -1) {
    return null;
  }
  const body: string[] = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^##\s/.test(lines[i])) {
      break;
    }
    body.push(lines[i]);
  }
  return body.join('\n');
}

/** 只认三种语法（标题 / 列表 / 行内 Markdown）；有序列表归一化为无序条目，避免整行丢弃 */
export function parseChangelogSections(markdown: string): ChangelogSection[] {
  const sections: ChangelogSection[] = [];
  let current: ChangelogSection | null = null;

  for (const rawLine of markdown.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || /^\[compare changes\]/i.test(line)) {
      continue;
    }
    const heading = /^#{2,3}\s+(.*)$/.exec(line);
    if (heading) {
      current = { title: heading[1].trim(), tier: 'secondary', items: [] };
      sections.push(current);
      continue;
    }
    const item = /^(?:[-*]|\d+[.)])\s+(.*)$/.exec(line);
    if (!item) {
      continue;
    }
    if (!current) {
      current = { title: '', tier: 'secondary', items: [] };
      sections.push(current);
    }
    current.items.push(item[1].trim());
  }

  return sections.filter((section) => section.items.length > 0);
}

/**
 * 归一化收口：标题去英文后缀、同名小节合并、噪声段丢弃、primary 空集整体提级、条数截断。
 */
export function assembleChangelog(
  version: string,
  rawSections: ChangelogSection[],
  fullLogUrl: string,
  maxPrimaryItems: number = DEFAULT_MAX_PRIMARY_ITEMS,
): Changelog | undefined {
  const buckets = new Map<string, ChangelogSection>();
  const push = (title: string, tier: ChangelogSection['tier'], items: string[]) => {
    if (items.length === 0) {
      return;
    }
    const key = `${tier}|${title}`;
    const existing = buckets.get(key);
    if (existing) {
      existing.items.push(...items);
      return;
    }
    buckets.set(key, { title, tier, items: [...items] });
  };

  for (const raw of rawSections) {
    if (CHANGELOG_DROPPED_SECTION.test(raw.title)) {
      continue;
    }
    const items = raw.items.filter(
      (item) => item && !/^\[[^\]]*\]\([^)]*\/CHANGELOG\.md\)$/i.test(item),
    );
    if (items.length === 0) {
      continue;
    }
    if (CHANGELOG_TITLELESS_SECTION.test(raw.title)) {
      // 无标题小节来自 GitHub 自动生成日志：按约定前缀拆档，
      // 否则 docs/chore/ci 条目会挤占 primary 预算并被当成用户关心的变更
      push(
        '',
        'primary',
        items.filter((item) => !CHANGELOG_ENGINEERING_PREFIX.test(item)),
      );
      push(
        '',
        'secondary',
        items.filter((item) => CHANGELOG_ENGINEERING_PREFIX.test(item)),
      );
      continue;
    }
    const title = raw.title.replace(/\s*\([^)]*\)\s*$/u, '').trim();
    const isPrimary =
      CHANGELOG_PRIMARY_MARKERS.some((marker) => title.startsWith(marker)) ||
      CHANGELOG_PRIMARY_KEYWORDS.test(title);
    push(title, isPrimary ? 'primary' : 'secondary', items);
  }

  let sections = [...buckets.values()];
  if (sections.length === 0) {
    return undefined;
  }
  // 纯文档/重构版本：不能让日志卡变成「本版本无内容」
  if (!sections.some((section) => section.tier === 'primary')) {
    sections = sections.map((section) => ({
      ...section,
      tier: 'primary' as const,
    }));
  }

  let budget = maxPrimaryItems;
  let truncatedCount = 0;
  sections = sections
    .map((section) => {
      if (section.tier !== 'primary' || section.items.length <= budget) {
        budget -= section.tier === 'primary' ? section.items.length : 0;
        return section;
      }
      const kept = section.items.slice(0, budget);
      truncatedCount += section.items.length - kept.length;
      budget = 0;
      return { ...section, items: kept };
    })
    .filter((section) => section.items.length > 0);

  const hiddenCount = sections
    .filter((section) => section.tier === 'secondary')
    .reduce((total, section) => total + section.items.length, 0);

  return {
    version,
    sections,
    hiddenCount,
    truncatedCount,
    fullLogUrl,
  };
}

export interface ReleaseChangelogInput {
  /** 目标版本号（不带 v 前缀） */
  version: string;
  /** CHANGELOG.md 全文 */
  markdown: string;
  /** 完整日志跳转链接（由发版流水线按 tag 坐标注入） */
  fullLogUrl: string;
  /** primary 条目展示上限（默认 20，与运行端一致） */
  maxPrimaryItems?: number;
}

/**
 * 发布期 changelog 归一化入口：CHANGELOG.md → Changelog 契约形状。
 * 目标版本无小节时返回 undefined（发版流水线应视为异常并阻断）。
 */
export function buildReleaseChangelog(input: ReleaseChangelogInput): Changelog | undefined {
  const slice = extractVersionSection(input.markdown, input.version);
  if (!slice) {
    return undefined;
  }
  return assembleChangelog(
    input.version,
    parseChangelogSections(slice),
    input.fullLogUrl,
    input.maxPrimaryItems,
  );
}
