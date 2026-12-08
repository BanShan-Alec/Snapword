import type { VocabularyRecordDto } from '@app/shared/schemas/vocabulary';
import { t } from '@lingui/core/macro';
import { useDebounceFn } from 'ahooks';
import { App } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useIpc } from '@/hooks/useIpc';
import { callIpc, subscribeIpc } from '@/lib/ipc';
import {
  computeTagStats,
  filterVocabularyWords,
  readAndClearVocabFocus,
  type VocabFocusPayload,
  type VocabSortMode,
  type VocabTagFilter,
} from '../lib/vocabularyHelpers';
import type { StartUndoParams } from './useUndoBar';

export interface UseVocabularyOptions {
  onUndoStarted: (params: StartUndoParams) => void;
  onWordResaved: (word: string) => void;
}

function findMatchedWordId(
  items: readonly VocabularyRecordDto[],
  target: VocabFocusPayload,
): number | null {
  const matched = items.find((item) => {
    if (target.id !== undefined && item.id === target.id) return true;
    if (target.word) {
      return item.wordNorm === target.word.trim().normalize('NFC').toLowerCase();
    }
    return false;
  });
  return matched ? matched.id : null;
}

export function useVocabulary(options: UseVocabularyOptions) {
  const { message } = App.useApp();
  const { onUndoStarted, onWordResaved } = options;

  const [words, setWords] = useState<VocabularyRecordDto[]>([]);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [tagFilter, setTagFilter] = useState<VocabTagFilter>('all');
  const [sort, setSort] = useState<VocabSortMode>('time');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [flashingId, setFlashingId] = useState<number | null>(null);

  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingFocusRef = useRef<VocabFocusPayload | null>(readAndClearVocabFocus());
  const onWordResavedRef = useRef(onWordResaved);

  useEffect(() => {
    onWordResavedRef.current = onWordResaved;
  }, [onWordResaved]);

  const triggerFlash = (id: number) => {
    if (flashTimerRef.current) {
      clearTimeout(flashTimerRef.current);
    }
    setFlashingId(id);
    flashTimerRef.current = setTimeout(() => {
      setFlashingId(null);
      flashTimerRef.current = null;
    }, 1100);
  };

  const { loading, runAsync: fetchWordsAsync } = useIpc('vocabulary.list', {
    onSuccess: (res) => {
      setWords(res.items);
      if (pendingFocusRef.current) {
        const matchedId = findMatchedWordId(res.items, pendingFocusRef.current);
        pendingFocusRef.current = null;
        if (matchedId !== null) {
          setTagFilter('all');
          setSearch('');
          setDebouncedSearch('');
          setSelectedId(matchedId);
          triggerFlash(matchedId);
        }
      }
    },
    onError: (err) => {
      const detail = err.message;
      message.error(t`加载生词本失败: ${detail}`);
    },
  });

  const { run: triggerSearchDebounce } = useDebounceFn(
    (nextValue: string) => {
      setDebouncedSearch(nextValue);
    },
    { wait: 180 },
  );

  const loadWords = async () => {
    try {
      await fetchWordsAsync({ limit: 500, sort });
    } catch {
      // 错误提示已由 onError 处理
    }
  };

  useEffect(() => {
    void fetchWordsAsync({ limit: 500, sort }).catch(() => {});
  }, [fetchWordsAsync, sort]);

  useEffect(() => {
    const unbind = subscribeIpc('vocabulary.onChanged', (payload) => {
      if (
        payload &&
        typeof payload === 'object' &&
        'action' in payload &&
        (payload as { action: string }).action === 'save'
      ) {
        const savedWord = (payload as { word?: string }).word;
        if (savedWord) {
          onWordResavedRef.current(savedWord);
        }
      }
      void fetchWordsAsync({ limit: 500, sort }).catch(() => {});
    });

    return () => {
      unbind();
      if (flashTimerRef.current) {
        clearTimeout(flashTimerRef.current);
        flashTimerRef.current = null;
      }
    };
  }, [fetchWordsAsync, sort]);

  const tagStats = computeTagStats(words);
  const filteredWords = filterVocabularyWords(words, {
    tagFilter,
    search: debouncedSearch,
    sort,
  });

  const selectedWord = filteredWords.find((w) => w.id === selectedId) ?? filteredWords[0] ?? null;

  const handleSearchChange = (value: string) => {
    setSearch(value);
    triggerSearchDebounce(value);
  };

  const handleResetFilters = () => {
    setSearch('');
    setDebouncedSearch('');
    setTagFilter('all');
  };

  const focusWord = (target: { id?: number; word?: string }) => {
    setTagFilter('all');
    setSearch('');
    setDebouncedSearch('');

    const matchedId = findMatchedWordId(words, target);
    if (matchedId !== null) {
      setSelectedId(matchedId);
      triggerFlash(matchedId);
    } else {
      pendingFocusRef.current = target;
    }
  };

  const toggleBatchSelect = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const toggleSelectAllFiltered = () => {
    const filteredIdList = filteredWords.map((w) => w.id);
    const allSelected =
      filteredIdList.length > 0 && filteredIdList.every((id) => selectedIds.includes(id));
    if (allSelected) {
      setSelectedIds((prev) => prev.filter((id) => !filteredIdList.includes(id)));
    } else {
      setSelectedIds(Array.from(new Set([...selectedIds, ...filteredIdList])));
    }
  };

  const handleToggleBatchMode = () => {
    setBatchMode((prev) => {
      if (prev) {
        setSelectedIds([]);
      }
      return !prev;
    });
  };

  const handleDeleteWord = async (record: VocabularyRecordDto) => {
    try {
      const res = await callIpc('vocabulary.deleteWord', { id: record.id });
      setWords((prev) => prev.filter((w) => w.id !== record.id));
      setSelectedIds((prev) => prev.filter((id) => id !== record.id));
      onUndoStarted({
        domain: 'vocabulary',
        batchId: res.batchId,
        affectedCount: res.affectedCount,
        wordNorms: [record.wordNorm],
        subjectLabel: record.word,
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      message.error(t`删除失败: ${detail}`);
    }
  };

  const handleBatchDelete = async (ids: number[]) => {
    if (ids.length === 0) return;
    try {
      const targetNorms = words.filter((w) => ids.includes(w.id)).map((w) => w.wordNorm);
      const res = await callIpc('vocabulary.deleteWord', { id: ids });
      setWords((prev) => prev.filter((w) => !ids.includes(w.id)));
      setSelectedIds([]);
      setBatchMode(false);
      onUndoStarted({
        domain: 'vocabulary',
        batchId: res.batchId,
        affectedCount: res.affectedCount,
        wordNorms: targetNorms,
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      message.error(t`批量删除失败: ${detail}`);
    }
  };

  const handleClearAll = async () => {
    try {
      const allNorms = words.map((w) => w.wordNorm);
      const res = await callIpc('vocabulary.clearAll');
      setWords([]);
      setSelectedIds([]);
      setBatchMode(false);
      setSelectedId(null);
      onUndoStarted({
        domain: 'vocabulary',
        batchId: res.batchId,
        affectedCount: res.affectedCount,
        wordNorms: allNorms,
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      message.error(t`清空生词本失败: ${detail}`);
    }
  };

  const handleUpdateTags = async (
    record: VocabularyRecordDto,
    tags: string[],
  ): Promise<boolean> => {
    try {
      const updated = await callIpc('vocabulary.updateTags', { id: record.id, tags });
      setWords((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      return true;
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      message.error(t`更新标签失败: ${detail}`);
      return false;
    }
  };

  return {
    words,
    filteredWords,
    totalCount: words.length,
    loading,
    search,
    handleSearchChange,
    tagFilter,
    setTagFilter,
    tagStats,
    sort,
    setSort,
    selectedWord,
    setSelectedId,
    flashingId,
    batchMode,
    selectedIds,
    handleToggleBatchMode,
    toggleBatchSelect,
    toggleSelectAllFiltered,
    handleResetFilters,
    handleDeleteWord,
    handleBatchDelete,
    handleClearAll,
    handleUpdateTags,
    focusWord,
    refresh: loadWords,
  };
}
