import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import type { PageTranslationHistoryItem } from '@app/shared/schemas/page-translation-history';
import { t } from '@lingui/core/macro';
import { App } from 'antd';
import { useEffect, useState } from 'react';
import { callIpc } from '@/lib/ipc';
import { SIDEBAR_PAGE_HISTORY_LIMIT } from '../lib/translation-workbench';

export interface PageTranslationHistoryState {
  /** 最近若干条网页翻译记录（只读，主进程按 updatedAt 倒序返回） */
  items: PageTranslationHistoryItem[];
  /** 打开来源页面外链（系统默认浏览器），不做任何网页翻译控制 */
  openSource: (item: PageTranslationHistoryItem) => void;
}

/**
 * 语境侧栏「网页翻译记录」只读数据 hook：
 * 挂载时显式拉取一次（manual-only，无轮询、无自动重取），
 * 网页翻译记录无推送通道，视图刷新以重新挂载 / 重新打开面板时的重取为准。
 */
export function usePageTranslationHistory(): PageTranslationHistoryState {
  const { message } = App.useApp();
  const [items, setItems] = useState<PageTranslationHistoryItem[]>([]);

  useEffect(() => {
    let mounted = true;

    void callIpc(IPC_CHANNELS.PAGE_TRANSLATION_HISTORY_LIST, { limit: SIDEBAR_PAGE_HISTORY_LIMIT })
      .then((res) => {
        if (mounted) {
          setItems(res.items.slice(0, SIDEBAR_PAGE_HISTORY_LIMIT));
        }
      })
      .catch(() => {});

    return () => {
      mounted = false;
    };
  }, []);

  const openSource = (item: PageTranslationHistoryItem) => {
    // 来源页面走专用只读通道（主进程只校验协议），失败必须让用户看见而不是静默吞掉
    void callIpc(IPC_CHANNELS.PAGE_TRANSLATION_HISTORY_OPEN_SOURCE, item.url).catch(() => {
      message.error(t`打开来源页面失败，请稍后重试`);
    });
  };

  return { items, openSource };
}
