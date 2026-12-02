import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ErrorCode, type ErrorCodeType } from '@app/shared/constants/error-codes';
import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import { APP_FEATURES, buildSentryTags, SENTRY_TAGS } from '@app/shared/constants/telemetry';
import { WINDOW_IDS } from '@app/shared/constants/windows';
import type {
  Changelog,
  ChangelogSection,
  UpdaterMockAction,
  UpdaterProgress,
  UpdaterSnapshot,
  UpdaterState,
} from '@app/shared/types/updater';
import { app, Notification, net } from 'electron';
import electronUpdater, { type AppUpdater, CancellationToken } from 'electron-updater';
import {
  CHANGELOG_FETCH_TIMEOUT_MS,
  CHANGELOG_MAX_PRIMARY_ITEMS,
  OTA_ERROR_DEBOUNCE_MS,
  PROGRESS_EMIT_THROTTLE_MS,
  UPDATE_CHECK_TIMEOUT_MS,
} from '../constants/updater';
import { bundledRepository, isDev, isPackaged, isTest } from '../env';
import { AppError } from '../errors/AppError';
import { mainMessage } from '../i18n';
import { getAppConfigStore } from '../modules/config.module';
import { getLogManager } from '../modules/log.module';
import { getWindow, sendToWindow } from '../modules/window/window-registry';

function isOtaSentryEnabled(): boolean {
  if (isTest || !isPackaged) return false;
  return Boolean(process.env.EL_SENTRY_DSN);
}

/**
 * OTA 流程各阶段标识，统一用于 Sentry 标签与事件追踪
 */
export const OTA_STAGES = {
  ELECTRON_UPDATER: 'electron-updater',
  CHECKING: 'checking',
  DOWNLOADING: 'downloading',
  INSTALLING: 'installing',
  DOWNLOADED: 'downloaded',
} as const;

export type OtaStage = (typeof OTA_STAGES)[keyof typeof OTA_STAGES];

const APP_UPDATE_CONFIG_FILE = 'app-update.yml';

/**
 * UpdaterService 可注入依赖
 *
 * 默认实现面向真实运行环境；测试通过注入覆盖打包态判定、配置文件探测与发布源坐标，
 * 由公开 API（check / checkSilently）驱动端到端验证，不额外剥离内部逻辑。
 */
export interface UpdaterServiceDeps {
  /** electron-updater 实例（默认取 electronUpdater.autoUpdater） */
  updater?: AppUpdater;
  /** 是否处于已打包形态（默认 app.isPackaged） */
  isPackaged?: () => boolean;
  /** 已打包形态下 resources/app-update.yml 是否存在（默认探测 process.resourcesPath） */
  hasAppUpdateConfig?: () => boolean;
  /** GitHub 发布源坐标（默认编译期注入的 bundledRepository） */
  repository?: { readonly owner: string; readonly repo: string };
  /** 抓取目标版本 CHANGELOG.md 原文（默认走 raw.githubusercontent.com） */
  fetchChangelog?: (version: string) => Promise<string | null>;
}

/**
 * 已打包形态下 electron-updater 只会读取 resources/app-update.yml；
 * 目录构建（build:unpack）、便携版或手工拷贝的安装目录可能缺失该文件。
 */
function hasBundledAppUpdateConfig(): boolean {
  const resourcesPath = process.resourcesPath;
  return Boolean(resourcesPath) && existsSync(join(resourcesPath, APP_UPDATE_CONFIG_FILE));
}

// 更新日志：用户关心的分类（其余归档为 secondary，渲染层折叠）
const CHANGELOG_PRIMARY_MARKERS = ['🚀', '🩹', '⚠️', '⚡'] as const;
const CHANGELOG_PRIMARY_KEYWORDS = /新增特性|缺陷修复|行为变更|性能优化/u;
// GitHub 自动生成 release notes 的样板段："What's Changed" 只是无用标题（保留其条目），
// Contributors 整段对更新窗口无信息量（直接丢弃）
const CHANGELOG_TITLELESS_SECTION = /What'?s Changed/iu;
const CHANGELOG_DROPPED_SECTION = /Contributors/iu;
// 补发 changelog 允许落盘的快照态：available 弹窗还在；cancelled 用户关了还能重开。
// downloading/checking 界面已被进度卡占据，注入日志会错乱
const ATTACHABLE_STATES = new Set<UpdaterState>(['available', 'cancelled']);
// GitHub 自动生成日志的条目就是 PR 标题（conventional commit）：这些前缀对用户无信息量
const CHANGELOG_ENGINEERING_PREFIX = /^(docs|chore|ci|test|tests|build|style|refactor)(\(|!|:)/i;

function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export class UpdaterService {
  private readonly logger = getLogManager().scoped(this);
  private cancellationToken: CancellationToken | null = null;
  private devSimulationTimer: NodeJS.Timeout | null = null;
  private lastProgressEmitTime = 0;
  private lastReportedErrorTime = 0;
  private lastReportedErrorKey = '';

  private snapshot: UpdaterSnapshot = {
    state: 'idle',
    progress: null,
    error: null,
    code: null,
  };

  private windowDelegate: {
    show: () => Promise<unknown>;
    close?: () => void;
  } | null = null;
  private userDismissedWindow = false;
  // CHANGELOG.md 抓取成功时解析出的 tag 前缀（'v' 或 ''），fullLogUrl 与之保持一致
  private changelogTagPrefix: 'v' | '' = 'v';
  private readonly customUpdater?: AppUpdater;
  private readonly resolveIsPackaged: () => boolean;
  private readonly detectAppUpdateConfig: () => boolean;
  private readonly repository: {
    readonly owner: string;
    readonly repo: string;
  };
  private readonly fetchChangelogText: (version: string) => Promise<string | null>;

  private classifyError(err: unknown, fallback: ErrorCodeType): ErrorCodeType {
    if (err instanceof AppError) {
      return err.code as ErrorCodeType;
    }
    const message = err instanceof Error ? err.message : String(err);
    if (message.includes('net::ERR_')) {
      return ErrorCode.UPDATER_NETWORK_ERROR;
    }
    return fallback;
  }

  private async withSentry(
    action: (sentry: typeof import('@sentry/electron/main')) => Promise<unknown> | unknown,
  ): Promise<void> {
    if (!isOtaSentryEnabled()) return;
    try {
      const Sentry = await import('@sentry/electron/main');
      await action(Sentry);
    } catch (sentryErr) {
      this.logger.warn('Failed to execute Sentry operation:', sentryErr);
    }
  }

  private reportSentryOtaError(err: unknown, stage: OtaStage): void {
    if (!isOtaSentryEnabled()) return;
    const errorObj = err instanceof Error ? err : new Error(String(err));
    const errorKey = `${stage}:${errorObj.message}:${errorObj.stack?.slice(0, 100) || ''}`;
    const now = Date.now();
    if (
      now - this.lastReportedErrorTime < OTA_ERROR_DEBOUNCE_MS &&
      this.lastReportedErrorKey === errorKey
    ) {
      return;
    }
    this.lastReportedErrorTime = now;
    this.lastReportedErrorKey = errorKey;

    void this.withSentry((Sentry) => {
      Sentry.captureException(errorObj, {
        tags: buildSentryTags(APP_FEATURES.OTA, {
          [SENTRY_TAGS.LOGGER]: this.constructor.name,
          [SENTRY_TAGS.STAGE]: stage,
          [SENTRY_TAGS.TARGET_VERSION]: this.snapshot.version || 'unknown',
          [SENTRY_TAGS.CURRENT_VERSION]: app.getVersion(),
        }),
        extra: {
          rawMessage: errorObj.message,
          snapshotState: this.snapshot.state,
        },
      });
    });
  }

  private reportSentryOtaEvent(message: string, stage: OtaStage, targetVersion?: string): void {
    if (!isOtaSentryEnabled()) return;
    void this.withSentry((Sentry) => {
      Sentry.captureMessage(message, {
        level: 'info',
        tags: buildSentryTags(APP_FEATURES.OTA, {
          [SENTRY_TAGS.LOGGER]: this.constructor.name,
          [SENTRY_TAGS.STAGE]: stage,
          [SENTRY_TAGS.TARGET_VERSION]: targetVersion || 'unknown',
          [SENTRY_TAGS.CURRENT_VERSION]: app.getVersion(),
        }),
      });
    });
  }

  private clearDevSimulationTimer(): void {
    if (this.devSimulationTimer) {
      clearTimeout(this.devSimulationTimer);
      clearInterval(this.devSimulationTimer);
      this.devSimulationTimer = null;
    }
  }

  constructor(deps: UpdaterServiceDeps = {}) {
    this.customUpdater = deps.updater;
    this.resolveIsPackaged = deps.isPackaged ?? (() => isPackaged);
    this.detectAppUpdateConfig = deps.hasAppUpdateConfig ?? hasBundledAppUpdateConfig;
    this.repository = deps.repository ?? bundledRepository;
    this.fetchChangelogText =
      deps.fetchChangelog ?? ((version) => this.fetchChangelogFromRepository(version));
    this.initElectronUpdater();
  }

  /**
   * 更新日志归一化：CHANGELOG.md（Markdown）与 GitHub release notes（HTML）
   * 都收敛成同一个 Changelog 结构后再过桥，渲染层不接触任何原始富文本。
   *
   * 全部逻辑留在 Service 内部（不拆独立微型文件）：按包规则，测试接缝由
   * deps.fetchChangelog 注入，由 update-available 事件驱动端到端验证。
   */
  private async fetchChangelogFromRepository(version: string): Promise<string | null> {
    const { owner, repo } = this.repository;
    if (!owner || !repo) {
      return null;
    }
    // tag 前缀不假设：先试常规 v 前缀，404 再试无前缀形态，避免仓库 tag 无 v 时双数据源静默失效
    const encoded = encodeURIComponent(version);
    const tagCandidates = [`v${encoded}`, encoded];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CHANGELOG_FETCH_TIMEOUT_MS);
    try {
      for (const tag of tagCandidates) {
        const url = `https://raw.githubusercontent.com/${owner}/${repo}/${tag}/CHANGELOG.md`;
        const response = await net.fetch(url, { signal: controller.signal });
        if (!response.ok) {
          this.logger.warn(`CHANGELOG.md unavailable (${response.status}): ${url}`);
          continue;
        }
        this.changelogTagPrefix = tag === encoded ? '' : 'v';
        return await response.text();
      }
      return null;
    } catch (err) {
      this.logger.warn('Failed to fetch CHANGELOG.md, falling back to release notes:', err);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * 后台补发：update-available 已先带着 changelog: null 弹窗，抓取完成后再推一次状态。
   * 版本已变（用户又点了检查）则丢弃过期结果，避免串版本。
   */
  private async attachChangelog(version: string, releaseNotes: unknown): Promise<void> {
    try {
      let changelog: Changelog | undefined;
      try {
        const markdown = await this.fetchChangelogText(version);
        if (markdown) {
          changelog = this.buildChangelogFromChangelogFile(version, markdown);
        }
      } catch (err) {
        // 抓取失败不影响回落：继续用 release notes 重建
        this.logger.warn('Unexpected failure while loading CHANGELOG.md:', err);
      }

      changelog ??= this.buildChangelogFromReleaseNotes(version, releaseNotes);

      if (this.snapshot.version !== version || !ATTACHABLE_STATES.has(this.snapshot.state)) {
        this.logger.info(
          `Discarding stale changelog for version ${version} (state: ${this.snapshot.state})`,
        );
        return;
      }
      this.snapshot.changelog = changelog;
      this.emitState();
    } catch (err) {
      // 补发链路是 fire-and-forget：异常若逃逸会变成未处理的 Promise rejection
      this.logger.warn('Failed to attach changelog:', err);
    }
  }

  /** 从 CHANGELOG.md 中取出目标版本小节；取不到即视为不可用，回落到 release notes */
  private buildChangelogFromChangelogFile(
    version: string,
    markdown: string,
  ): Changelog | undefined {
    const slice = this.extractVersionSection(markdown, version);
    if (!slice) {
      this.logger.warn(`CHANGELOG.md has no section for v${version}`);
      return undefined;
    }
    return this.assembleChangelog(version, this.parseChangelogSections(slice));
  }

  private extractVersionSection(markdown: string, version: string): string | null {
    // 前缀匹配而非整行匹配：兼容 Keep a Changelog 惯例标题（## [1.2.3] - 2026-01-01、
    // ## v1.2.3 (2026-01-01)），整行匹配会静默回落 release notes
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

  /** 只认三种语法（标题 / 列表 / 行内 Markdown），源文件实测无表格、图片与嵌套列表；有序列表归一化为无序条目，避免整行丢弃 */
  private parseChangelogSections(markdown: string): ChangelogSection[] {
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
   * 归一化收口：标题去英文后缀、同名小节合并（v1.1.0 有 22 个重复「新增特性」）、
   * 噪声段丢弃、primary 空集整体提级、条数截断。
   */
  private assembleChangelog(
    version: string,
    rawSections: ChangelogSection[],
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

    let budget = CHANGELOG_MAX_PRIMARY_ITEMS;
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
      fullLogUrl: this.buildFullLogUrl(version),
    };
  }

  private buildFullLogUrl(version: string): string {
    const { owner, repo } = this.repository;
    if (!owner || !repo) {
      return '';
    }
    return `https://github.com/${owner}/${repo}/blob/${this.changelogTagPrefix}${version}/CHANGELOG.md`;
  }

  private buildChangelogFromReleaseNotes(version: string, raw: unknown): Changelog | undefined {
    const html = this.pickReleaseNoteHtml(raw);
    if (!html) {
      return undefined;
    }
    return this.assembleChangelog(version, this.parseChangelogSections(this.htmlToMarkdown(html)));
  }

  /** electron-updater 关闭 fullChangelog 后是字符串；数组形态（旧版本或配置回退）也兜住 */
  private pickReleaseNoteHtml(raw: unknown): string | null {
    if (typeof raw === 'string') {
      return raw;
    }
    if (Array.isArray(raw)) {
      const parts = raw
        .map((item) => {
          if (typeof item === 'string') return item;
          if (item && typeof item === 'object' && 'note' in item) {
            return String((item as { note: unknown }).note);
          }
          return '';
        })
        .filter(Boolean);
      return parts.length > 0 ? parts.join('\n') : null;
    }
    return null;
  }

  /**
   * GitHub release notes 的 HTML → 极简 Markdown：只保留标题/列表/链接三种语义，
   * 其余标签剥壳留文本、属性全部丢弃、仅 http(s) href 转成 Markdown 链接。
   */
  private htmlToMarkdown(html: string): string {
    let out = html.replace(
      /<a\b[^>]*?href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi,
      (_match, href: string, inner: string) => {
        const text = this.stripHtmlTags(inner).trim();
        return /^https?:\/\//i.test(href) ? `[${text || href}](${href})` : text;
      },
    );
    // GitHub 自动生成日志的「by @user in #PR」：作者提及对用户无信息量，只留 PR 链接
    out = out.replace(/\s+by\s+\[[^\]]*\]\([^)]*\)\s+in\s+/gi, ' ');
    out = out
      .replace(/<h[1-6]\b[^>]*>/gi, '\n## ')
      .replace(/<\/h[1-6]>/gi, '\n')
      .replace(/<li\b[^>]*>/gi, '\n- ')
      .replace(/<\/(?:li|ul|ol|p|div|blockquote)>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n');
    // 先解实体再剥标签：反过来会让 &lt;script&gt; 绕过标签正则、以 <script> 形态存活
    return this.stripHtmlTags(this.decodeHtmlEntities(out));
  }

  /**
   * 剥壳后残余的尖括号一律删除。
   *
   * 单遍标签正则无法证明输出不含标签构造（嵌套与实体两种绕过方式），而下游只把这段
   * 文本当纯文本渲染（React 转义），尖括号本身没有保留价值 —— 与 CodeQL
   * js/incomplete-multi-character-sanitization 的既有修法一致。
   */
  private stripHtmlTags(input: string): string {
    // 循环剥壳至不动点：单遍正则删掉嵌套内层标签后，外层残片可能重新拼成完整标签
    //（<scr<script>ipt> 单遍后剩 <script>），CodeQL
    // js/incomplete-multi-character-sanitization 无法证明单遍足够，须迭代到稳定。
    let sanitized = input;
    let previous = input;
    do {
      previous = sanitized;
      sanitized = previous.replace(/<\/?[a-z][^>]*>/gi, '');
    } while (sanitized !== previous);
    return sanitized.replace(/[<>]/g, '');
  }

  // 单遍解码：&amp;lt; 只解出字面 &lt; 文本，不会二次展开成 <（与剥标签的顺序契约一致）
  private static readonly HTML_NAMED_ENTITIES: Record<string, string> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
    copy: '©',
    reg: '®',
    trade: '™',
    mdash: '—',
    ndash: '–',
    hellip: '…',
    middot: '·',
    bull: '•',
    deg: '°',
    sect: '§',
    laquo: '«',
    raquo: '»',
    ldquo: '“',
    rdquo: '”',
    lsquo: '‘',
    rsquo: '’',
  };

  private decodeHtmlEntities(input: string): string {
    return input.replace(/&([a-z][a-z0-9]*|#\d+|#x[0-9a-f]+);/gi, (match, body: string) => {
      if (body.startsWith('#')) {
        const codePoint =
          body[1] === 'x' || body[1] === 'X'
            ? Number.parseInt(body.slice(2), 16)
            : Number.parseInt(body.slice(1), 10);
        if (!Number.isInteger(codePoint) || codePoint > 0x10ffff || codePoint <= 0) {
          return match;
        }
        try {
          return String.fromCodePoint(codePoint);
        } catch {
          return match;
        }
      }
      const named = UpdaterService.HTML_NAMED_ENTITIES[body.toLowerCase()];
      return named ?? match;
    });
  }

  /**
   * 是否需要显式配置发布源：未打包形态（源码运行）或已打包但缺少 app-update.yml
   * 两种情况 electron-updater 都拿不到发布配置，需要回退到编译期注入的仓库坐标。
   */
  private needsBundledFeed(): boolean {
    return !this.resolveIsPackaged() || !this.detectAppUpdateConfig();
  }

  /**
   * 解析编译期注入的发布源坐标；owner / repo 任一缺失则视为未配置。
   * 三处消费方（设定 feed、检查前置守卫、静默检查守卫）共享同一判定，
   * 区别只在于拿不到坐标时的后续处理。
   */
  private resolveFeedSource(): { owner: string; repo: string } | null {
    const { owner, repo } = this.repository;
    return owner && repo ? { owner, repo } : null;
  }

  public setWindowDelegate(delegate: { show: () => Promise<unknown>; close?: () => void }): void {
    this.windowDelegate = delegate;
  }

  public notifyWindowShown(): void {
    this.userDismissedWindow = false;
  }

  public notifyWindowClosed(): void {
    this.userDismissedWindow = true;
  }

  private getAutoUpdater(): AppUpdater {
    if (this.customUpdater) {
      return this.customUpdater;
    }
    const { autoUpdater } = electronUpdater;
    return autoUpdater;
  }

  private initElectronUpdater(): void {
    if (isTest && !this.customUpdater) {
      return;
    }

    try {
      const updater = this.getAutoUpdater();
      updater.logger = this.logger;
      updater.autoDownload = false;
      updater.autoInstallOnAppQuit = false;
      // 只展示目标版本：跨版本列表由 CHANGELOG.md 归档承担，不进快照
      updater.fullChangelog = false;

      const channel = process.env.EL_DISTRIBUTION_CHANNEL ?? '';
      if (channel) {
        updater.channel = channel;
      }

      // 已打包生产态 (app.isPackaged) 且存在 resources/app-update.yml 时由 electron-updater
      // 自动读取发布配置；未打包形态或配置文件缺失（目录构建 / 便携分发）则用编译期注入的
      // package.json repository.url 坐标手动 setFeedURL，避免检查更新直接抛 ENOENT
      if (this.needsBundledFeed()) {
        const feedSource = this.resolveFeedSource();

        if (feedSource) {
          updater.setFeedURL({
            provider: 'github',
            ...feedSource,
          });
          if (this.resolveIsPackaged()) {
            this.logger.warn(
              `Auto-updater fell back to bundled repository feed: resources/${APP_UPDATE_CONFIG_FILE} is missing in the packaged app.`,
            );
          }
        } else {
          this.logger.warn(
            'Auto-updater skipped setFeedURL: repository.url missing in package.json and app-update.yml unavailable.',
          );
        }
      }

      updater.on('checking-for-update', () => {
        this.logger.info('Checking for update...');
        this.snapshot.state = 'checking';
        this.snapshot.error = null;
        this.snapshot.code = null;
        this.emitState();
      });

      updater.on('update-available', (info) => {
        this.logger.info('Update available:', info.version);
        const version = info.version;
        // 日志抓取不进弹窗链路：先发 changelog: null 让窗口立即出现，抓到后再补发
        this.snapshot = {
          state: 'available',
          version,
          releaseDate: typeof info.releaseDate === 'string' ? info.releaseDate : undefined,
          changelog: null,
          progress: null,
          error: null,
          code: null,
        };
        this.emitState();
        void this.attachChangelog(version, info.releaseNotes);
        // 用户在 checking 阶段主动关过窗口就不再强行弹回：状态已落库，下次打开窗口即可看到
        if (this.userDismissedWindow) {
          this.logger.info('Update available while updater window dismissed; keeping it hidden');
          return;
        }
        this.windowDelegate?.show().catch((err) => {
          this.logger.error('Failed to show updater window on update-available:', err);
        });
      });

      updater.on('update-not-available', (info) => {
        this.logger.info('Update not available:', info?.version);
        this.snapshot = {
          state: 'up-to-date',
          version: info?.version,
          progress: null,
          error: null,
          code: null,
        };
        this.emitState();
      });

      updater.on('download-progress', (progressObj) => {
        const progress: UpdaterProgress = {
          percent: Math.min(100, Math.max(0, Math.round(progressObj.percent))),
          bytesPerSecond: Math.round(progressObj.bytesPerSecond || 0),
          transferred: Math.round(progressObj.transferred || 0),
          total: Math.round(progressObj.total || 0),
        };
        this.emitProgress(progress);
      });

      updater.on('update-downloaded', (info) => {
        const downloadedVersion = info?.version || 'unknown';
        this.logger.info('Update downloaded:', downloadedVersion);
        this.snapshot.state = 'downloaded';
        this.snapshot.progress = null;
        this.snapshot.error = null;
        this.snapshot.code = null;
        this.cancellationToken = null;
        this.emitState();
        this.reportSentryOtaEvent(
          `OTA Downloaded: ${downloadedVersion}`,
          OTA_STAGES.DOWNLOADED,
          info?.version,
        );

        if (this.userDismissedWindow) {
          this.logger.info(
            'User dismissed window previously, sending system notification instead of popup',
          );
          this.showDownloadedNotification();
        } else {
          // 主窗口正常存活且未被主动关闭时，拉起更新窗口提醒用户立即重启安装
          this.windowDelegate?.show().catch((err) => {
            this.logger.error('Failed to show updater window on update-downloaded:', err);
          });
        }
      });

      updater.on('error', (err) => {
        this.logger.error('Update error:', err);
        const wasDownloading = this.snapshot.state === 'downloading';
        this.snapshot.state = 'error';
        this.snapshot.error = err ? err.message : 'Unknown updater error';
        this.snapshot.code = this.classifyError(
          err,
          wasDownloading ? ErrorCode.UPDATER_DOWNLOAD_FAILED : ErrorCode.UPDATER_CHECK_FAILED,
        );
        this.snapshot.progress = null;
        this.cancellationToken = null;
        this.emitState();
        this.reportSentryOtaError(err, OTA_STAGES.ELECTRON_UPDATER);
      });
    } catch (err) {
      this.logger.warn('Failed to configure electron-updater:', err);
    }
  }

  public getSnapshot(): UpdaterSnapshot {
    // currentVersion 统一在出口注入：打包后 app.getVersion() 才是运行时真值，
    // 私有快照不持有它，所有透传路径（invoke 返回值与 emitState 事件）都在这里覆盖
    return { ...this.snapshot, currentVersion: app.getVersion() };
  }

  public getState(): UpdaterState {
    return this.snapshot.state;
  }

  public async check(): Promise<UpdaterSnapshot> {
    if (this.snapshot.state === 'checking' || this.snapshot.state === 'downloading') {
      throw new AppError(
        'Updater is already running a check or download task',
        ErrorCode.UPDATER_ALREADY_RUNNING,
      );
    }

    this.snapshot.state = 'checking';
    this.snapshot.error = null;
    this.snapshot.code = null;
    this.snapshot.progress = null;
    this.emitState();

    if (isTest && !this.customUpdater) {
      return this.getSnapshot();
    }

    if (isDev) {
      this.logger.info('Dev mode: running simulated check flow');
      this.clearDevSimulationTimer();
      this.devSimulationTimer = setTimeout(() => {
        this.devSimulationTimer = null;
        if (this.snapshot.state === 'checking') {
          this.mockEmit({
            type: 'available',
            version: '2.0.0',
            releaseDate: new Date().toISOString().split('T')[0],
            changelog: {
              version: '2.0.0',
              sections: [
                {
                  title: '🚀 新增特性',
                  tier: 'primary',
                  items: [
                    '统一多平台应用运行图标与安装包图标',
                    '支持 NSIS 自定义安装目录选择',
                    'OTA 窗口采用无边框纯平贴边现代布局与内嵌按钮',
                  ],
                },
                {
                  title: '🩹 缺陷修复',
                  tier: 'primary',
                  items: ['解耦窗口物理销毁与后台静默下载生命周期'],
                },
                {
                  title: '📖 文档更新',
                  tier: 'secondary',
                  items: ['补齐更新窗口链路说明'],
                },
              ],
              hiddenCount: 1,
              truncatedCount: 0,
              fullLogUrl: this.buildFullLogUrl('2.0.0'),
            },
          });
        }
      }, 800) as unknown as NodeJS.Timeout;
      return this.getSnapshot();
    }

    // 缺少发布配置来源时（未打包形态，或已打包但 resources/app-update.yml 缺失）
    // 必须先有仓库坐标，否则 electron-updater 会直接抛 ENOENT 之类的底层错误
    if (this.needsBundledFeed() && !this.resolveFeedSource()) {
      this.logger.warn(
        'Auto-updater check aborted: neither resources/app-update.yml nor repository.url in package.json provides a publish source.',
      );
      this.snapshot.state = 'error';
      this.snapshot.error =
        'Auto-update is not configured (resources/app-update.yml missing and repository.url unresolved in package.json)';
      this.snapshot.code = ErrorCode.UPDATER_NOT_CONFIGURED;
      this.emitState();
      throw new AppError(this.snapshot.error, ErrorCode.UPDATER_NOT_CONFIGURED);
    }

    try {
      const updater = this.getAutoUpdater();
      let timer: NodeJS.Timeout | undefined;
      const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new AppError(
                `Update check timed out after ${UPDATE_CHECK_TIMEOUT_MS / 1000}s. Check your network and retry.`,
                ErrorCode.UPDATER_NETWORK_ERROR,
              ),
            ),
          UPDATE_CHECK_TIMEOUT_MS,
        );
      });
      try {
        await Promise.race([updater.checkForUpdates(), timeoutPromise]);
      } finally {
        if (timer) clearTimeout(timer);
      }
      return this.getSnapshot();
    } catch (err) {
      const code = this.classifyError(err, ErrorCode.UPDATER_CHECK_FAILED);
      this.snapshot.state = 'error';
      this.snapshot.error = err instanceof Error ? err.message : String(err);
      this.snapshot.code = code;
      this.emitState();
      this.reportSentryOtaError(err, OTA_STAGES.CHECKING);
      this.logger.error('Update check failed:', err);
      throw new AppError(this.snapshot.error, code);
    }
  }

  /**
   * 应用启动时的静默检查更新逻辑
   * 不主动向用户展示报错或无更新状态，仅在发现新版本时触发通知/弹窗
   */
  public async checkSilently(): Promise<void> {
    if (this.snapshot.state === 'checking' || this.snapshot.state === 'downloading') {
      return;
    }

    if (isTest) {
      return;
    }

    if (isDev) {
      this.logger.info('Dev mode: skipping silent check request');
      return;
    }

    if (this.needsBundledFeed() && !this.resolveFeedSource()) {
      this.logger.info(
        'Silent update check skipped: neither resources/app-update.yml nor repository.url in package.json provides a publish source.',
      );
      return;
    }

    this.logger.info('Starting silent update check on startup...');
    try {
      const updater = this.getAutoUpdater();
      let timer: NodeJS.Timeout | undefined;
      const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`静默检查更新超时（${UPDATE_CHECK_TIMEOUT_MS / 1000} 秒）`)),
          UPDATE_CHECK_TIMEOUT_MS,
        );
      });
      try {
        await Promise.race([updater.checkForUpdates(), timeoutPromise]);
      } finally {
        if (timer) clearTimeout(timer);
      }
    } catch (err) {
      this.logger.warn('Silent update check encountered error (ignored):', err);
    }
  }

  public async download(): Promise<UpdaterSnapshot> {
    if (this.snapshot.state === 'downloading') {
      throw new AppError('Download is already in progress', ErrorCode.UPDATER_ALREADY_RUNNING);
    }

    if (
      this.snapshot.state !== 'available' &&
      this.snapshot.state !== 'cancelled' &&
      this.snapshot.state !== 'error'
    ) {
      throw new AppError('No update available to download', ErrorCode.UPDATER_NO_UPDATE);
    }

    this.cancellationToken = new CancellationToken();
    this.snapshot.state = 'downloading';
    this.snapshot.error = null;
    this.snapshot.code = null;
    this.emitState();

    if (isTest && !this.customUpdater) {
      return this.getSnapshot();
    }

    if (isDev) {
      this.logger.info('Dev mode: running simulated download flow');
      this.clearDevSimulationTimer();

      let currentPercent = 0;
      this.devSimulationTimer = setInterval(() => {
        if (this.snapshot.state !== 'downloading') {
          this.clearDevSimulationTimer();
          return;
        }

        currentPercent += 10;
        if (currentPercent >= 100) {
          this.clearDevSimulationTimer();
          this.mockEmit({ type: 'downloaded' });
        } else {
          this.mockEmit({
            type: 'progress',
            percent: currentPercent,
            bytesPerSecond: 3.5 * 1024 * 1024,
            transferred: Math.round((currentPercent / 100) * 85 * 1024 * 1024),
            total: 85 * 1024 * 1024,
          });
        }
      }, 500);

      return this.getSnapshot();
    }

    // 局部持有 token：cancel() 会同步把实例字段置空，catch 里读字段会把「已取消」误判成「下载失败」
    const token = this.cancellationToken;
    try {
      const updater = this.getAutoUpdater();
      await updater.downloadUpdate(token);
      return this.getSnapshot();
    } catch (err) {
      if (token?.cancelled) {
        this.logger.info('Download cancelled by token');
        return this.getSnapshot();
      }
      const code = this.classifyError(err, ErrorCode.UPDATER_DOWNLOAD_FAILED);
      this.snapshot.state = 'error';
      this.snapshot.error = err instanceof Error ? err.message : String(err);
      this.snapshot.code = code;
      this.cancellationToken = null;
      this.emitState();
      this.reportSentryOtaError(err, OTA_STAGES.DOWNLOADING);
      this.logger.error('Update download failed:', err);
      throw new AppError(this.snapshot.error, code);
    }
  }

  public async cancel(): Promise<UpdaterSnapshot> {
    this.clearDevSimulationTimer();

    if (this.snapshot.state === 'downloading') {
      if (this.cancellationToken) {
        try {
          this.cancellationToken.cancel();
        } catch (err) {
          this.logger.warn('Failed to cancel token:', err);
        }
        this.cancellationToken = null;
      }
      // 取消后不再回退 available：保留 version/changelog 供 cancelled 态展示与重新下载
      this.snapshot.state = 'cancelled';
      this.snapshot.progress = null;
      this.snapshot.error = null;
      this.snapshot.code = null;
      this.emitState();

      // 主窗口已不存在且未开启托盘常驻时，取消下载后退出，避免无界面进程残留
      const homeWin = getWindow(WINDOW_IDS.HOME);
      const shouldMinimizeToTray = getAppConfigStore().get('minimizeToTray');
      if (!shouldMinimizeToTray && (!homeWin || homeWin.isDestroyed())) {
        this.logger.info('Download cancelled with no window and tray disabled, quitting app');
        app.quit();
      }
    }
    return this.getSnapshot();
  }

  public async install(): Promise<{ success: boolean }> {
    if (this.snapshot.state !== 'downloaded') {
      throw new AppError('Update is not ready to install', ErrorCode.UPDATER_INSTALL_FAILED);
    }

    this.logger.info('Initiating install: quitAndInstall(false, true)');
    if (isTest) {
      return { success: true };
    }

    if (isDev) {
      this.logger.info('Dev mode: simulated install completed');
      return { success: true };
    }

    try {
      const updater = this.getAutoUpdater();
      updater.quitAndInstall(false, true);
      return { success: true };
    } catch (err) {
      this.logger.error('Failed to quit and install:', err);
      this.reportSentryOtaError(err, OTA_STAGES.INSTALLING);
      throw new AppError(
        err instanceof Error ? err.message : String(err),
        ErrorCode.UPDATER_INSTALL_FAILED,
      );
    }
  }

  private emitState(): void {
    sendToWindow(WINDOW_IDS.UPDATER, IPC_CHANNELS.UPDATER_EVENT_STATE, this.getSnapshot());
  }

  /**
   * 下载完成且用户此前关闭过更新窗口时，用系统通知承接点击安装入口。
   * real / mock（dev 模拟）两条下载路径共用同一文案与点击行为。
   */
  private showDownloadedNotification(): void {
    if (!Notification.isSupported()) return;

    const notif = new Notification({
      title: app.getName(),
      body: mainMessage(getAppConfigStore().get('language'), 'notifDownloadReady'),
    });
    notif.on('click', () => {
      this.windowDelegate?.show().catch((err) => {
        this.logger.error('Failed to show updater window from notification click:', err);
      });
    });
    notif.show();
  }

  private emitProgress(progress: UpdaterProgress): void {
    this.snapshot.progress = progress;
    const now = Date.now();
    if (now - this.lastProgressEmitTime >= PROGRESS_EMIT_THROTTLE_MS || progress.percent >= 100) {
      this.lastProgressEmitTime = now;
      sendToWindow(WINDOW_IDS.UPDATER, IPC_CHANNELS.UPDATER_EVENT_PROGRESS, progress);
    }
  }

  /**
   * E2E 测试 Mock 注入适配器
   */
  public mockEmit(action: UpdaterMockAction): void {
    this.logger.info('Mock emit action:', action);
    switch (action.type) {
      case 'state':
        this.snapshot = { ...action.payload };
        this.emitState();
        break;
      case 'idle':
        this.snapshot = {
          state: 'idle',
          progress: null,
          error: null,
          code: null,
        };
        this.emitState();
        break;
      case 'checking':
        this.snapshot = {
          state: 'checking',
          progress: null,
          error: null,
          code: null,
        };
        this.emitState();
        break;
      case 'available':
        this.snapshot = {
          state: 'available',
          version: action.version || '2.0.0',
          releaseDate: action.releaseDate,
          changelog: action.changelog,
          progress: null,
          error: null,
          code: null,
        };
        this.emitState();
        this.windowDelegate?.show().catch(() => {});
        break;
      case 'progress': {
        this.snapshot.state = 'downloading';
        const progress: UpdaterProgress = {
          percent: action.percent,
          bytesPerSecond: action.bytesPerSecond ?? 2.5 * 1024 * 1024,
          transferred: action.transferred ?? Math.round(action.percent * 1024 * 1024),
          total: action.total ?? 100 * 1024 * 1024,
        };
        this.emitProgress(progress);
        this.emitState();
        break;
      }
      case 'downloaded': {
        this.snapshot.state = 'downloaded';
        this.snapshot.progress = null;
        this.snapshot.error = null;
        this.snapshot.code = null;
        this.emitState();
        if (this.userDismissedWindow) {
          this.showDownloadedNotification();
        } else {
          this.windowDelegate?.show().catch(() => {});
        }
        break;
      }
      case 'cancelled': {
        // E2E 取消流驱动：置 state 并保留当前 mock 元数据（version/changelog）
        this.snapshot.state = 'cancelled';
        this.snapshot.progress = null;
        this.snapshot.error = null;
        this.snapshot.code = null;
        this.emitState();
        break;
      }
      case 'up-to-date':
        this.snapshot = {
          state: 'up-to-date',
          progress: null,
          error: null,
          code: null,
        };
        this.emitState();
        break;
      case 'error':
        this.snapshot.state = 'error';
        this.snapshot.error = action.message;
        this.snapshot.code = action.code ?? null;
        this.snapshot.progress = null;
        this.emitState();
        break;
    }
  }
}

export const updaterService = new UpdaterService();

// 挂载全局对象以便测试或调试
(globalThis as unknown as { __updaterService?: UpdaterService }).__updaterService = updaterService;
(
  globalThis as unknown as {
    __updaterMock?: { emit: (a: UpdaterMockAction) => void };
  }
).__updaterMock = {
  emit: (action) => updaterService.mockEmit(action),
};
