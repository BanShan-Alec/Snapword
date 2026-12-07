import { z } from 'zod';

export const updaterStateSchema = z.enum([
  'idle',
  'checking',
  'available',
  'downloading',
  'downloaded',
  'cancelled',
  'up-to-date',
  'error',
]);

export const updaterProgressSchema = z.object({
  percent: z.number(),
  bytesPerSecond: z.number().default(0),
  transferred: z.number().default(0),
  total: z.number().default(0),
});

/**
 * 更新日志分节：tier 区分「用户关心的变更」与「文档/重构/CI 等工程噪音」，
 * 后者在渲染层折叠成一行，避免更新窗口被开发日志淹没。
 */
export const changelogSectionSchema = z.object({
  title: z.string(),
  tier: z.enum(['primary', 'secondary']),
  /** 行内 Markdown（**加粗** / [文本](url)）由渲染层统一解析，契约不拆链接结构 */
  items: z.array(z.string()),
});

/**
 * 归一化后的更新日志：主进程把 CHANGELOG.md 或 GitHub release notes（HTML）
 * 收敛成同一形状，渲染层只做纯展示，不接触任何原始富文本。
 */
export const changelogSchema = z.object({
  version: z.string(),
  sections: z.array(changelogSectionSchema),
  /** 折叠区的条目总数（渲染层「另有 N 项…」直接消费） */
  hiddenCount: z.number(),
  /** 超出展示上限被截断的条目数 */
  truncatedCount: z.number(),
  fullLogUrl: z.string(),
});

export const releaseInfoSchema = z.object({
  version: z.string(),
  releaseDate: z.string().optional(),
  changelog: changelogSchema.nullable().optional(),
});

export const updaterSnapshotSchema = z.object({
  state: updaterStateSchema,
  version: z.string().optional(),
  /** 当前运行版本：主进程 app.getVersion() 注入；老主进程缺省时渲染端不展示版本行 */
  currentVersion: z.string().optional(),
  releaseDate: z.string().optional(),
  /** null = 正在抓取；undefined = 两源均不可用 */
  changelog: changelogSchema.nullable().optional(),
  progress: updaterProgressSchema.nullable().optional(),
  error: z.string().nullable().optional(),
  code: z.string().nullable().optional(),
});

/**
 * 「检查更新」的触发来源：由调用方显式声明，主进程不从 AsyncLocalStorage 上下文反推。
 * 反推必然误判——托盘菜单同样是用户动作，它的点击回调却不在任何 invoke 链内；
 * 而「开窗即查」是背景性质，反倒跑在 IPC 链里。
 *
 * - `window-auto`：更新窗口打开即查（用户没点，但确实走 IPC）
 * - `window-manual`：窗口内点「检查更新」
 * - `tray`：托盘菜单点「检查更新」
 *
 * 启动静默检查不在本枚举内：它是独立方法 `checkSilently()`，语义为「吞掉错误、不打扰用户」，
 * 与 `check()` 的错误处理不是同一件事。
 */
export const updaterCheckSourceSchema = z.enum(['window-auto', 'window-manual', 'tray']);

/**
 * 窗口侧能发起的检查来源。托盘来源只在主进程内部产生（`tray.module.ts` 直接调
 * `service.check('tray')`），不进 IPC 契约：渲染层误标成 tray 只会静默丢掉 traceId，
 * 不如让 handleTraced 的 schema 当场拒掉。它同时也是「谁能把 traceId 带到上游」的白名单。
 */
export const updaterWindowCheckSourceSchema = updaterCheckSourceSchema.exclude(['tray']);

export const updaterCheckInputSchema = z.object({
  source: updaterWindowCheckSourceSchema,
});

export type UpdaterCheckSource = z.infer<typeof updaterCheckSourceSchema>;
export type UpdaterCheckInput = z.infer<typeof updaterCheckInputSchema>;

export const updaterMockActionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('state'),
    payload: updaterSnapshotSchema,
  }),
  z.object({
    type: z.literal('idle'),
  }),
  z.object({
    type: z.literal('checking'),
  }),
  z.object({
    type: z.literal('available'),
    version: z.string().default('2.0.0'),
    releaseDate: z.string().optional(),
    changelog: changelogSchema.nullable().optional(),
  }),
  z.object({
    type: z.literal('progress'),
    percent: z.number(),
    bytesPerSecond: z.number().optional(),
    transferred: z.number().optional(),
    total: z.number().optional(),
  }),
  z.object({
    type: z.literal('downloaded'),
  }),
  z.object({
    type: z.literal('cancelled'),
  }),
  z.object({
    type: z.literal('up-to-date'),
  }),
  z.object({
    type: z.literal('error'),
    message: z.string().default('Failed to download update'),
    code: z.string().nullable().optional(),
  }),
]);
