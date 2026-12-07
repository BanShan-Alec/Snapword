import type { SaveTermInput, TermDto } from '@app/shared/schemas/terms';
import { t } from '@lingui/core/macro';
import { useDebounceFn } from 'ahooks';
import { App } from 'antd';
import { useEffect, useState } from 'react';
import { useIpc } from '@/hooks/useIpc';
import { callIpc, subscribeIpc } from '@/lib/ipc';
import { filterGlossaryTerms, type GlossaryActionFilter } from '../lib/vocabularyHelpers';
import type { StartUndoParams } from './useUndoBar';

export interface UseGlossaryOptions {
  onUndoStarted: (params: StartUndoParams) => void;
}

export function useGlossary(options: UseGlossaryOptions) {
  const { message } = App.useApp();
  const { onUndoStarted } = options;

  const [terms, setTerms] = useState<TermDto[]>([]);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [actionFilter, setActionFilter] = useState<GlossaryActionFilter>('all');
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [isSaving, setIsSaving] = useState(false);

  const { loading, runAsync: fetchTermsAsync } = useIpc('terms.list', {
    onSuccess: (items) => {
      setTerms(items);
    },
    onError: (err) => {
      const detail = err.message;
      message.error(t`读取术语表失败: ${detail}`);
    },
  });

  const { run: triggerSearchDebounce } = useDebounceFn(
    (nextValue: string) => {
      setDebouncedSearch(nextValue);
    },
    { wait: 150 },
  );

  const loadTerms = async () => {
    try {
      await fetchTermsAsync();
    } catch {
      // 错误提示已由 onError 处理
    }
  };

  useEffect(() => {
    void fetchTermsAsync().catch(() => {});
  }, [fetchTermsAsync]);

  useEffect(() => {
    const unbind = subscribeIpc('terms.onChanged', () => {
      void fetchTermsAsync().catch(() => {});
    });
    return () => {
      unbind();
    };
  }, [fetchTermsAsync]);

  const filteredTerms = filterGlossaryTerms(terms, {
    actionFilter,
    search: debouncedSearch,
  });

  const keepCount = terms.filter((item) => item.action === 'keep').length;
  const translateCount = terms.filter((item) => item.action === 'translate').length;

  const handleSearchChange = (value: string) => {
    setSearch(value);
    triggerSearchDebounce(value);
  };

  const handleResetFilters = () => {
    setSearch('');
    setDebouncedSearch('');
    setActionFilter('all');
  };

  const handleSaveTerm = async (input: SaveTermInput): Promise<boolean> => {
    setIsSaving(true);
    try {
      const saved = await callIpc('terms.save', input);
      setTerms((prev) => {
        const exists = prev.some((item) => item.id === saved.id);
        if (exists) {
          return prev.map((item) => (item.id === saved.id ? saved : item));
        }
        return [saved, ...prev];
      });
      message.success(input.id ? t`术语规则已更新` : t`已添加术语规则`);
      return true;
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      message.error(detail);
      return false;
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleEnabled = async (record: TermDto, enabled: boolean) => {
    try {
      const updated = await callIpc('terms.toggleEnabled', { id: record.id, enabled });
      setTerms((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      message.error(t`切换术语状态失败: ${detail}`);
    }
  };

  const handleDeleteTerms = async (ids: number | number[], subjectLabel?: string) => {
    const idList = Array.isArray(ids) ? ids : [ids];
    if (idList.length === 0) return;

    try {
      const res = await callIpc('terms.deleteTerm', { id: ids });
      setTerms((prev) => prev.filter((item) => !idList.includes(item.id)));
      setSelectedIds((prev) => prev.filter((id) => !idList.includes(id)));
      onUndoStarted({
        domain: 'glossary',
        batchId: res.batchId,
        affectedCount: res.affectedCount,
        subjectLabel,
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      message.error(t`删除术语规则失败: ${detail}`);
    }
  };

  const toggleSelectId = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const toggleSelectAllFiltered = () => {
    const filteredIdList = filteredTerms.map((item) => item.id);
    const allSelected =
      filteredIdList.length > 0 && filteredIdList.every((id) => selectedIds.includes(id));
    if (allSelected) {
      setSelectedIds((prev) => prev.filter((id) => !filteredIdList.includes(id)));
    } else {
      setSelectedIds(Array.from(new Set([...selectedIds, ...filteredIdList])));
    }
  };

  return {
    terms,
    filteredTerms,
    totalCount: terms.length,
    keepCount,
    translateCount,
    loading,
    isSaving,
    search,
    handleSearchChange,
    actionFilter,
    setActionFilter,
    selectedIds,
    toggleSelectId,
    toggleSelectAllFiltered,
    handleResetFilters,
    handleSaveTerm,
    handleToggleEnabled,
    handleDeleteTerms,
    refresh: loadTerms,
  };
}
