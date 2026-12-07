import { DEFAULT_LANGUAGE, type LanguageMode } from '@app/shared/constants/preferences';
import type { TranslationHistoryItem } from '@app/shared/schemas/history';
import { create } from 'zustand';

/**
 * 全局轻量应用状态（浅色单主题下不持有主题切换状态）。
 */

interface AppState {
  language: LanguageMode;
  setLanguage: (language: LanguageMode) => void;
  // 历史上「带回翻译页编辑」的一次性交接载荷
  pendingReplay: TranslationHistoryItem | null;
  setPendingReplay: (item: TranslationHistoryItem | null) => void;
}

export const useAppStore = create<AppState>((set) => ({
  language: DEFAULT_LANGUAGE,
  setLanguage: (language) => set({ language }),
  pendingReplay: null,
  setPendingReplay: (pendingReplay) => set({ pendingReplay }),
}));
