import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import type { SaveTermInput, TermDto } from '@app/shared/schemas/terms';
import { t } from '@lingui/core/macro';
import { useDebounceFn } from 'ahooks';
import { App } from 'antd';
import { useEffect, useState } from 'react';
import { filterGlossaryTerms, type GlossaryActionFilter } from '@/lib/glossary';
import { callIpc, subscribeIpc } from '@/lib/ipc';
import { useIpc } from './useIpc';

/**
 * 术语表状态 hook（Issue #81：从生词本上提到跨域层）。
 *
 * 当前唯一消费者是设置第 5 组（`SettingsGroupRegistry` → `GlossarySettingsCard`），
 * 承载**内联增删改**；生词本语境侧栏已不再消费术语规则计数与筛选（#79 拆除二级切换）。
 * 数据契约（通道名、入参、返回）保持原样，迁移不改备份格式。
 */

/** 删除后可撤销的批次信息；不传则不提供撤销条，由调用方决定 */
export interface GlossaryUndoParams {
  batchId: string;
  affectedCount: number;
  subjectLabel?: string;
}

export interface UseGlossaryOptions {
  onUndoStarted?: (params: GlossaryUndoParams) => void;
}

export function useGlossary(options: UseGlossaryOptions = {}) {
  const { message } = App.useApp();
  const { onUndoStarted } = options;

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [actionFilter, setActionFilter] = useState<GlossaryActionFilter>('all');
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [isSaving, setIsSaving] = useState(false);

  const {
    data: termsData,
    error,
    loading,
    runAsync: fetchTermsAsync,
    mutate: setTermsData,
  } = useIpc(IPC_CHANNELS.TERMS_LIST, {
    onError: (err) => {
      const detail = err.message;
      message.error(t`读取术语表失败: ${detail}`);
    },
  });

  const terms = termsData ?? [];

  const updateTerms = (updater: (prev: TermDto[]) => TermDto[]) => {
    setTermsData((prev) => updater(prev ?? []));
  };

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
    const unbind = subscribeIpc(IPC_CHANNELS.TERMS_EVENT_CHANGED, () => {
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
      const saved = await callIpc(IPC_CHANNELS.TERMS_SAVE, input);
      updateTerms((prev) => {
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
      const updated = await callIpc(IPC_CHANNELS.TERMS_TOGGLE_ENABLED, { id: record.id, enabled });
      updateTerms((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      message.error(t`切换术语状态失败: ${detail}`);
    }
  };

  const handleDeleteTerms = async (ids: number | number[], subjectLabel?: string) => {
    const idList = Array.isArray(ids) ? ids : [ids];
    if (idList.length === 0) return;

    try {
      const res = await callIpc(IPC_CHANNELS.TERMS_DELETE, { id: ids });
      updateTerms((prev) => prev.filter((item) => !idList.includes(item.id)));
      setSelectedIds((prev) => prev.filter((id) => !idList.includes(id)));
      if (onUndoStarted) {
        // 调用方自带撤销条时由撤销条承载反馈，不再叠加 toast
        onUndoStarted({ batchId: res.batchId, affectedCount: res.affectedCount, subjectLabel });
      } else {
        message.success(t`已删除术语规则`);
      }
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
    termsData: termsData ?? null,
    error,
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
