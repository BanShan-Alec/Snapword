import type { CardOpenInHomeInput } from '@app/shared/schemas/card';
import type {
  HistoryAbortReason,
  HistoryStatus,
  TranslationHistoryItem,
} from '@app/shared/schemas/history';
import type { TranslationResult } from '@app/shared/types/translate';
import { normalizeHistoryAbortReason } from '@/lib/history-preview';

/**
 * 主窗口翻译请求生命周期判定（spec #93）。
 *
 * `useTranslation` 里三条最容易写错的判据收敛在此，保持纯函数、零 IPC、零 React：
 * 1. 划词卡片「在主窗口打开」时，哪些载荷才算可续接的在途请求；
 * 2. 交接瞬间主进程可能刚好完成并落库（事件已错过），如何用 `history.get({ id })`
 *    做幂等回填，且不覆盖已被后续流式事件推进的最新状态；
 * 3. 点开历史记录时该不该带终止原因提示条。
 */

/**
 * 交接载荷里可续接的在途 `requestId`：必须同时 `inFlight` 且携带 `requestId`。
 *
 * 只带 `requestId` 而 `inFlight` 缺失/false，说明卡片交接时请求已结束（结果已随载荷下发），
 * 此时绑定 id 只会让主窗口错等一个永不再来的 FINISH。
 */
export function resolveHandoffRequestId(payload: CardOpenInHomeInput): string | null {
  if (!payload.inFlight) return null;
  return payload.requestId ?? null;
}

export type HandoffBackfillOutcome =
  | { kind: 'ignore' }
  | { kind: 'applied'; status: HistoryStatus; result: TranslationResult };

/**
 * 交接竞态回填判定。
 *
 * - `items` 里没有该 `requestId`（含空数组）：**正常路径**——缓存命中的翻译不写历史，
 *   或请求仍在途，后续 FINISH 会照常抵达，因此既不报错也不结束 Loading；
 * - 已命中但 `activeRequestId` 已不是该 id：说明期间收到了流式事件 / 终止广播 / 新请求，
 *   最新状态优先级更高，绝不用历史回填覆盖。
 */
export function decideHandoffBackfill(params: {
  items: readonly TranslationHistoryItem[] | undefined | null;
  requestId: string;
  activeRequestId: string | null;
}): HandoffBackfillOutcome {
  const { items, requestId, activeRequestId } = params;
  if (activeRequestId !== requestId) return { kind: 'ignore' };
  const hit = items?.find((item) => item.id === requestId);
  if (!hit) return { kind: 'ignore' };
  return { kind: 'applied', status: hit.status ?? 'completed', result: hit.result };
}

/**
 * 点开历史记录时的终止原因归一：
 * 仅 `status === 'aborted'` 带原因（缺省旧记录按用户手动停止），其余一律 null。
 */
export function resolveHistoryReplayFlags(item: TranslationHistoryItem): {
  abortReason: HistoryAbortReason | null;
} {
  if (item.status !== 'aborted') return { abortReason: null };
  // 归一逻辑只在 `lib/history-preview.ts` 有一份：缺省旧记录按 `user_stopped` 解释
  return { abortReason: normalizeHistoryAbortReason(item.abortReason) };
}
