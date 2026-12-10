import type {
  DictEntry,
  SentenceTranslationResult,
  TranslationAbortReason,
  WordTranslationResult,
} from '../schemas/translate';

export type TranslationResult =
  | { mode: 'word'; data: WordTranslationResult }
  | { mode: 'sentence'; data: SentenceTranslationResult };

export type WordLookupPhase = 'idle' | 'local_ready' | 'decided' | 'fallback';

export interface TranslationChunkEvent {
  requestId: string;
  chunk: string;
}

export interface TranslationLocalReadyEvent {
  requestId: string;
  entry: DictEntry;
  contextSnippet?: string | null;
}

export interface TranslationDecidedEvent {
  requestId: string;
  contextSense: string | null;
  matchedIndex: number | null;
  offline?: boolean;
  confidence?: number;
  contextSnippet?: string | null;
}

export interface TranslationFinishEvent {
  requestId: string;
  result: TranslationResult;
}

/**
 * 「一停全停」终止广播（spec #93）：任意窗口点击「停止」或同窗口发起新翻译取代旧任务时，
 * 主进程向所有附着该 requestId 的窗口同步派发，各端据此进入已停止态并保留已输出片段。
 */
export interface TranslationAbortedEvent {
  requestId: string;
  /** 与 `translationAbortReasonSchema` / 「translation.abort」入参同一枚举真源 */
  reason: TranslationAbortReason;
}

export interface TranslationErrorEvent {
  requestId: string;
  error: string;
  code?: string;
}
