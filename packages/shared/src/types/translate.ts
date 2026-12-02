import type {
  DictEntry,
  SentenceTranslationResult,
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

export interface TranslationErrorEvent {
  requestId: string;
  error: string;
  code?: string;
}
