/**
 * 语言与选区/剪贴板文本校验调度器 (FR-11, RC-09, IA-23/24, spec #93 §3)
 */

import {
  CLIPBOARD_AUTO_TRANSLATE_MAX_CHARS,
  CLIPBOARD_PREVIEW_MAX_CHARS,
  type ClipboardFallbackMode,
  MAX_TRANSLATABLE_CHARS,
  MAX_TRANSLATABLE_CHARS_LABEL,
} from '@app/shared/constants/preferences';
import { isWordCandidate } from '@app/shared/schemas/translate';
import type { ClipboardFallbackSnapshot } from '@app/shared/types/card';

/** 判定「以英文为主」的英文字符占比下限 */
export const DEFAULT_ENGLISH_MIN_RATIO = 0.3;

export function isEnglishText(text: string, minRatio = DEFAULT_ENGLISH_MIN_RATIO): boolean {
  if (!text) return false;
  const nonWhitespace = text.replace(/\s+/g, '');
  if (nonWhitespace.length === 0) return false;
  const englishChars = text.match(/[a-zA-Z]/g) || [];
  return englishChars.length / nonWhitespace.length >= minRatio;
}

/**
 * 可翻译性判定结果：四档互斥。
 * `ok` 额外携带 trim 后文本与推导出的 `word` / `sentence` 模式。
 */
export type TranslatableAssessment =
  | { kind: 'empty' }
  | { kind: 'non_english'; charCount: number }
  | { kind: 'too_long'; charCount: number }
  | { kind: 'ok'; text: string; charCount: number; mode: 'word' | 'sentence' };

/**
 * 「这段文本能不能译」的唯一判据链（选区调度与剪贴板兜底共用一份实现）。
 *
 * 顺序：空 → 超长 → 非英文 → 可译。
 * 长度先于英文占比是刻意的：超过硬上限已是终态（用户步骤相同——重新复制更短片段），
 * 提前拒绝可避免对数十 KB 文本先跑一遍 `replace(/\s+/g)` + `match(/[a-zA-Z]/g)` 的全量分配。
 */
export function assessTranslatableText(
  text: string | null | undefined,
  minRatio = DEFAULT_ENGLISH_MIN_RATIO,
): TranslatableAssessment {
  const trimmed = text?.trim() ?? '';
  if (!trimmed) return { kind: 'empty' };

  const charCount = trimmed.length;
  if (charCount > MAX_TRANSLATABLE_CHARS) return { kind: 'too_long', charCount };

  if (!isEnglishText(trimmed, minRatio)) return { kind: 'non_english', charCount };

  return {
    kind: 'ok',
    text: trimmed,
    charCount,
    mode: isWordCandidate(trimmed) ? 'word' : 'sentence',
  };
}

export interface SelectionDispatchResult {
  action: 'notice' | 'translate';
  notice?: string;
  mode?: 'word' | 'sentence';
}

/** 选区文本分发：只做「判定结果 → 卡片动作」的映射，判据全在 `assessTranslatableText` */
export function resolveSelectionDispatch(
  text: string | null | undefined,
  minRatio = DEFAULT_ENGLISH_MIN_RATIO,
): SelectionDispatchResult {
  const assessment = assessTranslatableText(text, minRatio);

  switch (assessment.kind) {
    case 'empty':
      return { action: 'notice', notice: '未获取到选中文本' };
    case 'too_long':
      return {
        action: 'notice',
        notice: `已选 ${assessment.charCount.toLocaleString('en-US')} 字，超过 ${MAX_TRANSLATABLE_CHARS_LABEL} 上限`,
      };
    case 'non_english':
      return { action: 'notice', notice: '当前仅支持英文翻译' };
    default:
      return { action: 'translate', mode: assessment.mode };
  }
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

/**
 * 空白字符判定：直接复用 `\s` 语义（含 `\u00A0` / `\u2028` / `\u2029` / `\u3000` 等 Unicode 空白）。
 *
 * 手写枚举只能覆盖 ASCII 六种空白，会漏掉网页复制最常见的 `\u00A0`（不换行空格），
 * 与旧实现 `replace(/\s+/g, ' ')` 分叉。单字符正则开销可忽略（每字符一次 test）。
 */
function isWhitespaceChar(ch: string): boolean {
  return /\s/.test(ch);
}

/**
 * 折叠空白并截断到 `CLIPBOARD_PREVIEW_MAX_CHARS`，供卡片内 1–2 行摘要展示。
 *
 * 逐字符扫描就地折叠，只累积前 `CLIPBOARD_PREVIEW_MAX_CHARS` 个字符：不先对整串做一次
 * `replace(/\s+/g, ' ')` 全量分配（数十 KB 文本上是一次可避免的内存峰值），
 * 输出与旧实现一致：首尾无空白、连续空白折叠为单空格、超长截断加 `…`。
 */
function buildClipboardPreview(text: string): string {
  const max = CLIPBOARD_PREVIEW_MAX_CHARS;
  let preview = '';
  // 已扫到空白但尚未落字：等下一个非空白字符来临时才补一个单空格（首部空白直接丢弃）
  let pendingSpace = false;
  let truncated = false;

  for (let index = 0; index < text.length; index += 1) {
    const ch = text.charAt(index);
    if (isWhitespaceChar(ch)) {
      if (preview.length > 0) pendingSpace = true;
      continue;
    }
    if (pendingSpace) {
      if (preview.length >= max) {
        truncated = true;
        break;
      }
      preview += ' ';
      pendingSpace = false;
    }
    if (preview.length >= max) {
      truncated = true;
      break;
    }
    preview += ch;
  }

  return truncated ? `${preview}…` : preview;
}

/**
 * 评估剪贴板文本能否进入翻译，并给出引导态快照（spec #93 §3）。
 *
 * 判据链复用 `assessTranslatableText`，本函数只做「可译 → 自动开译 / 预览确认」的映射：
 * `mode === 'auto'` 且 ≤ 2,000 字自动开译；`auto` 但超防呆阈值回落 `ready_preview`
 * 并标注 `length_limit`。
 *
 * 隐私红线：本函数只做纯计算，调用方严禁把 `rawText` 落日志（仅可记 `status` 与 `charCount`）。
 */
export function evaluateClipboardFallback(
  rawText: string,
  mode: ClipboardFallbackMode,
  minRatio = DEFAULT_ENGLISH_MIN_RATIO,
): ClipboardFallbackEvaluation {
  const assessment = assessTranslatableText(rawText, minRatio);

  switch (assessment.kind) {
    case 'empty':
      return { status: 'empty', charCount: 0 };
    case 'non_english':
      return { status: 'non_english', charCount: assessment.charCount };
    case 'too_long':
      return { status: 'too_long', charCount: assessment.charCount };
    default: {
      const { text, charCount, mode: inferredMode } = assessment;
      if (mode === 'auto' && charCount <= CLIPBOARD_AUTO_TRANSLATE_MAX_CHARS) {
        return { status: 'auto_translate', text, mode: inferredMode, charCount };
      }
      return {
        status: 'ready_preview',
        text,
        preview: buildClipboardPreview(text),
        charCount,
        ...(mode === 'auto' ? { autoDowngradedReason: 'length_limit' as const } : {}),
      };
    }
  }
}
