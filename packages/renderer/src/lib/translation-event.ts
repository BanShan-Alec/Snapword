/**
 * 翻译流式事件归属判据（spec #93 §3 / §5.5）。
 *
 * 主进程存在两类「推送早于 `IPC_CHANNELS.TRANSLATION_TRANSLATE` 返回 `requestId`」的时序：
 * 1. **缓存命中**：先 `queueMicrotask` 推 `FINISH`，再返回新 `requestId`；
 * 2. **Single-Flight 在途合并**：先回放进度快照（`localReady` → `decided` → `chunk`），再返回既有 id。
 *
 * 纯身份匹配（`event.requestId === activeRequestIdRef.current`）在这两种时序下必然丢事件，
 * 表现为骨架屏 / Loading 永久不落地。故卡片（`features/card`）与主窗口（`features/translation`）
 * 共用本判据：钩子层唯一职责是维护 `activeRequestId` 与 `awaitingRequestId` 两个引用。
 *
 * 纯函数零 IPC、零 React，供两个 feature 的 hook 与无头单测共用（Feature 间禁止互相 import，
 * 第二个消费者出现后按 `AGENTS.md` §1「所有权原则」上提到跨域 `lib/`）。
 */

export interface TranslationEventOwnershipInput {
  /** 推送事件携带的 requestId */
  eventRequestId: string;
  /** 当前持有的在途 requestId；null 表示尚未赋值 */
  activeRequestId: string | null;
  /** 是否正在等待 `IPC_CHANNELS.TRANSLATION_TRANSLATE` 返回 requestId */
  awaitingRequestId: boolean;
}

/**
 * 流式事件是否归属当前任务。
 *
 * - 身份匹配 → 直接认领；
 * - 等待期且尚无在途 id → 认领「未知 id」，兜住缓存命中与合并回放；
 * - 其余一律忽略：一旦已有在途 id（合并命中保持旧 id 不变）或不在等待期，
 *   就不再用「唯一在途」猜测，避免被取代旧任务的迟到事件污染。
 */
export function shouldHandleTranslationEvent(input: TranslationEventOwnershipInput): boolean {
  if (input.eventRequestId === input.activeRequestId) return true;
  return input.awaitingRequestId && input.activeRequestId === null;
}
