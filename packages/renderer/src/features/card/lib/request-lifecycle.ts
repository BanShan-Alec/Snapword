/**
 * 卡片请求生命周期裁决（spec #93 §3 / §5.5）。
 *
 * 卡片不再在关窗 / 切主窗口时中止在途请求，因此「什么时候该主动 abort 上一条」
 * 必须只有一个判据：**是否真的是另一个任务**。纯函数零 IPC、零 React，供 hook 与无头单测共用。
 */

export interface CardRequestSnapshot {
  /** 当前在途请求 id；null 表示无在途请求 */
  requestId: string | null;
  text: string;
  context: string;
  mode: 'word' | 'sentence';
}

export interface CardRequestTarget {
  text: string;
  context: string;
  mode: 'word' | 'sentence';
}

export interface SupersedeDecisionInput {
  active: CardRequestSnapshot;
  next: CardRequestTarget;
  /** 显式「重译」/「重试」：强制绕过在途合并与 LRU 缓存，必然取代旧任务 */
  bypassCache?: boolean;
}

/**
 * 折叠空白后比较：与主进程 dedupeKey 的 `text.trim()` 口径同构，
 * 避免「同内容但首尾空格 / 换行不同」被误判成新任务而白杀一次请求。
 */
function normalize(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/**
 * 发起新翻译前是否应以 `reason: 'superseded'` 中止卡片上一条在途请求。
 *
 * - 无在途请求 → false；
 * - `bypassCache`（用户显式重译/重试）→ true，即使内容完全相同也要真正重新请求；
 * - 归一化文本 + 语境 + 模式全同 → false，交给主进程 Single-Flight 合并并复用既有 requestId；
 * - 其余（内容/语境/模式任一变化）→ true，先止损再发新请求。
 */
export function shouldSupersedeActiveRequest(input: SupersedeDecisionInput): boolean {
  const { active, next, bypassCache } = input;
  if (!active.requestId) return false;
  if (bypassCache) return true;
  return !(
    normalize(active.text) === normalize(next.text) &&
    normalize(active.context) === normalize(next.context) &&
    active.mode === next.mode
  );
}

export interface TranslationEventOwnershipInput {
  /** 推送事件携带的 requestId */
  eventRequestId: string;
  /** 卡片当前持有的在途 requestId */
  activeRequestId: string | null;
  /** 是否正在等待 `translation.translate` 返回 requestId */
  awaitingRequestId: boolean;
}

/**
 * 流式事件是否归属本卡片当前任务。
 *
 * 两条错位必须同时兼容（否则会卡在骨架屏或让旧任务串进新卡片）：
 * 1. **缓存命中**：主进程先 `queueMicrotask` 推 `FINISH`，再返回 `requestId`——
 *    终态事件到达时在途引用尚未赋值，但此刻卡片只可能有一个在途任务，理应认领；
 * 2. **跨窗口 Single-Flight 合并**：快照回放同样早于 `requestId` 返回。
 *
 * 但一旦已有在途 id（合并命中保持旧 id 不变），就不再靠「唯一在途」猜测，
 * 只认身份匹配，避免被取代旧任务的迟到事件污染。
 */
export function shouldHandleTranslationEvent(input: TranslationEventOwnershipInput): boolean {
  if (input.eventRequestId === input.activeRequestId) return true;
  return input.awaitingRequestId && input.activeRequestId === null;
}
