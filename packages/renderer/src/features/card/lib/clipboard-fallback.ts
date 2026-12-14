import type { ClipboardFallbackSnapshot } from '@app/shared/types/card';
import { t } from '@lingui/core/macro';
import { clipboardFallbackHint } from './notice-copy';

/**
 * 「读取剪贴板」按钮的裁决结果：能译就直接开译，不能译就只更新卡内联提示（不关窗）。
 * 纯函数零 IPC、零 React，hook 与无头单测共用同一份判据。
 */
export type ClipboardFallbackDecision =
  | { kind: 'translate'; text: string }
  | { kind: 'hint'; hint: string };

export function decideClipboardFallback(
  snapshot: ClipboardFallbackSnapshot | null | undefined,
): ClipboardFallbackDecision {
  if (!snapshot) {
    return { kind: 'hint', hint: clipboardFallbackHint('empty') };
  }
  // 只有 ready_preview 携带完整待译文本；其余三态都是「不可译」引导
  if (snapshot.status === 'ready_preview' && snapshot.text) {
    return { kind: 'translate', text: snapshot.text };
  }
  return { kind: 'hint', hint: clipboardFallbackHint(snapshot.status) };
}

/** 读取通道异常时的统一兜底提示（隐私红线：绝不回显剪贴板内容或异常详情） */
export function clipboardReadFailedHint(): string {
  return t`读取剪贴板失败，请重试`;
}
