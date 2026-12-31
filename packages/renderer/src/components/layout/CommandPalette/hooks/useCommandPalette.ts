import { PAGE_TRANSLATION_HISTORY_MAX_ITEMS } from '@app/shared/constants/extension-persistence';
import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import type { AppConfig, UpdateConfigInput } from '@app/shared/schemas/config';
import { HISTORY_MAX_ITEMS, type TranslationHistoryItem } from '@app/shared/schemas/history';
import type { PageTranslationHistoryItem } from '@app/shared/schemas/page-translation-history';
import type { PersonaDto } from '@app/shared/schemas/personas';
import type { VocabularyRecordDto } from '@app/shared/schemas/vocabulary';
import type { AutoLaunchStatus } from '@app/shared/types/system';
import { t } from '@lingui/core/macro';
import { App } from 'antd';
import { useEffect, useState } from 'react';
import { callIpc, subscribeIpc } from '@/lib/ipc';

import {
  buildPrimaryModelUpdateInput,
  PALETTE_HISTORY_LIMIT,
  PALETTE_PAGE_HISTORY_LIMIT,
} from '../lib/palette';

export interface CommandPaletteDataState {
  historyItems: TranslationHistoryItem[];
  historyTotal: number;
  historyMaxItems: number;
  historyLoading: boolean;
  pageItems: PageTranslationHistoryItem[];
  pageTotal: number;
  pageMaxItems: number;
  pageLoading: boolean;
  vocabItems: VocabularyRecordDto[];
  vocabTotal: number;
  vocabLoading: boolean;
  appConfig: AppConfig | null;
  personas: PersonaDto[];
  autoLaunchStatus: AutoLaunchStatus | null;
  pendingToggleKey: string | null;
  clearingHistory: boolean;
  deleteHistoryItem: (id: string) => Promise<boolean>;
  clearHistory: () => Promise<boolean>;
  openPageSource: (item: PageTranslationHistoryItem) => void;
  updateConfig: (toggleKey: string, partial: UpdateConfigInput) => Promise<AppConfig | null>;
  setDefaultPersona: (personaId: string) => Promise<boolean>;
  setPrimaryModel: (providerId: string, modelId: string) => Promise<boolean>;
  openUpdaterWindow: () => Promise<boolean>;
  openLogFolder: () => Promise<boolean>;
}

/**
 * 统一命令面板数据与动作 hook：
 * 统一经 `callIpc` / `subscribeIpc` 收口历史、生词本、配置与角色四个域，
 * 遵循 manual-only 与订阅成对释放铁律。
 */
export function useCommandPaletteData(open: boolean): CommandPaletteDataState {
  const { message } = App.useApp();
  const [historyItems, setHistoryItems] = useState<TranslationHistoryItem[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyMaxItems, setHistoryMaxItems] = useState(HISTORY_MAX_ITEMS);
  const [historyLoaded, setHistoryLoaded] = useState(false);

  const [vocabItems, setVocabItems] = useState<VocabularyRecordDto[]>([]);
  const [vocabTotal, setVocabTotal] = useState(0);
  const [vocabLoaded, setVocabLoaded] = useState(false);

  const [pageItems, setPageItems] = useState<PageTranslationHistoryItem[]>([]);
  const [pageTotal, setPageTotal] = useState(0);
  const [pageMaxItems, setPageMaxItems] = useState(PAGE_TRANSLATION_HISTORY_MAX_ITEMS);
  const [pageLoaded, setPageLoaded] = useState(false);

  const [appConfig, setAppConfig] = useState<AppConfig | null>(null);
  const [personas, setPersonas] = useState<PersonaDto[]>([]);
  const [autoLaunchStatus, setAutoLaunchStatus] = useState<AutoLaunchStatus | null>(null);

  const [pendingToggleKey, setPendingToggleKey] = useState<string | null>(null);
  const [clearingHistory, setClearingHistory] = useState(false);

  // 打开面板时拉取 500 条历史、生词本、配置与翻译角色，并挂载推送订阅
  useEffect(() => {
    if (!open) return;
    let active = true;

    void callIpc(IPC_CHANNELS.HISTORY_LIST, { limit: PALETTE_HISTORY_LIMIT })
      .then((res) => {
        if (!active) return;
        setHistoryItems(res.items);
        setHistoryTotal(res.total);
        setHistoryMaxItems(res.maxItems);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setHistoryLoaded(true);
      });

    void callIpc(IPC_CHANNELS.VOCABULARY_LIST, { limit: 200, sort: 'time' })
      .then((res) => {
        if (!active) return;
        setVocabItems(res.items);
        setVocabTotal(res.total);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setVocabLoaded(true);
      });

    // 网页翻译记录只读拉取（无推送通道，每次打开面板重取最新快照）
    void callIpc(IPC_CHANNELS.PAGE_TRANSLATION_HISTORY_LIST, { limit: PALETTE_PAGE_HISTORY_LIMIT })
      .then((res) => {
        if (!active) return;
        setPageItems(res.items);
        setPageTotal(res.total);
        setPageMaxItems(res.maxItems);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setPageLoaded(true);
      });

    void callIpc(IPC_CHANNELS.CONFIG_GET)
      .then((config) => {
        if (active) setAppConfig(config);
      })
      .catch(() => {});

    void callIpc(IPC_CHANNELS.PERSONAS_LIST)
      .then((list) => {
        if (active) setPersonas(list);
      })
      .catch(() => {});

    void callIpc(IPC_CHANNELS.SYSTEM_GET_AUTO_LAUNCH_STATUS)
      .then((status) => {
        if (active) setAutoLaunchStatus(status);
      })
      .catch(() => {});

    const unbindHistory = subscribeIpc(IPC_CHANNELS.HISTORY_EVENT_CHANGED, (items) => {
      if (!active || !Array.isArray(items)) return;
      setHistoryItems(items);
      setHistoryTotal(items.length);
    });

    const unbindVocab = subscribeIpc(IPC_CHANNELS.VOCABULARY_EVENT_CHANGED, () => {
      if (!active) return;
      void callIpc(IPC_CHANNELS.VOCABULARY_LIST, { limit: 200, sort: 'time' })
        .then((res) => {
          if (!active) return;
          setVocabItems(res.items);
          setVocabTotal(res.total);
        })
        .catch(() => {});
    });

    const unbindConfig = subscribeIpc(IPC_CHANNELS.CONFIG_EVENT_CHANGED, (config) => {
      if (active) setAppConfig(config);
    });

    const unbindPersonas = subscribeIpc(IPC_CHANNELS.PERSONAS_EVENT_CHANGED, (list) => {
      if (active && Array.isArray(list)) {
        setPersonas(list);
      }
    });

    return () => {
      active = false;
      unbindHistory();
      unbindVocab();
      unbindConfig();
      unbindPersonas();
    };
  }, [open]);

  const deleteHistoryItem = async (id: string): Promise<boolean> => {
    try {
      await callIpc(IPC_CHANNELS.HISTORY_DELETE, { id });
      setHistoryItems((prev) => prev.filter((item) => item.id !== id));
      setHistoryTotal((prev) => Math.max(0, prev - 1));
      return true;
    } catch {
      return false;
    }
  };

  const clearHistory = async (): Promise<boolean> => {
    setClearingHistory(true);
    try {
      await callIpc(IPC_CHANNELS.HISTORY_CLEAR);
      setHistoryItems([]);
      setHistoryTotal(0);
      return true;
    } catch {
      return false;
    } finally {
      setClearingHistory(false);
    }
  };

  const openPageSource = (item: PageTranslationHistoryItem): void => {
    // 来源页面走专用只读通道（主进程只校验协议），失败必须让用户看见而不是静默吞掉
    void callIpc(IPC_CHANNELS.PAGE_TRANSLATION_HISTORY_OPEN_SOURCE, item.url).catch(() => {
      message.error(t`打开来源页面失败，请稍后重试`);
    });
  };

  const updateConfig = async (
    toggleKey: string,
    partial: UpdateConfigInput,
  ): Promise<AppConfig | null> => {
    setPendingToggleKey(toggleKey);
    try {
      const updated = await callIpc(IPC_CHANNELS.CONFIG_UPDATE, partial);
      setAppConfig(updated);
      return updated;
    } catch {
      return null;
    } finally {
      setPendingToggleKey(null);
    }
  };

  const setDefaultPersona = async (personaId: string): Promise<boolean> => {
    setPendingToggleKey(`persona-${personaId}`);
    try {
      await callIpc(IPC_CHANNELS.PERSONAS_SET_DEFAULT, { id: personaId });
      setPersonas((prev) =>
        prev.map((persona) => ({
          ...persona,
          isDefault: persona.id === personaId,
        })),
      );
      setAppConfig((prev) => (prev ? { ...prev, defaultPersonaId: personaId } : prev));
      return true;
    } catch {
      return false;
    } finally {
      setPendingToggleKey(null);
    }
  };

  /**
   * 切换全局主翻译模型（Issue #69）：仅更新 primaryModel，不触碰 judgeModel；
   * 返回值仅用于判成败，最新 AppConfig 统一经 config.onChanged 广播回填
   * （与订阅单一写路径，避免同数据双写）。
   */
  const setPrimaryModel = async (providerId: string, modelId: string): Promise<boolean> => {
    setPendingToggleKey(`model-${providerId}-${modelId}`);
    try {
      await callIpc(
        IPC_CHANNELS.CONFIG_UPDATE_MODEL_ASSIGNMENTS,
        buildPrimaryModelUpdateInput(providerId, modelId),
      );
      return true;
    } catch {
      return false;
    } finally {
      setPendingToggleKey(null);
    }
  };

  const openUpdaterWindow = async (): Promise<boolean> => {
    try {
      await callIpc(IPC_CHANNELS.UPDATER_OPEN_WINDOW);
      return true;
    } catch {
      return false;
    }
  };

  const openLogFolder = async (): Promise<boolean> => {
    try {
      await callIpc(IPC_CHANNELS.DIAGNOSTICS_OPEN_LOG_FOLDER);
      return true;
    } catch {
      return false;
    }
  };

  return {
    historyItems,
    historyTotal,
    historyMaxItems,
    historyLoading: open && !historyLoaded,
    pageItems,
    pageTotal,
    pageMaxItems,
    pageLoading: open && !pageLoaded,
    vocabItems,
    vocabTotal,
    vocabLoading: open && !vocabLoaded,
    appConfig,
    personas,
    autoLaunchStatus,
    pendingToggleKey,
    clearingHistory,
    deleteHistoryItem,
    clearHistory,
    openPageSource,
    updateConfig,
    setDefaultPersona,
    setPrimaryModel,
    openUpdaterWindow,
    openLogFolder,
  };
}
