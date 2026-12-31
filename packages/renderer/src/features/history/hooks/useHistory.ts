import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import type { TranslationHistoryItem } from '@app/shared/schemas/history';
import { t } from '@lingui/core/macro';
import { App } from 'antd';
import { useEffect, useState } from 'react';
import { useIpc } from '@/hooks/useIpc';
import { callIpc, subscribeIpc } from '@/lib/ipc';

const EMPTY_HISTORY_ITEMS: TranslationHistoryItem[] = [];

export function useHistory() {
  const { message } = App.useApp();
  const [search, setSearch] = useState('');
  const [modeFilter, setModeFilter] = useState<'all' | 'word' | 'sentence'>('all');

  const {
    data: rawHistoryData,
    error: fetchError,
    run: fetchHistoryRun,
    runAsync: fetchHistoryRunAsync,
    mutate: setHistoryData,
  } = useIpc(IPC_CHANNELS.HISTORY_GET, {
    onError: (err) => {
      message.error(err.message || t`加载历史记录失败`);
    },
  });

  const historyData: TranslationHistoryItem[] | null =
    rawHistoryData === undefined
      ? null
      : Array.isArray(rawHistoryData)
        ? rawHistoryData
        : EMPTY_HISTORY_ITEMS;
  const items = historyData ?? EMPTY_HISTORY_ITEMS;
  const error = fetchError ?? null;

  const loadHistory = async () => {
    try {
      await fetchHistoryRunAsync();
    } catch {
      // 业务与网络异常已在 onError 中提示并写入 error 状态，此处防止未处理拒绝
    }
  };

  useEffect(() => {
    fetchHistoryRun();
  }, [fetchHistoryRun]);

  // 监听历史记录跨窗口/主进程实时广播 (RM-04)
  useEffect(() => {
    const unbind = subscribeIpc(IPC_CHANNELS.HISTORY_EVENT_CHANGED, (newItems) => {
      if (Array.isArray(newItems)) {
        setHistoryData(newItems);
      }
    });
    return () => {
      unbind();
    };
  }, [setHistoryData]);

  const handleDeleteItem = async (id: string) => {
    try {
      await callIpc(IPC_CHANNELS.HISTORY_DELETE, { id });
      setHistoryData((prev) =>
        (Array.isArray(prev) ? prev : EMPTY_HISTORY_ITEMS).filter((item) => item.id !== id),
      );
    } catch (err) {
      message.error(err instanceof Error ? err.message : t`删除历史记录失败`);
    }
  };

  const handleClearHistory = async () => {
    try {
      await callIpc(IPC_CHANNELS.HISTORY_CLEAR);
      setHistoryData(EMPTY_HISTORY_ITEMS);
      message.success(t`已清空翻译历史`);
    } catch (err) {
      message.error(err instanceof Error ? err.message : t`清空失败`);
    }
  };

  // 搜索与类型过滤 (RM-04)
  const query = search.trim().toLowerCase();
  const filteredItems = items.filter((item) => {
    if (modeFilter !== 'all' && item.mode !== modeFilter) {
      return false;
    }
    if (!query) {
      return true;
    }
    if (item.text.toLowerCase().includes(query)) {
      return true;
    }
    if (item.mode === 'sentence' && 'text' in item.result.data) {
      return item.result.data.text.toLowerCase().includes(query);
    }
    if (item.mode === 'word' && 'senses' in item.result.data) {
      const wordData = item.result.data;
      if (wordData.context_sense?.toLowerCase().includes(query)) return true;
      return wordData.senses.some(
        (s) => s.def.toLowerCase().includes(query) || s.example?.toLowerCase().includes(query),
      );
    }
    return false;
  });

  return {
    items: filteredItems,
    historyData,
    error,
    rawCount: items.length,
    search,
    setSearch,
    modeFilter,
    setModeFilter,
    handleDeleteItem,
    handleClearHistory,
    refresh: loadHistory,
  };
}
