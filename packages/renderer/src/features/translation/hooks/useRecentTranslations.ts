import type { TranslationHistoryItem } from '@app/shared/schemas/history';
import { useEffect, useState } from 'react';
import { callIpc, subscribeIpc } from '@/lib/ipc';
import { RECENT_HISTORY_LIMIT } from '../lib/translation-workbench';

/**
 * 翻译页左侧语境侧栏「最近翻译」精简速览数据 hook（最近 8 条，无冗余搜索/筛选）。
 */
export function useRecentTranslations() {
  const [recentItems, setRecentItems] = useState<TranslationHistoryItem[]>([]);

  useEffect(() => {
    let mounted = true;

    void callIpc('history.get', { limit: RECENT_HISTORY_LIMIT })
      .then((items) => {
        if (mounted && Array.isArray(items)) {
          setRecentItems(items.slice(0, RECENT_HISTORY_LIMIT));
        }
      })
      .catch(() => {});

    const unbind = subscribeIpc('history.onChanged', (newItems) => {
      if (mounted && Array.isArray(newItems)) {
        setRecentItems(newItems.slice(0, RECENT_HISTORY_LIMIT));
      }
    });

    return () => {
      mounted = false;
      unbind();
    };
  }, []);

  return recentItems;
}
