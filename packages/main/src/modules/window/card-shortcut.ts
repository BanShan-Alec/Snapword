/**
 * 语言与选区/剪贴板文本校验调度器 (FR-11, RC-09, IA-23/24, spec #93 §3)
 */

import {
  CLIPBOARD_AUTO_TRANSLATE_MAX_CHARS,
  CLIPBOARD_PREVIEW_MAX_CHARS,
  type ClipboardFallbackMode,
} from '@app/shared/constants/preferences';
import { isWordCandidate } from '@app/shared/schemas/translate';
import type { ClipboardFallbackSnapshot } from '@app/shared/types/card';

/**
 * 可翻译文本硬上限（字符）：单点真源。
 * 与 `selectionPayloadSchema.text` / `translationInputSchema.text` 的 20000 同值，
 * `resolveSelectionDispatch` 与 `evaluateClipboardFallback` 必须共用本常量，禁止各自散写。
 */
export const MAX_TRANSLATABLE_CHARS = 20000;

/** 判定「以英文为主」的英文字符占比下限 */
export const DEFAULT_ENGLISH_MIN_RATIO = 0.3;

export function isEnglishText(text: string, minRatio = DEFAULT_ENGLISH_MIN_RATIO): boolean {
  if (!text) return false;
  const nonWhitespace = text.replace(/\s+/g, '');
  if (nonWhitespace.length === 0) return false;
  const englishChars = text.match(/[a-zA-Z]/g) || [];
  return englishChars.length / nonWhitespace.length >= minRatio;
}

export interface SelectionDispatchResult {
  action: 'notice' | 'translate';
  notice?: string;
  mode?: 'word' | 'sentence';
}

export function resolveSelectionDispatch(
  text: string | null | undefined,
  minRatio = DEFAULT_ENGLISH_MIN_RATIO,
): SelectionDispatchResult {
  if (!text?.trim()) {
    return {
      action: 'notice',
      notice: '未获取到选中文本',
    };
  }

  const trimmed = text.trim();

  if (!isEnglishText(trimmed, minRatio)) {
    return {
      action: 'notice',
      notice: '当前仅支持英文翻译',
    };
  }

  if (trimmed.length > MAX_TRANSLATABLE_CHARS) {
    return {
      action: 'notice',
      notice: `已选 ${trimmed.length.toLocaleString()} 字，超过 20,000 上限`,
    };
  }

  const isWord = isWordCandidate(trimmed);

  return {
    action: 'translate',
    mode: isWord ? 'word' : 'sentence',
  };
}

/**
 * 剪贴板兜底评估结果：
 * - `auto_translate` 命中「自动开译」时不下发快照，而是直接以 `inputSource: 'clipboard'` 发起翻译，
 *   故本变体额外携带推导出的 `word` / `sentence` 模式；
 * - 其余分支即渲染层引导态快照 `ClipboardFallbackSnapshot`（与 `@app/shared` 契约同构）。
 */
export type ClipboardFallbackEvaluation =
  | { status: 'auto_translate'; text: string; mode: 'word' | 'sentence'; charCount: number }
  | ClipboardFallbackSnapshot;

/** 折叠空白并截断到 `CLIPBOARD_PREVIEW_MAX_CHARS`，供卡片内 1–2 行摘要展示 */
function buildClipboardPreview(text: string): string {
  const singleLine = text.replace(/\s+/g, ' ').trim();
  if (singleLine.length <= CLIPBOARD_PREVIEW_MAX_CHARS) return singleLine;
  return `${singleLine.slice(0, CLIPBOARD_PREVIEW_MAX_CHARS)}…`;
}

/**
 * 评估剪贴板文本能否进入翻译，并给出引导态快照（spec #93 §3）。
 *
 * 判定顺序：空 → 非英文 → 超硬上限 → 自动开译（仅 `auto` 且 ≤ 2,000 字）→ 预览确认。
 * `mode === 'auto'` 但超过防呆上限时回落 `ready_preview` 并标注 `length_limit`。
 *
 * 隐私红线：本函数只做纯计算，调用方严禁把 `rawText` 落日志（仅可记 `status` 与 `charCount`）。
 */
export function evaluateClipboardFallback(
  rawText: string,
  mode: ClipboardFallbackMode,
  minRatio = DEFAULT_ENGLISH_MIN_RATIO,
): ClipboardFallbackEvaluation {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { status: 'empty', charCount: 0 };
  }

  if (!isEnglishText(trimmed, minRatio)) {
    return { status: 'non_english', charCount: trimmed.length };
  }

  if (trimmed.length > MAX_TRANSLATABLE_CHARS) {
    return { status: 'too_long', charCount: trimmed.length };
  }

  if (mode === 'auto' && trimmed.length <= CLIPBOARD_AUTO_TRANSLATE_MAX_CHARS) {
    return {
      status: 'auto_translate',
      text: trimmed,
      mode: isWordCandidate(trimmed) ? 'word' : 'sentence',
      charCount: trimmed.length,
    };
  }

  return {
    status: 'ready_preview',
    text: trimmed,
    preview: buildClipboardPreview(trimmed),
    charCount: trimmed.length,
    ...(mode === 'auto' ? { autoDowngradedReason: 'length_limit' as const } : {}),
  };
}
