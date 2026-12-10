import type { CaptureErrorCode, SelectionPayload } from '../schemas/capture';

/**
 * 卡片输入来源（spec #93）：划词选区 / 划词失效后由用户显式触发的剪贴板兜底。
 * `clipboard` 时卡片顶栏展示轻量「剪贴板」来源徽标。
 */
export type CardInputSource = 'selection' | 'clipboard';

/**
 * 剪贴板兜底评估结果的状态（引导态四类，spec #93 §1）：
 * - `empty`：剪贴板无可用文本；
 * - `non_english`：文本英文占比不达标，不进入翻译；
 * - `too_long`：超出硬上限（20000 字），拒绝读取；
 * - `ready_preview`：可翻译，等待用户确认（含 auto 模式超过 2000 字防呆回落）。
 * 「自动开译」命中时不下发本快照，而是直接以 `inputSource: 'clipboard'` 发起翻译。
 */
export type ClipboardFallbackStatus = 'empty' | 'non_english' | 'too_long' | 'ready_preview';

/** 剪贴板兜底评估快照：随卡片动作下发渲染层，内容仅用于卡片内展示，禁止落日志 */
export interface ClipboardFallbackSnapshot {
  status: ClipboardFallbackStatus;
  /** 截断后的 1–2 行摘要（已按 CLIPBOARD_PREVIEW_MAX_CHARS 截断） */
  preview?: string;
  /** 完整待翻译文本（仅 ready_preview 时提供） */
  text?: string;
  /** 原始文本字符数（供卡片展示「N 字」） */
  charCount?: number;
  /** 自动开译模式下因长度防呆回落预览时置 'length_limit' */
  autoDowngradedReason?: 'length_limit';
}

export interface CardActionPayload {
  action: 'translate' | 'notice';
  text?: string;
  context?: string;
  mode?: 'word' | 'sentence';
  notice?: string;
  selection?: SelectionPayload;
  /** 划词失效的具体原因码（notice 态差异化提示用，spec #93 §1） */
  failureCode?: CaptureErrorCode;
  /** 取词时前台进程名（失败原因提示用） */
  processName?: string;
  /** 本次内容来源：划词选区 / 剪贴板兜底 */
  inputSource?: CardInputSource;
  /** 剪贴板兜底评估结果（引导态与预览确认态携带） */
  clipboardFallback?: ClipboardFallbackSnapshot;
}
