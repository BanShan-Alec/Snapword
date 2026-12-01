import type {
  ExportBackupInput,
  ExportBackupResult,
  ImportBackupInput,
  ImportBackupResult,
  SelectBackupResult,
} from '../schemas/backup';
import type { CloseBehaviorChoice } from '../schemas/close-behavior';
import type {
  AppConfig,
  TestConnectionInput,
  TestConnectionResult,
  UpdateConfigInput,
} from '../schemas/config';
import type { LogInput, PerformActionInput } from '../schemas/diagnostics';
import type { DeleteHistoryInput, TranslationHistoryItem } from '../schemas/history';
import type {
  DeletePersonaInput,
  PersonaDto,
  SavePersonaInput,
  SetDefaultPersonaInput,
} from '../schemas/personas';
import type { ShowItemInFolderInput } from '../schemas/shell';
import type { AbortTranslationInput, TranslationInput } from '../schemas/translate';
import type {
  DeleteWordInput,
  ListWordsInput,
  ListWordsResult,
  SaveWordInput,
  SaveWordResult,
  UndoDeleteInput,
  VocabularyRecordDto,
} from '../schemas/vocabulary';
import type { CardActionPayload } from './card';
import type { ActionResult, OpenLogFolderResult } from './diagnostics';
import type { Result } from './result';
import type { AutoLaunchStatus, PingResult, SystemInfo } from './system';
import type { IpcCallOptions } from './telemetry';
import type {
  TranslationChunkEvent,
  TranslationDecidedEvent,
  TranslationErrorEvent,
  TranslationFinishEvent,
  TranslationLocalReadyEvent,
} from './translate';
import type { UpdaterProgress, UpdaterSnapshot } from './updater';

/**
 * 主进程 ➔ 渲染层推送通道订阅器类型（粘性 / 瞬态显式区分，见 packages/renderer/AGENTS.md §4）
 * - StickyEventSubscriber：最新一条即当前状态，preload 经 createStickyChannel 包装
 * - TransientEventSubscriber：错过即错过，preload 经 ipcRenderer.on 包装并返回取消函数
 */
export type StickyEventSubscriber<T> = (cb: (payload: T) => void) => () => void;
export type TransientEventSubscriber<T = void> = [T] extends [void]
  ? (cb: () => void) => () => void
  : (cb: (payload: T) => void) => () => void;

/**
 * Window.api 跨端统一契约接口 (ElectronApi)
 */
export interface ElectronApi {
  system: {
    ping: (_payload?: void, options?: IpcCallOptions) => Promise<Result<PingResult>>;
    getSystemInfo: (_payload?: void, options?: IpcCallOptions) => Promise<Result<SystemInfo>>;
    getAutoLaunchStatus: (
      _payload?: void,
      options?: IpcCallOptions,
    ) => Promise<Result<AutoLaunchStatus>>;
    getPlatform: () => string;
  };
  window: {
    onCloseRequested: TransientEventSubscriber;
    closeReady: (
      _payload?: void,
      options?: IpcCallOptions,
    ) => Promise<Result<{ success: boolean }>>;
    closeRespond: (
      choice: CloseBehaviorChoice,
      options?: IpcCallOptions,
    ) => Promise<Result<{ success: boolean }>>;
  };
  config: {
    get: (_payload?: void, options?: IpcCallOptions) => Promise<Result<AppConfig>>;
    update: (input: UpdateConfigInput, options?: IpcCallOptions) => Promise<Result<AppConfig>>;
    reset: (_payload?: void, options?: IpcCallOptions) => Promise<Result<AppConfig>>;
    testConnection: (
      input: TestConnectionInput,
      options?: IpcCallOptions,
    ) => Promise<Result<TestConnectionResult>>;
    onChanged?: (cb: (config: AppConfig) => void) => () => void;
  };
  personas: {
    list: (_payload?: void, options?: IpcCallOptions) => Promise<Result<PersonaDto[]>>;
    save: (input: SavePersonaInput, options?: IpcCallOptions) => Promise<Result<PersonaDto>>;
    delete: (
      input: DeletePersonaInput,
      options?: IpcCallOptions,
    ) => Promise<Result<{ deleted: boolean; fallbackDefaultId: string }>>;
    setDefault: (
      input: SetDefaultPersonaInput,
      options?: IpcCallOptions,
    ) => Promise<Result<{ defaultId: string }>>;
    onChanged: (cb: (personas: PersonaDto[]) => void) => () => void;
  };
  backup: {
    export: (
      input: ExportBackupInput,
      options?: IpcCallOptions,
    ) => Promise<Result<ExportBackupResult>>;
    selectAndInspect: (
      _payload?: void,
      options?: IpcCallOptions,
    ) => Promise<Result<SelectBackupResult>>;
    import: (
      input: ImportBackupInput,
      options?: IpcCallOptions,
    ) => Promise<Result<ImportBackupResult>>;
  };
  diagnostics: {
    log: (input: LogInput, options?: IpcCallOptions) => Promise<Result<{ success: boolean }>>;
    openLogFolder: (
      _payload?: void,
      options?: IpcCallOptions,
    ) => Promise<Result<OpenLogFolderResult>>;
    performAction: (
      input: PerformActionInput,
      options?: IpcCallOptions,
    ) => Promise<Result<ActionResult>>;
  };
  shell: {
    showItemInFolder: (
      input: ShowItemInFolderInput,
      options?: IpcCallOptions,
    ) => Promise<Result<{ success: boolean }>>;
    openExternal: (url: string, options?: IpcCallOptions) => Promise<Result<{ success: boolean }>>;
  };
  updater: {
    getState: (_payload?: void, options?: IpcCallOptions) => Promise<Result<UpdaterSnapshot>>;
    check: (_payload?: void, options?: IpcCallOptions) => Promise<Result<UpdaterSnapshot>>;
    download: (_payload?: void, options?: IpcCallOptions) => Promise<Result<UpdaterSnapshot>>;
    cancel: (_payload?: void, options?: IpcCallOptions) => Promise<Result<UpdaterSnapshot>>;
    install: (_payload?: void, options?: IpcCallOptions) => Promise<Result<{ success: boolean }>>;
    openWindow: (
      _payload?: void,
      options?: IpcCallOptions,
    ) => Promise<Result<{ success: boolean }>>;
    closeWindow: (
      _payload?: void,
      options?: IpcCallOptions,
    ) => Promise<Result<{ success: boolean }>>;
    /** 返回取消订阅函数，渲染层必须在 useEffect cleanup 中调用 */
    onStateChanged: StickyEventSubscriber<UpdaterSnapshot>;
    onProgressChanged: TransientEventSubscriber<UpdaterProgress>;
  };
  translation: {
    translate: (
      input: TranslationInput,
      options?: IpcCallOptions,
    ) => Promise<Result<{ requestId: string }>>;
    abort: (
      input: AbortTranslationInput,
      options?: IpcCallOptions,
    ) => Promise<Result<{ success: boolean }>>;
    onChunk: (cb: (event: TranslationChunkEvent) => void) => () => void;
    onLocalReady: (cb: (event: TranslationLocalReadyEvent) => void) => () => void;
    onDecided: (cb: (event: TranslationDecidedEvent) => void) => () => void;
    onFinish: (cb: (event: TranslationFinishEvent) => void) => () => void;
    onError: (cb: (event: TranslationErrorEvent) => void) => () => void;
  };
  card: {
    hide: (_payload?: void, options?: IpcCallOptions) => Promise<Result<{ success: boolean }>>;
    setPin: (pin: boolean, options?: IpcCallOptions) => Promise<Result<{ success: boolean }>>;
    copyText: (text: string, options?: IpcCallOptions) => Promise<Result<{ success: boolean }>>;
    openInHome: (data?: unknown, options?: IpcCallOptions) => Promise<Result<{ success: boolean }>>;
    onAction: (cb: (payload: CardActionPayload) => void) => () => void;
    onOpenInHome?: (cb: (payload: unknown) => void) => () => void;
  };
  vocabulary: {
    save: (input: SaveWordInput, options?: IpcCallOptions) => Promise<Result<SaveWordResult>>;
    list: (input?: ListWordsInput, options?: IpcCallOptions) => Promise<Result<ListWordsResult>>;
    getByWord: (
      word: string,
      options?: IpcCallOptions,
    ) => Promise<Result<VocabularyRecordDto | null>>;
    getCount: (_payload?: void, options?: IpcCallOptions) => Promise<Result<{ count: number }>>;
    deleteWord: (
      input: DeleteWordInput,
      options?: IpcCallOptions,
    ) => Promise<Result<{ batchId: string; affectedCount: number }>>;
    undoDelete: (
      input: UndoDeleteInput,
      options?: IpcCallOptions,
    ) => Promise<Result<{ restoredCount: number }>>;
    clearAll: (
      _payload?: void,
      options?: IpcCallOptions,
    ) => Promise<Result<{ batchId: string; affectedCount: number }>>;
    exportCsv: (
      _payload?: void,
      options?: IpcCallOptions,
    ) => Promise<Result<{ csv: string; count: number }>>;
    onChanged: (cb: (payload?: unknown) => void) => () => void;
  };
  history: {
    get: (_payload?: void, options?: IpcCallOptions) => Promise<Result<TranslationHistoryItem[]>>;
    deleteItem: (
      input: DeleteHistoryInput,
      options?: IpcCallOptions,
    ) => Promise<Result<{ success: boolean }>>;
    clear: (_payload?: void, options?: IpcCallOptions) => Promise<Result<{ success: boolean }>>;
    onChanged: (cb: (items: TranslationHistoryItem[]) => void) => () => void;
  };
  // 遵循 specs-electron-fullstack / renderer/ipc-consumption.md 安全规范
  getPathForFile: (file: File) => string;
  invokeTraced?: <R = unknown, T = unknown>(
    channel: string,
    data?: T,
    options?: IpcCallOptions,
  ) => Promise<R>;
}
