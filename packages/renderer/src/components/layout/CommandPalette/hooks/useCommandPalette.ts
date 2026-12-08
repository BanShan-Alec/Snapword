import type { AppConfig, UpdateConfigInput } from '@app/shared/schemas/config';
import { HISTORY_MAX_ITEMS, type TranslationHistoryItem } from '@app/shared/schemas/history';
import type { PersonaDto } from '@app/shared/schemas/personas';
import type { VocabularyRecordDto } from '@app/shared/schemas/vocabulary';
import type { AutoLaunchStatus } from '@app/shared/types/system';
import { useEffect, useState } from 'react';
import { callIpc, subscribeIpc } from '@/lib/ipc';
import { buildPrimaryModelUpdateInput, PALETTE_HISTORY_LIMIT } from '../lib/palette';

export interface CommandPaletteDataState {
  historyItems: TranslationHistoryItem[];
  historyTotal: number;
  historyMaxItems: number;
  historyLoading: boolean;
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
  const [historyItems, setHistoryItems] = useState<TranslationHistoryItem[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyMaxItems, setHistoryMaxItems] = useState(HISTORY_MAX_ITEMS);
  const [historyLoaded, setHistoryLoaded] = useState(false);

  const [vocabItems, setVocabItems] = useState<VocabularyRecordDto[]>([]);
  const [vocabTotal, setVocabTotal] = useState(0);
  const [vocabLoaded, setVocabLoaded] = useState(false);

  const [appConfig, setAppConfig] = useState<AppConfig | null>(null);
  const [personas, setPersonas] = useState<PersonaDto[]>([]);
  const [autoLaunchStatus, setAutoLaunchStatus] = useState<AutoLaunchStatus | null>(null);

  const [pendingToggleKey, setPendingToggleKey] = useState<string | null>(null);
  const [clearingHistory, setClearingHistory] = useState(false);

  // 打开面板时拉取 500 条历史、生词本、配置与翻译角色，并挂载推送订阅
  useEffect(() => {
    if (!open) return;
    let active = true;

    void callIpc('history.list', { limit: PALETTE_HISTORY_LIMIT })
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

    void callIpc('vocabulary.list', { limit: 200, sort: 'time' })
      .then((res) => {
        if (!active) return;
        setVocabItems(res.items);
        setVocabTotal(res.total);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setVocabLoaded(true);
      });

    void callIpc('config.get')
      .then((config) => {
        if (active) setAppConfig(config);
      })
      .catch(() => {});

    void callIpc('personas.list')
      .then((list) => {
        if (active) setPersonas(list);
      })
      .catch(() => {});

    void callIpc('system.getAutoLaunchStatus')
      .then((status) => {
        if (active) setAutoLaunchStatus(status);
      })
      .catch(() => {});

    const unbindHistory = subscribeIpc('history.onChanged', (items) => {
      if (!active || !Array.isArray(items)) return;
      setHistoryItems(items);
      setHistoryTotal(items.length);
    });

    const unbindVocab = subscribeIpc('vocabulary.onChanged', () => {
      if (!active) return;
      void callIpc('vocabulary.list', { limit: 200, sort: 'time' })
        .then((res) => {
          if (!active) return;
          setVocabItems(res.items);
          setVocabTotal(res.total);
        })
        .catch(() => {});
    });

    const unbindConfig = subscribeIpc('config.onChanged', (config) => {
      if (active) setAppConfig(config);
    });

    const unbindPersonas = subscribeIpc('personas.onChanged', (list) => {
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
      await callIpc('history.deleteItem', { id });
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
      await callIpc('history.clear');
      setHistoryItems([]);
      setHistoryTotal(0);
      return true;
    } catch {
      return false;
    } finally {
      setClearingHistory(false);
    }
  };

  const updateConfig = async (
    toggleKey: string,
    partial: UpdateConfigInput,
  ): Promise<AppConfig | null> => {
    setPendingToggleKey(toggleKey);
    try {
      const updated = await callIpc('config.update', partial);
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
      await callIpc('personas.setDefault', { id: personaId });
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
   * 主进程返回最新 AppConfig 并广播 config.onChanged，本地同步回填以即时刷新「当前使用」标注。
   */
  const setPrimaryModel = async (providerId: string, modelId: string): Promise<boolean> => {
    setPendingToggleKey(`model-${providerId}-${modelId}`);
    try {
      const updated = await callIpc(
        'modelProvider.updateModelAssignments',
        buildPrimaryModelUpdateInput(providerId, modelId),
      );
      setAppConfig(updated);
      return true;
    } catch {
      return false;
    } finally {
      setPendingToggleKey(null);
    }
  };

  const openUpdaterWindow = async (): Promise<boolean> => {
    try {
      await callIpc('updater.openWindow');
      return true;
    } catch {
      return false;
    }
  };

  const openLogFolder = async (): Promise<boolean> => {
    try {
      await callIpc('diagnostics.openLogFolder');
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
    updateConfig,
    setDefaultPersona,
    setPrimaryModel,
    openUpdaterWindow,
    openLogFolder,
  };
}
