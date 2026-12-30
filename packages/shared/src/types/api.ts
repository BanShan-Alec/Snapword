import { IPC_CHANNELS } from '../constants/ipc-channels';
import type {
  ExportBackupResult,
  ImportBackupInput,
  ImportBackupResult,
  SelectBackupResult,
} from '../schemas/backup';
import type { CardCopyInput, CardOpenInHomeInput, CardPinInput } from '../schemas/card';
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
  GetByWordInput,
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
 *
 * 键即 IPC 通道常量（`IPC_CHANNELS.*`）：渲染层调用点写的就是线协议通道名，
 * preload 的 `defineIpcBridge` 直接按键生成转发器——「方法名 ↔ 通道」的手写配对在结构上不存在。
 * 非通道成员（同步本地桥，不经 ipcRenderer、无 Result 包装）单独列在接口开头，
 * 不参与 `IpcInvokeChannel` / `IpcStickyChannel` / `IpcEventChannel` 的判定。
 */
export interface ElectronApi {
  // ── 非通道成员：同步本地桥 ────────────────────────────────────────────────
  /** 平台标识（process.platform），供 CSS 平台类名避让系统标题栏 */
  getPlatform: () => string;
  /** 拖拽/选中文件的真实系统路径（webUtils.getPathForFile） */
  getPathForFile: (file: File) => string;

  // ── 请求-响应通道（返回 Promise<Result<T>>） ───────────────────────────────
  [IPC_CHANNELS.SYSTEM_PING]: (
    _payload?: void,
    options?: IpcCallOptions,
  ) => Promise<Result<PingResult>>;
  [IPC_CHANNELS.SYSTEM_GET_INFO]: (
    _payload?: void,
    options?: IpcCallOptions,
  ) => Promise<Result<SystemInfo>>;
  [IPC_CHANNELS.SYSTEM_GET_AUTO_LAUNCH_STATUS]: (
    _payload?: void,
    options?: IpcCallOptions,
  ) => Promise<Result<AutoLaunchStatus>>;
  [IPC_CHANNELS.WINDOW_CLOSE_READY]: (
    _payload?: void,
    options?: IpcCallOptions,
  ) => Promise<Result<{ success: boolean }>>;
  [IPC_CHANNELS.WINDOW_CLOSE_RESPOND]: (
    choice: CloseBehaviorChoice,
    options?: IpcCallOptions,
  ) => Promise<Result<{ success: boolean }>>;
  [IPC_CHANNELS.CONFIG_GET]: (
    _payload?: void,
    options?: IpcCallOptions,
  ) => Promise<Result<AppConfig>>;
  [IPC_CHANNELS.CONFIG_UPDATE]: (
    input: UpdateConfigInput,
    options?: IpcCallOptions,
  ) => Promise<Result<AppConfig>>;
  [IPC_CHANNELS.CONFIG_RESET]: (
    _payload?: void,
    options?: IpcCallOptions,
  ) => Promise<Result<AppConfig>>;
  [IPC_CHANNELS.CONFIG_TEST_CONNECTION]: (
    input: ProviderConnectivityTestInput,
    options?: IpcCallOptions,
  ) => Promise<Result<TestConnectionResult>>;
  /** 模型服务商池与场景指派（ADR-0013）：密钥单向写入（永无回读），变更后广播 CONFIG_EVENT_CHANGED */
  [IPC_CHANNELS.CONFIG_PROVIDER_CREATE]: (
    input: CreateProviderInput,
    options?: IpcCallOptions,
  ) => Promise<Result<AppConfig>>;
  [IPC_CHANNELS.CONFIG_PROVIDER_UPDATE]: (
    input: UpdateProviderInput,
    options?: IpcCallOptions,
  ) => Promise<Result<AppConfig>>;
  [IPC_CHANNELS.CONFIG_PROVIDER_DELETE]: (
    input: DeleteProviderInput,
    options?: IpcCallOptions,
  ) => Promise<Result<AppConfig>>;
  [IPC_CHANNELS.CONFIG_PROVIDER_SET_API_KEY]: (
    input: SetProviderApiKeyInput,
    options?: IpcCallOptions,
  ) => Promise<Result<AppConfig>>;
  [IPC_CHANNELS.CONFIG_UPDATE_MODEL_ASSIGNMENTS]: (
    input: UpdateModelAssignmentsInput,
    options?: IpcCallOptions,
  ) => Promise<Result<AppConfig>>;
  [IPC_CHANNELS.CONFIG_FETCH_MODELS]: (
    input: FetchProviderModelsInput,
    options?: IpcCallOptions,
  ) => Promise<Result<string[]>>;
  [IPC_CHANNELS.PERSONAS_LIST]: (
    _payload?: void,
    options?: IpcCallOptions,
  ) => Promise<Result<PersonaDto[]>>;
  [IPC_CHANNELS.PERSONAS_SAVE]: (
    input: SavePersonaInput,
    options?: IpcCallOptions,
  ) => Promise<Result<PersonaDto>>;
  [IPC_CHANNELS.PERSONAS_DELETE]: (
    input: DeletePersonaInput,
    options?: IpcCallOptions,
  ) => Promise<Result<{ deleted: boolean; fallbackDefaultId: string }>>;
  [IPC_CHANNELS.PERSONAS_SET_DEFAULT]: (
    input: SetDefaultPersonaInput,
    options?: IpcCallOptions,
  ) => Promise<Result<{ defaultId: string }>>;
  [IPC_CHANNELS.BACKUP_EXPORT]: (
    _payload?: void,
    options?: IpcCallOptions,
  ) => Promise<Result<ExportBackupResult>>;
  [IPC_CHANNELS.BACKUP_SELECT_AND_INSPECT]: (
    _payload?: void,
    options?: IpcCallOptions,
  ) => Promise<Result<SelectBackupResult>>;
  [IPC_CHANNELS.BACKUP_IMPORT]: (
    input: ImportBackupInput,
    options?: IpcCallOptions,
  ) => Promise<Result<ImportBackupResult>>;
  [IPC_CHANNELS.DIAGNOSTICS_LOG]: (
    input: LogInput,
    options?: IpcCallOptions,
  ) => Promise<Result<{ success: boolean }>>;
  [IPC_CHANNELS.DIAGNOSTICS_OPEN_LOG_FOLDER]: (
    _payload?: void,
    options?: IpcCallOptions,
  ) => Promise<Result<OpenLogFolderResult>>;
  [IPC_CHANNELS.DIAGNOSTICS_PERFORM_ACTION]: (
    input: PerformActionInput,
    options?: IpcCallOptions,
  ) => Promise<Result<ActionResult>>;
  [IPC_CHANNELS.DIAGNOSTICS_RUN_SELF_CHECK]: (
    input?: RunSelfCheckInput,
    options?: IpcCallOptions,
  ) => Promise<Result<SelfCheckReport>>;
  [IPC_CHANNELS.DIAGNOSTICS_CLEAR_LOGS]: (
    _payload?: void,
    options?: IpcCallOptions,
  ) => Promise<Result<ClearLogsResult>>;
  [IPC_CHANNELS.SHELL_SHOW_ITEM_IN_FOLDER]: (
    input: ShowItemInFolderInput,
    options?: IpcCallOptions,
  ) => Promise<Result<{ success: boolean }>>;
  [IPC_CHANNELS.SHELL_OPEN_EXTERNAL]: (
    url: OpenExternalInput,
    options?: IpcCallOptions,
  ) => Promise<Result<{ success: boolean }>>;
  [IPC_CHANNELS.UPDATER_GET_STATE]: (
    _payload?: void,
    options?: IpcCallOptions,
  ) => Promise<Result<UpdaterSnapshot>>;
  [IPC_CHANNELS.UPDATER_CHECK]: (
    input: UpdaterCheckInput,
    options?: IpcCallOptions,
  ) => Promise<Result<UpdaterSnapshot>>;
  [IPC_CHANNELS.UPDATER_DOWNLOAD]: (
    _payload?: void,
    options?: IpcCallOptions,
  ) => Promise<Result<UpdaterSnapshot>>;
  [IPC_CHANNELS.UPDATER_CANCEL]: (
    _payload?: void,
    options?: IpcCallOptions,
  ) => Promise<Result<UpdaterSnapshot>>;
  [IPC_CHANNELS.UPDATER_INSTALL]: (
    _payload?: void,
    options?: IpcCallOptions,
  ) => Promise<Result<{ success: boolean }>>;
  [IPC_CHANNELS.UPDATER_OPEN_WINDOW]: (
    _payload?: void,
    options?: IpcCallOptions,
  ) => Promise<Result<{ success: boolean }>>;
  [IPC_CHANNELS.UPDATER_CLOSE_WINDOW]: (
    _payload?: void,
    options?: IpcCallOptions,
  ) => Promise<Result<{ success: boolean }>>;
  [IPC_CHANNELS.TRANSLATION_TRANSLATE]: (
    input: TranslationInput,
    options?: IpcCallOptions,
  ) => Promise<Result<{ requestId: string }>>;
  [IPC_CHANNELS.TRANSLATION_ABORT]: (
    input: AbortTranslationInput,
    options?: IpcCallOptions,
  ) => Promise<Result<{ success: boolean }>>;
  [IPC_CHANNELS.CARD_HIDE]: (
    _payload?: void,
    options?: IpcCallOptions,
  ) => Promise<Result<{ success: boolean }>>;
  [IPC_CHANNELS.CARD_PIN_TOGGLE]: (
    input: CardPinInput,
    options?: IpcCallOptions,
  ) => Promise<Result<{ success: boolean }>>;
  [IPC_CHANNELS.CARD_COPY_TEXT]: (
    input: CardCopyInput,
    options?: IpcCallOptions,
  ) => Promise<Result<{ success: boolean }>>;
  [IPC_CHANNELS.CARD_OPEN_IN_HOME]: (
    data?: CardOpenInHomeInput,
    options?: IpcCallOptions,
  ) => Promise<Result<{ success: boolean }>>;
  /** 划词失效兜底：单次读取剪贴板并返回结构化评估结果（绝不后台监听） */
  [IPC_CHANNELS.CARD_READ_CLIPBOARD]: (
    _payload?: void,
    options?: IpcCallOptions,
  ) => Promise<Result<ClipboardFallbackSnapshot>>;
  [IPC_CHANNELS.VOCABULARY_SAVE]: (
    input: SaveWordInput,
    options?: IpcCallOptions,
  ) => Promise<Result<SaveWordResult>>;
  [IPC_CHANNELS.VOCABULARY_LIST]: (
    input?: ListWordsInput,
    options?: IpcCallOptions,
  ) => Promise<Result<ListWordsResult>>;
  [IPC_CHANNELS.VOCABULARY_GET_BY_WORD]: (
    input: GetByWordInput,
    options?: IpcCallOptions,
  ) => Promise<Result<VocabularyRecordDto | null>>;
  [IPC_CHANNELS.VOCABULARY_COUNT]: (
    _payload?: void,
    options?: IpcCallOptions,
  ) => Promise<Result<{ count: number }>>;
  [IPC_CHANNELS.VOCABULARY_DELETE]: (
    input: DeleteWordInput,
    options?: IpcCallOptions,
  ) => Promise<Result<{ batchId: string; affectedCount: number }>>;
  [IPC_CHANNELS.VOCABULARY_UNDO_DELETE]: (
    input: UndoDeleteInput,
    options?: IpcCallOptions,
  ) => Promise<Result<{ restoredCount: number }>>;
  [IPC_CHANNELS.VOCABULARY_CLEAR]: (
    _payload?: void,
    options?: IpcCallOptions,
  ) => Promise<Result<{ batchId: string; affectedCount: number }>>;
  [IPC_CHANNELS.VOCABULARY_EXPORT_CSV]: (
    _payload?: void,
    options?: IpcCallOptions,
  ) => Promise<Result<{ csv: string; count: number }>>;
  [IPC_CHANNELS.VOCABULARY_UPDATE_TAGS]: (
    input: UpdateWordTagsInput,
    options?: IpcCallOptions,
  ) => Promise<Result<VocabularyRecordDto>>;
  [IPC_CHANNELS.TERMS_LIST]: (
    _payload?: void,
    options?: IpcCallOptions,
  ) => Promise<Result<TermDto[]>>;
  [IPC_CHANNELS.TERMS_SAVE]: (
    input: SaveTermInput,
    options?: IpcCallOptions,
  ) => Promise<Result<TermDto>>;
  [IPC_CHANNELS.TERMS_TOGGLE_ENABLED]: (
    input: ToggleTermEnabledInput,
    options?: IpcCallOptions,
  ) => Promise<Result<TermDto>>;
  [IPC_CHANNELS.TERMS_DELETE]: (
    input: DeleteTermInput,
    options?: IpcCallOptions,
  ) => Promise<Result<{ batchId: string; affectedCount: number }>>;
  [IPC_CHANNELS.TERMS_UNDO_DELETE]: (
    input: UndoDeleteTermInput,
    options?: IpcCallOptions,
  ) => Promise<Result<{ restoredCount: number }>>;
  [IPC_CHANNELS.HISTORY_GET]: (
    input?: ListHistoryInput,
    options?: IpcCallOptions,
  ) => Promise<Result<TranslationHistoryItem[]>>;
  [IPC_CHANNELS.HISTORY_LIST]: (
    input?: ListHistoryInput,
    options?: IpcCallOptions,
  ) => Promise<Result<ListHistoryResult>>;
  [IPC_CHANNELS.HISTORY_DELETE]: (
    input: DeleteHistoryInput,
    options?: IpcCallOptions,
  ) => Promise<Result<{ success: boolean }>>;
  [IPC_CHANNELS.HISTORY_CLEAR]: (
    _payload?: void,
    options?: IpcCallOptions,
  ) => Promise<Result<{ success: boolean }>>;
  [IPC_CHANNELS.PAGE_TRANSLATION_HISTORY_LIST]: (
    input?: ListPageTranslationHistoryInput,
    options?: IpcCallOptions,
  ) => Promise<Result<ListPageTranslationHistoryResult>>;
  /** 只读导航：用系统默认浏览器打开来源页面（仅校验 http/https 协议闸门，不走 origin 白名单） */
  [IPC_CHANNELS.PAGE_TRANSLATION_HISTORY_OPEN_SOURCE]: (
    url: OpenPageTranslationSourceInput,
    options?: IpcCallOptions,
  ) => Promise<Result<{ success: boolean }>>;
  /** 端侧模型按需下载、管理与运行时生命周期域（#108 / #110 / ADR-0019） */
  [IPC_CHANNELS.LOCAL_MODEL_LIST]: (
    _payload?: void,
    options?: IpcCallOptions,
  ) => Promise<Result<LocalModelCatalogSnapshot>>;
  [IPC_CHANNELS.LOCAL_MODEL_DOWNLOAD]: (
    input: DownloadLocalModelInput,
    options?: IpcCallOptions,
  ) => Promise<Result<LocalModelDownloadResult>>;
  [IPC_CHANNELS.LOCAL_MODEL_CANCEL]: (
    input: CancelLocalModelDownloadInput,
    options?: IpcCallOptions,
  ) => Promise<Result<LocalModelCancelResult>>;
  [IPC_CHANNELS.LOCAL_MODEL_DELETE]: (
    input: DeleteLocalModelInput,
    options?: IpcCallOptions,
  ) => Promise<Result<LocalModelDeleteResult>>;
  [IPC_CHANNELS.LOCAL_MODEL_GET_RUNTIME_STATUS]: (
    _payload?: void,
    options?: IpcCallOptions,
  ) => Promise<Result<LocalLlmRuntimeStatus>>;
  [IPC_CHANNELS.LOCAL_MODEL_RELEASE_RUNTIME]: (
    _payload?: void,
    options?: IpcCallOptions,
  ) => Promise<Result<LocalLlmReleaseRuntimeResult>>;

  // ── 粘性推送通道（挂载即得最新快照） ──────────────────────────────────────
  [IPC_CHANNELS.CONFIG_EVENT_CHANGED]: StickyEventSubscriber<AppConfig>;
  [IPC_CHANNELS.UPDATER_EVENT_STATE]: StickyEventSubscriber<UpdaterSnapshot>;
  [IPC_CHANNELS.CARD_EVENT_ACTION]: StickyEventSubscriber<CardActionPayload>;
  /** 自定义协议深链动作（ADR-0018 / ADR-0005）：粘性通道确保冷启动晚挂载零丢失 */
  [IPC_CHANNELS.DEEP_LINK_EVENT_ACTION]: StickyEventSubscriber<DeepLinkAction>;
  [IPC_CHANNELS.LOCAL_MODEL_EVENT_RUNTIME_STATUS]: StickyEventSubscriber<LocalLlmRuntimeStatus>;

  // ── 普通事件推送通道（错过即错过，订阅成对释放） ──────────────────────────
  [IPC_CHANNELS.WINDOW_CLOSE_REQUESTED]: EventChannelSubscriber;
  [IPC_CHANNELS.PERSONAS_EVENT_CHANGED]: EventChannelSubscriber<PersonaDto[]>;
  [IPC_CHANNELS.UPDATER_EVENT_PROGRESS]: EventChannelSubscriber<UpdaterProgress>;
  [IPC_CHANNELS.TRANSLATION_EVENT_CHUNK]: EventChannelSubscriber<TranslationChunkEvent>;
  [IPC_CHANNELS.TRANSLATION_EVENT_LOCAL_READY]: EventChannelSubscriber<TranslationLocalReadyEvent>;
  [IPC_CHANNELS.TRANSLATION_EVENT_DECIDED]: EventChannelSubscriber<TranslationDecidedEvent>;
  [IPC_CHANNELS.TRANSLATION_EVENT_FINISH]: EventChannelSubscriber<TranslationFinishEvent>;
  [IPC_CHANNELS.TRANSLATION_EVENT_ERROR]: EventChannelSubscriber<TranslationErrorEvent>;
  /** 「一停全停」终止广播：命中当前在途 requestId 即切已停止态并保留已输出片段 */
  [IPC_CHANNELS.TRANSLATION_EVENT_ABORTED]: EventChannelSubscriber<TranslationAbortedEvent>;
  [IPC_CHANNELS.CARD_EVENT_OPEN_IN_HOME]: EventChannelSubscriber<CardOpenInHomeInput>;
  [IPC_CHANNELS.VOCABULARY_EVENT_CHANGED]: EventChannelSubscriber<unknown>;
  [IPC_CHANNELS.TERMS_EVENT_CHANGED]: EventChannelSubscriber<TermChangedEvent>;
  [IPC_CHANNELS.HISTORY_EVENT_CHANGED]: EventChannelSubscriber<TranslationHistoryItem[]>;
  [IPC_CHANNELS.LOCAL_MODEL_EVENT_PROGRESS]: EventChannelSubscriber<LocalModelProgressEvent>;
}

/** 契约里「请求-响应」形态的通道键（preload 桥接表与渲染层 callIpc / useIpc 共用） */
export type IpcInvokeChannel = {
  [C in keyof ElectronApi & string]: ElectronApi[C] extends (
    ...args: never[]
  ) => Promise<Result<unknown>>
    ? C
    : never;
}[keyof ElectronApi & string];

/** 契约里「粘性推送」形态的通道键 */
export type IpcStickyChannel = {
  [C in keyof ElectronApi & string]: ElectronApi[C] extends StickyEventSubscriber<unknown>
    ? C
    : never;
}[keyof ElectronApi & string];

/** 契约里「普通事件推送」形态的通道键 */
export type IpcEventChannel = {
  [C in keyof ElectronApi & string]: ElectronApi[C] extends
    | EventChannelSubscriber<unknown>
    | EventChannelSubscriber<void>
    ? C
    : never;
}[keyof ElectronApi & string];

/** 全部推送通道键（粘性 + 普通事件），供渲染层 subscribeIpc 与 preload event 组使用 */
export type IpcPushChannel = IpcStickyChannel | IpcEventChannel;
