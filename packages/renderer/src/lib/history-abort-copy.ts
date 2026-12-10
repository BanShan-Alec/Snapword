import type { HistoryAbortReason } from '@app/shared/schemas/history';
import { t } from '@lingui/core/macro';
import { normalizeHistoryAbortReason } from './history-preview';

/**
 * 终止原因文案的唯一产出点（spec #93 §3）。
 *
 * 「因发起新翻译已终止 / 用户手动停止」此前在结果区、侧栏「最近翻译」与命令面板
 * 「历史」各写一遍，改一处文案就会漏掉另外两处。文案随语言切换，故 lingui 的 `t` 宏
 * 留在这里（编译期宏，非运行时 lingui），消费方（`.tsx`）只调函数、不再内联字符串。
 */

export interface HistoryAbortCopy {
  /** `abortReason === 'superseded'` */
  superseded: string;
  /** `abortReason === 'user_stopped'`（旧记录缺省亦按此解释） */
  userStopped: string;
}

/** 列表摘要用的终止文案（`formatHistoryPreview` 的第二入参） */
export function historyAbortText(): HistoryAbortCopy {
  return {
    superseded: t`因发起新翻译已终止`,
    userStopped: t`用户手动停止`,
  };
}

/** 单条终止原因文案（结果区提示条 / 列表摘要共用同一份字面量） */
export function abortReasonLabel(reason: HistoryAbortReason | null | undefined): string {
  const copy = historyAbortText();
  return normalizeHistoryAbortReason(reason) === 'superseded' ? copy.superseded : copy.userStopped;
}
