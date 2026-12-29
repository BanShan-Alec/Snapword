import type {
  ExportBackupResult,
  ImportBackupInput,
  ImportBackupResult,
  SelectBackupResult,
} from '../schemas/backup';
import type { CardOpenInHomeInput } from '../schemas/card';
import type { CloseBehaviorChoice } from '../schemas/close-behavior';
import type { AppConfig, TestConnectionResult, UpdateConfigInput } from '../schemas/config';
import type { DeepLinkAction } from '../schemas/deep-link';
import type { LogInput, PerformActionInput, RunSelfCheckInput } from '../schemas/diagnostics';
import type {
  DeleteHistoryInput,
  ListHistoryInput,
  ListHistoryResult,
  TranslationHistoryItem,
} from '../schemas/history';
import type {
  CancelLocalModelDownloadInput,
  DeleteLocalModelInput,
  DownloadLocalModelInput,
  LocalModelProgressEvent,
} from '../schemas/local-model';
import type {
  CreateProviderInput,
  DeleteProviderInput,
  FetchProviderModelsInput,
  ProviderConnectivityTestInput,
  SetProviderApiKeyInput,
  UpdateModelAssignmentsInput,
  UpdateProviderInput,
} from '../schemas/model-providers';
import type {
  ListPageTranslationHistoryInput,
  ListPageTranslationHistoryResult,
  OpenPageTranslationSourceInput,
} from '../schemas/page-translation-history';
import type {
  DeletePersonaInput,
  PersonaDto,
  SavePersonaInput,
  SetDefaultPersonaInput,
} from '../schemas/personas';
import type { OpenExternalInput, ShowItemInFolderInput } from '../schemas/shell';
import type {
  DeleteTermInput,
  SaveTermInput,
  TermChangedEvent,
  TermDto,
  ToggleTermEnabledInput,
  UndoDeleteTermInput,
} from '../schemas/terms';
import type { AbortTranslationInput, TranslationInput } from '../schemas/translate';
import type { UpdaterCheckInput } from '../schemas/updater';
import type {
  DeleteWordInput,
  ListWordsInput,
  ListWordsResult,
  SaveWordInput,
  SaveWordResult,
  UndoDeleteInput,
  UpdateWordTagsInput,
  VocabularyRecordDto,
} from '../schemas/vocabulary';
import type { CardActionPayload, ClipboardFallbackSnapshot } from './card';
import type {
  ActionResult,
  ClearLogsResult,
  OpenLogFolderResult,
  SelfCheckReport,
} from './diagnostics';
import type {
  LocalLlmReleaseRuntimeResult,
  LocalLlmRuntimeStatus,
  LocalModelCancelResult,
  LocalModelCatalogSnapshot,
  LocalModelDeleteResult,
  LocalModelDownloadResult,
} from './local-model';
import type { Result } from './result';
import type { AutoLaunchStatus, PingResult, SystemInfo } from './system';
import type { IpcCallOptions } from './telemetry';
import type {
  TranslationAbortedEvent,
  TranslationChunkEvent,
  TranslationDecidedEvent,
  TranslationErrorEvent,
  TranslationFinishEvent,
  TranslationLocalReadyEvent,
} from './translate';
import type { UpdaterProgress, UpdaterSnapshot } from './updater';

export type Unsubscribe = () => void;

declare const STICKY_EVENT_BRAND: unique symbol;
declare const EVENT_CHANNEL_BRAND: unique symbol;

/**
 * 粘性状态推送通道：常驻监听 + 微任务缓存重放，挂载即得最新状态（须由 preload createStickyChannel 创建）。
 */
export type StickyEventSubscriber<T> = ((cb: (data: T) => void) => Unsubscribe) & {
  readonly [STICKY_EVENT_BRAND]: 'sticky';
};

/**
 * 普通事件推送通道：标准发布订阅，错过即错过，订阅必须成对释放（须由 preload createEventChannel 创建）。
 * T 为 void 时表示无载荷通知（主进程 send 不传 payload，preload 透传 `undefined` 给回调）。
 */
export type EventChannelSubscriber<T = void> = ([T] extends [void]
  ? (cb: () => void) => Unsubscribe
  : (cb: (data: T) => void) => Unsubscribe) & {
  readonly [EVENT_CHANNEL_BRAND]: 'event';
};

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
    onCloseRequested: EventChannelSubscriber;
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
      input: ProviderConnectivityTestInput,
      options?: IpcCallOptions,
    ) => Promise<Result<TestConnectionResult>>;
    onChanged: StickyEventSubscriber<AppConfig>;
  };
  /**
   * 模型服务商池与场景指派（ADR-0013）：密钥单向写入（永无回读），
   * CRUD / 指派变更后统一返回最新 AppConfig 并经 CONFIG_EVENT_CHANGED 广播。
   */
  modelProvider: {
    create: (input: CreateProviderInput, options?: IpcCallOptions) => Promise<Result<AppConfig>>;
    update: (input: UpdateProviderInput, options?: IpcCallOptions) => Promise<Result<AppConfig>>;
    delete: (input: DeleteProviderInput, options?: IpcCallOptions) => Promise<Result<AppConfig>>;
    setApiKey: (
      input: SetProviderApiKeyInput,
      options?: IpcCallOptions,
    ) => Promise<Result<AppConfig>>;
    updateModelAssignments: (
      input: UpdateModelAssignmentsInput,
      options?: IpcCallOptions,
    ) => Promise<Result<AppConfig>>;
    fetchModels: (
      input: FetchProviderModelsInput,
      options?: IpcCallOptions,
    ) => Promise<Result<string[]>>;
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
    onChanged: EventChannelSubscriber<PersonaDto[]>;
  };
  backup: {
    export: (_payload?: void, options?: IpcCallOptions) => Promise<Result<ExportBackupResult>>;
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
    runSelfCheck: (
      input?: RunSelfCheckInput,
      options?: IpcCallOptions,
    ) => Promise<Result<SelfCheckReport>>;
    clearLogs: (_payload?: void, options?: IpcCallOptions) => Promise<Result<ClearLogsResult>>;
  };
  shell: {
    showItemInFolder: (
      input: ShowItemInFolderInput,
      options?: IpcCallOptions,
    ) => Promise<Result<{ success: boolean }>>;
    openExternal: (
      url: OpenExternalInput,
      options?: IpcCallOptions,
    ) => Promise<Result<{ success: boolean }>>;
  };
  updater: {
    getState: (_payload?: void, options?: IpcCallOptions) => Promise<Result<UpdaterSnapshot>>;
    check: (input: UpdaterCheckInput, options?: IpcCallOptions) => Promise<Result<UpdaterSnapshot>>;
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
    onStateChanged: StickyEventSubscriber<UpdaterSnapshot>;
    onProgressChanged: EventChannelSubscriber<UpdaterProgress>;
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
    onChunk: EventChannelSubscriber<TranslationChunkEvent>;
    onLocalReady: EventChannelSubscriber<TranslationLocalReadyEvent>;
    onDecided: EventChannelSubscriber<TranslationDecidedEvent>;
    onFinish: EventChannelSubscriber<TranslationFinishEvent>;
    onError: EventChannelSubscriber<TranslationErrorEvent>;
    /** 「一停全停」终止广播：命中当前在途 requestId 即切已停止态并保留已输出片段 */
    onAborted: EventChannelSubscriber<TranslationAbortedEvent>;
  };
  card: {
    hide: (_payload?: void, options?: IpcCallOptions) => Promise<Result<{ success: boolean }>>;
    setPin: (pin: boolean, options?: IpcCallOptions) => Promise<Result<{ success: boolean }>>;
    copyText: (text: string, options?: IpcCallOptions) => Promise<Result<{ success: boolean }>>;
    openInHome: (
      data?: CardOpenInHomeInput,
      options?: IpcCallOptions,
    ) => Promise<Result<{ success: boolean }>>;
    /** 划词失效兜底：单次读取剪贴板并返回结构化评估结果（绝不后台监听、绝不模拟按键） */
    readClipboard: (
      _payload?: void,
      options?: IpcCallOptions,
    ) => Promise<Result<ClipboardFallbackSnapshot>>;
    onAction: StickyEventSubscriber<CardActionPayload>;
    onOpenInHome: EventChannelSubscriber<CardOpenInHomeInput>;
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
    updateTags: (
      input: UpdateWordTagsInput,
      options?: IpcCallOptions,
    ) => Promise<Result<VocabularyRecordDto>>;
    onChanged: EventChannelSubscriber<unknown>;
  };
  terms: {
    list: (_payload?: void, options?: IpcCallOptions) => Promise<Result<TermDto[]>>;
    save: (input: SaveTermInput, options?: IpcCallOptions) => Promise<Result<TermDto>>;
    toggleEnabled: (
      input: ToggleTermEnabledInput,
      options?: IpcCallOptions,
    ) => Promise<Result<TermDto>>;
    deleteTerm: (
      input: DeleteTermInput,
      options?: IpcCallOptions,
    ) => Promise<Result<{ batchId: string; affectedCount: number }>>;
    undoDelete: (
      input: UndoDeleteTermInput,
      options?: IpcCallOptions,
    ) => Promise<Result<{ restoredCount: number }>>;
    onChanged: EventChannelSubscriber<TermChangedEvent>;
  };
  history: {
    get: (
      input?: ListHistoryInput,
      options?: IpcCallOptions,
    ) => Promise<Result<TranslationHistoryItem[]>>;
    list: (
      input?: ListHistoryInput,
      options?: IpcCallOptions,
    ) => Promise<Result<ListHistoryResult>>;
    deleteItem: (
      input: DeleteHistoryInput,
      options?: IpcCallOptions,
    ) => Promise<Result<{ success: boolean }>>;
    clear: (_payload?: void, options?: IpcCallOptions) => Promise<Result<{ success: boolean }>>;
    onChanged: EventChannelSubscriber<TranslationHistoryItem[]>;
  };
  /** 端侧模型按需下载、管理与运行时生命周期域（#108 / #110） */
  localModel: {
    list: (_payload?: void, options?: IpcCallOptions) => Promise<Result<LocalModelCatalogSnapshot>>;
    download: (
      input: DownloadLocalModelInput,
      options?: IpcCallOptions,
    ) => Promise<Result<LocalModelDownloadResult>>;
    cancel: (
      input: CancelLocalModelDownloadInput,
      options?: IpcCallOptions,
    ) => Promise<Result<LocalModelCancelResult>>;
    delete: (
      input: DeleteLocalModelInput,
      options?: IpcCallOptions,
    ) => Promise<Result<LocalModelDeleteResult>>;
    onProgress: EventChannelSubscriber<LocalModelProgressEvent>;
    getRuntimeStatus: (
      _payload?: void,
      options?: IpcCallOptions,
    ) => Promise<Result<LocalLlmRuntimeStatus>>;
    releaseRuntime: (
      _payload?: void,
      options?: IpcCallOptions,
    ) => Promise<Result<LocalLlmReleaseRuntimeResult>>;
    onRuntimeStatus: StickyEventSubscriber<LocalLlmRuntimeStatus>;
  };
  pageTranslationHistory: {
    list: (
      input?: ListPageTranslationHistoryInput,
      options?: IpcCallOptions,
    ) => Promise<Result<ListPageTranslationHistoryResult>>;
    /**
     * 只读导航：用系统默认浏览器打开某条记录的来源页面。
     * 主进程只校验协议为 http/https（来源站点不受 `shell.openExternal` 的 origin 白名单约束）。
     */
    openSource: (
      url: OpenPageTranslationSourceInput,
      options?: IpcCallOptions,
    ) => Promise<Result<{ success: boolean }>>;
  };
  deepLink: {
    /** 自定义协议深链动作（ADR-0018 / ADR-0005）：粘性通道确保冷启动晚挂载零丢失 */
    onAction: StickyEventSubscriber<DeepLinkAction>;
  };
  // 遵循 specs-electron-fullstack / renderer/ipc-consumption.md 安全规范
  getPathForFile: (file: File) => string;
}
