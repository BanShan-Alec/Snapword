import type { VocabularyRecordDto } from '@app/shared/schemas/vocabulary';
import { normalizeMatchKey } from '@/lib/text-match';

export type VocabSubView = 'words' | 'glossary';
export type VocabTagFilter = 'all' | 'untagged' | string;
export type VocabSortMode = 'time' | 'alpha';

export const VOCAB_TAB_STORAGE_KEY = 'snapword:vocab-tab';
export const VOCAB_TAB_EVENT = 'snapword:navigate-vocab-tab';
export const VOCAB_FOCUS_STORAGE_KEY = 'snapword:vocab-focus';
export const VOCAB_FOCUS_EVENT = 'snapword:navigate-vocab-focus';

export const MAX_TAGS_PER_WORD = 5;
export const MAX_TAG_LENGTH = 32;

export interface VocabFocusPayload {
  id?: number;
  word?: string;
}

export interface TagStatItem {
  tag: string;
  count: number;
}

export interface VocabTagStats {
  totalCount: number;
  untaggedCount: number;
  tagCounts: TagStatItem[];
}

export function parseVocabSubView(value: unknown): VocabSubView | null {
  if (value === 'words' || value === 'glossary') {
    return value;
  }
  return null;
}

export function readAndClearVocabTab(
  storage?: Pick<Storage, 'getItem' | 'removeItem'>,
): VocabSubView {
  try {
    const store = storage ?? window.sessionStorage;
    const raw = store.getItem(VOCAB_TAB_STORAGE_KEY);
    if (raw !== null) {
      store.removeItem(VOCAB_TAB_STORAGE_KEY);
    }
    return parseVocabSubView(raw) ?? 'words';
  } catch {
    return 'words';
  }
}

export function readAndClearVocabFocus(
  storage?: Pick<Storage, 'getItem' | 'removeItem'>,
): VocabFocusPayload | null {
  try {
    const store = storage ?? window.sessionStorage;
    const raw = store.getItem(VOCAB_FOCUS_STORAGE_KEY);
    if (!raw) return null;
    store.removeItem(VOCAB_FOCUS_STORAGE_KEY);
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return null;
    const obj = parsed as { id?: unknown; word?: unknown };
    const id = typeof obj.id === 'number' && Number.isFinite(obj.id) ? obj.id : undefined;
    const word = typeof obj.word === 'string' && obj.word.trim() ? obj.word.trim() : undefined;
    if (id === undefined && word === undefined) return null;
    return { id, word };
  } catch {
    return null;
  }
}

export function computeTagStats(words: readonly VocabularyRecordDto[]): VocabTagStats {
  const counts = new Map<string, number>();
  let untaggedCount = 0;

  for (const item of words) {
    if (item.tags.length === 0) {
      untaggedCount += 1;
      continue;
    }
    const seen = new Set<string>();
    for (const tag of item.tags) {
      if (!seen.has(tag)) {
        seen.add(tag);
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
  }

  const tagCounts = Array.from(counts.entries())
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));

  return {
    totalCount: words.length,
    untaggedCount,
    tagCounts,
  };
}

export function filterVocabularyWords(
  words: readonly VocabularyRecordDto[],
  options: {
    tagFilter: VocabTagFilter;
    search: string;
    sort: VocabSortMode;
  },
): VocabularyRecordDto[] {
  const q = options.search.trim().toLowerCase();

  const filtered = words.filter((item) => {
    if (options.tagFilter === 'untagged') {
      if (item.tags.length > 0) return false;
    } else if (options.tagFilter !== 'all') {
      if (!item.tags.includes(options.tagFilter)) return false;
    }

    if (q) {
      const inWord = item.word.toLowerCase().includes(q) || item.wordNorm.includes(q);
      const inContext = item.contextSense?.toLowerCase().includes(q) ?? false;
      const inTags = item.tags.some((tg) => tg.toLowerCase().includes(q));
      const inSenses = item.senses.some(
        (s) => s.def.toLowerCase().includes(q) || (s.example?.toLowerCase().includes(q) ?? false),
      );
      if (!inWord && !inContext && !inTags && !inSenses) {
        return false;
      }
    }

    return true;
  });

  return [...filtered].sort((a, b) => {
    if (options.sort === 'alpha') {
      return a.wordNorm.localeCompare(b.wordNorm);
    }
    return b.createdAt.localeCompare(a.createdAt) || b.id - a.id;
  });
}

/**
 * 定位与收藏时语境义匹配的词典义项下标（用于详情区「语境命中」高亮）。
 *
 * 语境义由取词链路给出，与词典义项文本可能仅大小写/空白差异，
 * 因此按归一化文本严格比对；命中多个时取首个，避免高亮跳动。
 */
export function resolveMatchedSenseIndex(record: VocabularyRecordDto): number | null {
  const contextSense = record.contextSense?.trim();
  if (!contextSense) return null;

  const normContext = normalizeMatchKey(contextSense);
  const matchedIndex = record.senses.findIndex(
    (sense) => normalizeMatchKey(sense.def) === normContext,
  );
  return matchedIndex >= 0 ? matchedIndex : null;
}

export function formatVocabularyCopyText(record: VocabularyRecordDto): string {
  const lines: string[] = [record.word];
  if (record.contextSense) {
    lines.push(`语境义：${record.contextSense}`);
  }
  if (record.senses.length > 0) {
    for (const s of record.senses) {
      lines.push(`${s.pos} ${s.def}`);
    }
  }
  if (record.contextSnippet) {
    lines.push(`「${record.contextSnippet}」`);
  }
  return lines.join('\n');
}
