import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import type { TranslationHistoryItem } from '@app/shared/schemas/history';
import { App } from 'antd';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { callIpc, subscribeIpc } from '@/lib/ipc';

export function useHistory() {
  const { message } = App.useApp();
  const [rawItems, setRawItems] = useState<TranslationHistoryItem[] | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [search, setSearch] = useState('');
  const [modeFilter, setModeFilter] = useState<'all' | 'word' | 'sentence'>('all');

  const items = rawItems ?? [];

  const loadHistory = useCallback(async () => {
    try {
      const data = await callIpc(IPC_CHANNELS.HISTORY_GET);
      if (Array.isArray(data)) {
        setRawItems(data);
        setError(null);
      }
    } catch (err) {
      message.error(err instanceof Error ? err.message : '加载历史记录失败');
    }
  }, [message]);

  useEffect(() => {
    let mounted = true;
    callIpc(IPC_CHANNELS.HISTORY_GET)
      .then((data) => {
        if (mounted && Array.isArray(data)) {
          setRawItems(data);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (mounted) {
          const normalized = err instanceof Error ? err : new Error(String(err));
          setError(normalized);
          message.error(normalized.message);
        }
      });

    return () => {
      mounted = false;
    };
  }, [message]);

  // 监听历史记录跨窗口/主进程实时广播 (RM-04)
  useEffect(() => {
    const unbind = subscribeIpc(IPC_CHANNELS.HISTORY_EVENT_CHANGED, (newItems) => {
      if (Array.isArray(newItems)) {
        setRawItems(newItems);
        setError(null);
      }
    });
    return () => {
      unbind();
    };
  }, []);

  const handleDeleteItem = useCallback(
    async (id: string) => {
      try {
        await callIpc(IPC_CHANNELS.HISTORY_DELETE, { id });
        setRawItems((prev) => (prev ?? []).filter((item) => item.id !== id));
      } catch (err) {
        message.error(err instanceof Error ? err.message : '删除历史记录失败');
      }
    },
    [message],
  );

  const handleClearHistory = useCallback(async () => {
    try {
      await callIpc(IPC_CHANNELS.HISTORY_CLEAR);
      setRawItems([]);
      message.success('已清空翻译历史');
    } catch (err) {
      message.error(err instanceof Error ? err.message : '清空失败');
    }
  }, [message]);

  // 搜索与类型过滤 (RM-04)
  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      if (modeFilter !== 'all' && item.mode !== modeFilter) {
        return false;
      }
      if (!search.trim()) {
        return true;
      }
      const query = search.trim().toLowerCase();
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
  }, [items, search, modeFilter]);

  return {
    items: filteredItems,
    historyData: rawItems,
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
