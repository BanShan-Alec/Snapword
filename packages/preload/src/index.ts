// @sentry/electron/preload 通过 vite.config.ts 的 ssr.noExternal: true 完全内联打包进 dist/index.cjs，
// 运行时零外部依赖，故作为 devDependencies 安装与管理
import '@sentry/electron/preload';
import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import type { ImportBackupInput } from '@app/shared/schemas/backup';
import type { CardOpenInHomeInput } from '@app/shared/schemas/card';
import type { CloseBehaviorChoice } from '@app/shared/schemas/close-behavior';
import type { AppConfig, UpdateConfigInput } from '@app/shared/schemas/config';
import type { DeepLinkAction } from '@app/shared/schemas/deep-link';
import type {
  LogInput,
  PerformActionInput,
  RunSelfCheckInput,
} from '@app/shared/schemas/diagnostics';
import type {
  DeleteHistoryInput,
  ListHistoryInput,
  TranslationHistoryItem,
} from '@app/shared/schemas/history';
import type {
  CancelLocalModelDownloadInput,
  DeleteLocalModelInput,
  DownloadLocalModelInput,
  LocalModelProgressEvent,
} from '@app/shared/schemas/local-model';
import type {
  CreateProviderInput,
  DeleteProviderInput,
  FetchProviderModelsInput,
  ProviderConnectivityTestInput,
  SetProviderApiKeyInput,
  UpdateModelAssignmentsInput,
  UpdateProviderInput,
} from '@app/shared/schemas/model-providers';
import type {
  ListPageTranslationHistoryInput,
  ListPageTranslationHistoryResult,
  OpenPageTranslationSourceInput,
} from '@app/shared/schemas/page-translation-history';
import type {
  DeletePersonaInput,
  PersonaDto,
  SavePersonaInput,
  SetDefaultPersonaInput,
} from '@app/shared/schemas/personas';
import type { OpenExternalInput, ShowItemInFolderInput } from '@app/shared/schemas/shell';
import type {
  DeleteTermInput,
  SaveTermInput,
  TermChangedEvent,
  ToggleTermEnabledInput,
  UndoDeleteTermInput,
} from '@app/shared/schemas/terms';
import type { AbortTranslationInput, TranslationInput } from '@app/shared/schemas/translate';
import type { UpdaterCheckInput } from '@app/shared/schemas/updater';
import type {
  DeleteWordInput,
  ListWordsInput,
  SaveWordInput,
  UndoDeleteInput,
  UpdateWordTagsInput,
} from '@app/shared/schemas/vocabulary';
import type { ElectronApi } from '@app/shared/types/api';
import type { CardActionPayload } from '@app/shared/types/card';
import type { AppRuntimeEnv } from '@app/shared/types/env';
import type { LocalLlmRuntimeStatus } from '@app/shared/types/local-model';
import type { IpcCallOptions } from '@app/shared/types/telemetry';
import type {
  TranslationAbortedEvent,
  TranslationChunkEvent,
  TranslationDecidedEvent,
  TranslationErrorEvent,
  TranslationFinishEvent,
  TranslationLocalReadyEvent,
} from '@app/shared/types/translate';
import type { UpdaterProgress, UpdaterSnapshot } from '@app/shared/types/updater';
import { APP_ENV_ARG_PREFIX, unpackRuntimeEnv } from '@app/shared/utils/env-packer';
import { contextBridge, webUtils } from 'electron';
import { loggerBridge } from './logger';
import { createEventChannel, createStickyChannel } from './push-channels';
import { invokeTraced } from './telemetry/ipc-tracer';

// 运行时环境基座同步挂载：在页面执行任何脚本前从 argv 快速解包并深度冻结暴露
const metaArg = process.argv.find((arg) => arg.startsWith(APP_ENV_ARG_PREFIX));
let runtimeEnv: AppRuntimeEnv | null = null;
if (metaArg) {
  try {
    runtimeEnv = unpackRuntimeEnv(metaArg.slice(APP_ENV_ARG_PREFIX.length));
  } catch (err) {
    console.error('[preload] Failed to unpack runtime env from additionalArguments:', err);
  }
}
contextBridge.exposeInMainWorld('__APP_ENV__', Object.freeze(runtimeEnv ?? {}));

export const apiBridge: ElectronApi = {
  system: {
    ping: (_payload, options) => invokeTraced(IPC_CHANNELS.SYSTEM_PING, undefined, options),
    getSystemInfo: (_payload, options) =>
      invokeTraced(IPC_CHANNELS.SYSTEM_GET_INFO, undefined, options),
    getAutoLaunchStatus: (_payload, options) =>
      invokeTraced(IPC_CHANNELS.SYSTEM_GET_AUTO_LAUNCH_STATUS, undefined, options),
    getPlatform: () => process.platform,
  },
  window: {
    onCloseRequested: createEventChannel(IPC_CHANNELS.WINDOW_CLOSE_REQUESTED),
    closeReady: (_payload, options) =>
      invokeTraced(IPC_CHANNELS.WINDOW_CLOSE_READY, undefined, options),
    closeRespond: (choice: CloseBehaviorChoice, options) =>
      invokeTraced(IPC_CHANNELS.WINDOW_CLOSE_RESPOND, choice, options),
  },
  config: {
    get: (_payload, options) => invokeTraced(IPC_CHANNELS.CONFIG_GET, undefined, options),
    update: (input: UpdateConfigInput, options) =>
      invokeTraced(IPC_CHANNELS.CONFIG_UPDATE, input, options),
    reset: (_payload, options) => invokeTraced(IPC_CHANNELS.CONFIG_RESET, undefined, options),
    testConnection: (input: ProviderConnectivityTestInput, options) =>
      invokeTraced(IPC_CHANNELS.CONFIG_TEST_CONNECTION, input, options),
    onChanged: createStickyChannel<AppConfig>(IPC_CHANNELS.CONFIG_EVENT_CHANGED),
  },
  modelProvider: {
    create: (input: CreateProviderInput, options) =>
      invokeTraced(IPC_CHANNELS.CONFIG_PROVIDER_CREATE, input, options),
    update: (input: UpdateProviderInput, options) =>
      invokeTraced(IPC_CHANNELS.CONFIG_PROVIDER_UPDATE, input, options),
    delete: (input: DeleteProviderInput, options) =>
      invokeTraced(IPC_CHANNELS.CONFIG_PROVIDER_DELETE, input, options),
    setApiKey: (input: SetProviderApiKeyInput, options) =>
      invokeTraced(IPC_CHANNELS.CONFIG_PROVIDER_SET_API_KEY, input, options),
    updateModelAssignments: (input: UpdateModelAssignmentsInput, options) =>
      invokeTraced(IPC_CHANNELS.CONFIG_UPDATE_MODEL_ASSIGNMENTS, input, options),
    fetchModels: (input: FetchProviderModelsInput, options) =>
      invokeTraced(IPC_CHANNELS.CONFIG_FETCH_MODELS, input, options),
  },
  personas: {
    list: (_payload, options) => invokeTraced(IPC_CHANNELS.PERSONAS_LIST, undefined, options),
    save: (input: SavePersonaInput, options) =>
      invokeTraced(IPC_CHANNELS.PERSONAS_SAVE, input, options),
    delete: (input: DeletePersonaInput, options) =>
      invokeTraced(IPC_CHANNELS.PERSONAS_DELETE, input, options),
    setDefault: (input: SetDefaultPersonaInput, options) =>
      invokeTraced(IPC_CHANNELS.PERSONAS_SET_DEFAULT, input, options),
    onChanged: createEventChannel<PersonaDto[]>(IPC_CHANNELS.PERSONAS_EVENT_CHANGED),
  },
  backup: {
    export: (_payload, options) => invokeTraced(IPC_CHANNELS.BACKUP_EXPORT, undefined, options),
    selectAndInspect: (_payload, options) =>
      invokeTraced(IPC_CHANNELS.BACKUP_SELECT_AND_INSPECT, undefined, options),
    import: (input: ImportBackupInput, options) =>
      invokeTraced(IPC_CHANNELS.BACKUP_IMPORT, input, options),
  },
  diagnostics: {
    log: (input: LogInput, options) => invokeTraced(IPC_CHANNELS.DIAGNOSTICS_LOG, input, options),
    openLogFolder: (_payload, options) =>
      invokeTraced(IPC_CHANNELS.DIAGNOSTICS_OPEN_LOG_FOLDER, undefined, options),
    performAction: (input: PerformActionInput, options) =>
      invokeTraced(IPC_CHANNELS.DIAGNOSTICS_PERFORM_ACTION, input, options),
    runSelfCheck: (input?: RunSelfCheckInput, options?: IpcCallOptions) =>
      invokeTraced(IPC_CHANNELS.DIAGNOSTICS_RUN_SELF_CHECK, input, options),
    clearLogs: (_payload?: void, options?: IpcCallOptions) =>
      invokeTraced(IPC_CHANNELS.DIAGNOSTICS_CLEAR_LOGS, undefined, options),
  },
  shell: {
    showItemInFolder: (input: ShowItemInFolderInput, options) =>
      invokeTraced(IPC_CHANNELS.SHELL_SHOW_ITEM_IN_FOLDER, input, options),
    openExternal: (url: OpenExternalInput, options) =>
      invokeTraced(IPC_CHANNELS.SHELL_OPEN_EXTERNAL, url, options),
  },
  updater: {
    getState: (_payload, options) =>
      invokeTraced(IPC_CHANNELS.UPDATER_GET_STATE, undefined, options),
    check: (input: UpdaterCheckInput, options) =>
      invokeTraced(IPC_CHANNELS.UPDATER_CHECK, input, options),
    download: (_payload, options) =>
      invokeTraced(IPC_CHANNELS.UPDATER_DOWNLOAD, undefined, options),
    cancel: (_payload, options) => invokeTraced(IPC_CHANNELS.UPDATER_CANCEL, undefined, options),
    install: (_payload, options) => invokeTraced(IPC_CHANNELS.UPDATER_INSTALL, undefined, options),
    openWindow: (_payload, options) =>
      invokeTraced(IPC_CHANNELS.UPDATER_OPEN_WINDOW, undefined, options),
    closeWindow: (_payload, options) =>
      invokeTraced(IPC_CHANNELS.UPDATER_CLOSE_WINDOW, undefined, options),
    onStateChanged: createStickyChannel<UpdaterSnapshot>(IPC_CHANNELS.UPDATER_EVENT_STATE),
    onProgressChanged: createEventChannel<UpdaterProgress>(IPC_CHANNELS.UPDATER_EVENT_PROGRESS),
  },
  translation: {
    translate: (input: TranslationInput, options) =>
      invokeTraced(IPC_CHANNELS.TRANSLATION_TRANSLATE, input, options),
    abort: (input: AbortTranslationInput, options) =>
      invokeTraced(IPC_CHANNELS.TRANSLATION_ABORT, input, options),
    onChunk: createEventChannel<TranslationChunkEvent>(IPC_CHANNELS.TRANSLATION_EVENT_CHUNK),
    onLocalReady: createEventChannel<TranslationLocalReadyEvent>(
      IPC_CHANNELS.TRANSLATION_EVENT_LOCAL_READY,
    ),
    onDecided: createEventChannel<TranslationDecidedEvent>(IPC_CHANNELS.TRANSLATION_EVENT_DECIDED),
    onFinish: createEventChannel<TranslationFinishEvent>(IPC_CHANNELS.TRANSLATION_EVENT_FINISH),
    onError: createEventChannel<TranslationErrorEvent>(IPC_CHANNELS.TRANSLATION_EVENT_ERROR),
    onAborted: createEventChannel<TranslationAbortedEvent>(IPC_CHANNELS.TRANSLATION_EVENT_ABORTED),
  },
  card: {
    hide: (_payload, options) => invokeTraced(IPC_CHANNELS.CARD_HIDE, undefined, options),
    setPin: (pin: boolean, options) => invokeTraced(IPC_CHANNELS.CARD_PIN_TOGGLE, { pin }, options),
    copyText: (text: string, options) =>
      invokeTraced(IPC_CHANNELS.CARD_COPY_TEXT, { text }, options),
    openInHome: (data, options) => invokeTraced(IPC_CHANNELS.CARD_OPEN_IN_HOME, data, options),
    readClipboard: (_payload, options) =>
      invokeTraced(IPC_CHANNELS.CARD_READ_CLIPBOARD, undefined, options),
    onAction: createStickyChannel<CardActionPayload>(IPC_CHANNELS.CARD_EVENT_ACTION),
    onOpenInHome: createEventChannel<CardOpenInHomeInput>(IPC_CHANNELS.CARD_EVENT_OPEN_IN_HOME),
  },
  vocabulary: {
    save: (input: SaveWordInput, options?: IpcCallOptions) =>
      invokeTraced(IPC_CHANNELS.VOCABULARY_SAVE, input, options),
    list: (input?: ListWordsInput, options?: IpcCallOptions) =>
      invokeTraced(IPC_CHANNELS.VOCABULARY_LIST, input, options),
    getByWord: (word: string, options?: IpcCallOptions) =>
      invokeTraced(IPC_CHANNELS.VOCABULARY_GET_BY_WORD, { word }, options),
    getCount: (_payload?: void, options?: IpcCallOptions) =>
      invokeTraced(IPC_CHANNELS.VOCABULARY_COUNT, undefined, options),
    deleteWord: (input: DeleteWordInput, options?: IpcCallOptions) =>
      invokeTraced(IPC_CHANNELS.VOCABULARY_DELETE, input, options),
    undoDelete: (input: UndoDeleteInput, options?: IpcCallOptions) =>
      invokeTraced(IPC_CHANNELS.VOCABULARY_UNDO_DELETE, input, options),
    clearAll: (_payload?: void, options?: IpcCallOptions) =>
      invokeTraced(IPC_CHANNELS.VOCABULARY_CLEAR, undefined, options),
    exportCsv: (_payload?: void, options?: IpcCallOptions) =>
      invokeTraced(IPC_CHANNELS.VOCABULARY_EXPORT_CSV, undefined, options),
    updateTags: (input: UpdateWordTagsInput, options?: IpcCallOptions) =>
      invokeTraced(IPC_CHANNELS.VOCABULARY_UPDATE_TAGS, input, options),
    onChanged: createEventChannel<unknown>(IPC_CHANNELS.VOCABULARY_EVENT_CHANGED),
  },
  terms: {
    list: (_payload?: void, options?: IpcCallOptions) =>
      invokeTraced(IPC_CHANNELS.TERMS_LIST, undefined, options),
    save: (input: SaveTermInput, options?: IpcCallOptions) =>
      invokeTraced(IPC_CHANNELS.TERMS_SAVE, input, options),
    toggleEnabled: (input: ToggleTermEnabledInput, options?: IpcCallOptions) =>
      invokeTraced(IPC_CHANNELS.TERMS_TOGGLE_ENABLED, input, options),
    deleteTerm: (input: DeleteTermInput, options?: IpcCallOptions) =>
      invokeTraced(IPC_CHANNELS.TERMS_DELETE, input, options),
    undoDelete: (input: UndoDeleteTermInput, options?: IpcCallOptions) =>
      invokeTraced(IPC_CHANNELS.TERMS_UNDO_DELETE, input, options),
    onChanged: createEventChannel<TermChangedEvent>(IPC_CHANNELS.TERMS_EVENT_CHANGED),
  },
  history: {
    get: (input?: ListHistoryInput, options?: IpcCallOptions) =>
      invokeTraced(IPC_CHANNELS.HISTORY_GET, input, options),
    list: (input?: ListHistoryInput, options?: IpcCallOptions) =>
      invokeTraced(IPC_CHANNELS.HISTORY_LIST, input, options),
    deleteItem: (input: DeleteHistoryInput, options?: IpcCallOptions) =>
      invokeTraced(IPC_CHANNELS.HISTORY_DELETE, input, options),
    clear: (_payload?: void, options?: IpcCallOptions) =>
      invokeTraced(IPC_CHANNELS.HISTORY_CLEAR, undefined, options),
    onChanged: createEventChannel<TranslationHistoryItem[]>(IPC_CHANNELS.HISTORY_EVENT_CHANGED),
  },
  localModel: {
    list: (_payload?: void, options?: IpcCallOptions) =>
      invokeTraced(IPC_CHANNELS.LOCAL_MODEL_LIST, undefined, options),
    download: (input: DownloadLocalModelInput, options?: IpcCallOptions) =>
      invokeTraced(IPC_CHANNELS.LOCAL_MODEL_DOWNLOAD, input, options),
    cancel: (input: CancelLocalModelDownloadInput, options?: IpcCallOptions) =>
      invokeTraced(IPC_CHANNELS.LOCAL_MODEL_CANCEL, input, options),
    delete: (input: DeleteLocalModelInput, options?: IpcCallOptions) =>
      invokeTraced(IPC_CHANNELS.LOCAL_MODEL_DELETE, input, options),
    onProgress: createEventChannel<LocalModelProgressEvent>(
      IPC_CHANNELS.LOCAL_MODEL_EVENT_PROGRESS,
    ),
    getRuntimeStatus: (_payload?: void, options?: IpcCallOptions) =>
      invokeTraced(IPC_CHANNELS.LOCAL_MODEL_GET_RUNTIME_STATUS, undefined, options),
    releaseRuntime: (_payload?: void, options?: IpcCallOptions) =>
      invokeTraced(IPC_CHANNELS.LOCAL_MODEL_RELEASE_RUNTIME, undefined, options),
    onRuntimeStatus: createStickyChannel<LocalLlmRuntimeStatus>(
      IPC_CHANNELS.LOCAL_MODEL_EVENT_RUNTIME_STATUS,
    ),
  },
  pageTranslationHistory: {
    list: (input?: ListPageTranslationHistoryInput, options?: IpcCallOptions) =>
      invokeTraced(IPC_CHANNELS.PAGE_TRANSLATION_HISTORY_LIST, input, options),
    openSource: (url: OpenPageTranslationSourceInput, options?: IpcCallOptions) =>
      invokeTraced(IPC_CHANNELS.PAGE_TRANSLATION_HISTORY_OPEN_SOURCE, url, options),
  },
  deepLink: {
    onAction: createStickyChannel<DeepLinkAction>(IPC_CHANNELS.DEEP_LINK_EVENT_ACTION),
  },
  // 遵循 specs-electron-fullstack / renderer/ipc-consumption.md 安全规范
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
};

contextBridge.exposeInMainWorld('api', apiBridge);
contextBridge.exposeInMainWorld('logger', loggerBridge);
