import { z } from 'zod';
import { ErrorCode, type ErrorCodeType } from '../constants/error-codes';
import { modelRefSchema } from './model-providers';

/**
 * 浏览器扩展桥接协议（B-13）的跨端契约单一事实源。
 *
 * 契约文档：docs/contracts/extension-bridge.md
 * 上游决策：docs/adr/0014-extension-and-page-translation.md
 *
 * 约束：本文件必须保持浏览器安全（不得引入 Node 内置模块），因为扩展与主进程共用同一份校验。
 */
export const EXTENSION_BRIDGE_PROTOCOL_VERSION = '1.0' as const;

/** 单个请求分段长度上限（B-04 §9.1），与桌面端同值。 */
export const EXTENSION_BRIDGE_MAX_SEGMENT_CHARS = 1500 as const;

/** 一轮网页翻译「每次触发」的账户护栏，见 B-04 §9.2。 */
export const EXTENSION_BRIDGE_PAGE_MAX_CHARS = 20000 as const;
export const EXTENSION_BRIDGE_PAGE_MAX_SEGMENTS = 15 as const;

/** 主进程对单连接在途请求的防呆上限（B-13 §9）。 */
export const EXTENSION_BRIDGE_MAX_INFLIGHT = 8 as const;

/** 扩展侧同一时刻在途 `translate.segment` 上限（B-13 §9 / B-04 §9.1）。 */
export const EXTENSION_BRIDGE_MAX_CONCURRENT_SEGMENTS = 3 as const;

/** 收到 `BRIDGE_BUSY` 后扩展侧的重试退避时长（B-13 §9）。 */
export const EXTENSION_BRIDGE_BUSY_BACKOFF_MS = 500 as const;

/**
 * B-13 §5 协议版本格式（major.minor）：保留 major 协商与 minor 兼容空间，
 * 不在此处写死 literal('1.0')，由握手处理器按 major 比对返回 compatible: false。
 */
export const bridgeProtocolVersionSchema = z
  .string()
  .regex(/^\d+\.\d+$/, '协议版本必须符合 major.minor 格式');

/** 握手与会话 */
export const bridgeHelloSchema = z.object({
  type: z.literal('bridge.hello'),
  protocol: bridgeProtocolVersionSchema,
  extensionVersion: z.string().min(1),
});
export type BridgeHello = z.infer<typeof bridgeHelloSchema>;

export const extensionBridgeCapabilitySchema = z.enum(['translate', 'history']);
export type ExtensionBridgeCapability = z.infer<typeof extensionBridgeCapabilitySchema>;

export const bridgeWelcomeSchema = z.object({
  type: z.literal('bridge.welcome'),
  protocol: bridgeProtocolVersionSchema,
  appVersion: z.string().min(1),
  capabilities: z.array(extensionBridgeCapabilitySchema),
  compatible: z.boolean().optional(),
});
export type BridgeWelcome = z.infer<typeof bridgeWelcomeSchema>;

/** 翻译请求 */
export const translateSegmentSchema = z.object({
  type: z.literal('translate.segment'),
  requestId: z.string().min(1),
  text: z.string().min(1).max(EXTENSION_BRIDGE_MAX_SEGMENT_CHARS),
  options: z
    .object({
      personaId: z.string().max(64).nullable().optional(),
      modelOverride: modelRefSchema.optional(),
    })
    .optional(),
});
export type TranslateSegment = z.infer<typeof translateSegmentSchema>;

export const translateChunkSchema = z.object({
  type: z.literal('translate.chunk'),
  requestId: z.string().min(1),
  seq: z.number().int().nonnegative(),
  delta: z.string(),
});
export type TranslateChunk = z.infer<typeof translateChunkSchema>;

export const translateDoneSchema = z.object({
  type: z.literal('translate.done'),
  requestId: z.string().min(1),
  text: z.string(),
  /** 命中译文缓存时为 true：该段未产生上游请求与费用。 */
  fromCache: z.boolean(),
  usage: z.object({
    estimated: z.literal(true),
    promptChars: z.number().int().nonnegative(),
    outputChars: z.number().int().nonnegative(),
  }),
});
export type TranslateDone = z.infer<typeof translateDoneSchema>;

const errorCodeValues = Object.values(ErrorCode) as [ErrorCodeType, ...ErrorCodeType[]];

export const translateErrorSchema = z.object({
  type: z.literal('translate.error'),
  requestId: z.string().min(1),
  code: z.enum(errorCodeValues),
  message: z.string(),
  retryable: z.boolean(),
});
export type TranslateError = z.infer<typeof translateErrorSchema>;

export const translateAbortSchema = z.object({
  type: z.literal('translate.abort'),
  requestId: z.string().min(1),
});
export type TranslateAbort = z.infer<typeof translateAbortSchema>;

/** 历史记账（先记 running，收尾更新终态；见 B-13 §7.6） */
export const historyRecordStatusSchema = z.enum([
  'running',
  'ok',
  'partial',
  'aborted',
  'limit-reached',
]);
export type HistoryRecordStatus = z.infer<typeof historyRecordStatusSchema>;

export const historyRecordSchema = z.object({
  type: z.literal('history.record'),
  /** 扩展生成的稳定记录 ID；同一 ID 的多次提交为 upsert。 */
  recordId: z.string().min(1),
  url: z.string().min(1).max(2048),
  title: z.string().max(200),
  chars: z.number().int().nonnegative(),
  segments: z.number().int().nonnegative(),
  estimatedTokens: z.number().int().nonnegative(),
  cacheHits: z.number().int().nonnegative(),
  status: historyRecordStatusSchema,
  triggerCount: z.number().int().positive(),
});
export type HistoryRecord = z.infer<typeof historyRecordSchema>;

/** 扩展 → 主进程的入站消息（主进程按此校验，见 B-13 §12）。 */
export const extensionToAppMessageSchema = z.discriminatedUnion('type', [
  bridgeHelloSchema,
  translateSegmentSchema,
  translateAbortSchema,
  historyRecordSchema,
]);
export type ExtensionToAppMessage = z.infer<typeof extensionToAppMessageSchema>;

/** 主进程 → 扩展的出站消息。 */
export const appToExtensionMessageSchema = z.discriminatedUnion('type', [
  bridgeWelcomeSchema,
  translateChunkSchema,
  translateDoneSchema,
  translateErrorSchema,
]);
export type AppToExtensionMessage = z.infer<typeof appToExtensionMessageSchema>;
