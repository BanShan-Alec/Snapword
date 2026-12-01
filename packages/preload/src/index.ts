// @sentry/electron/preload 通过 vite.config.ts 的 ssr.noExternal: true 完全内联打包进 dist/index.cjs，
// 运行时零外部依赖，故作为 devDependencies 安装与管理
import '@sentry/electron/preload';
import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import type { ExportBackupInput, ImportBackupInput } from '@app/shared/schemas/backup';
import type { CloseBehaviorChoice } from '@app/shared/schemas/close-behavior';
import type { AppConfig, TestConnectionInput, UpdateConfigInput } from '@app/shared/schemas/config';
import type { LogInput, PerformActionInput } from '@app/shared/schemas/diagnostics';
import type { DeleteHistoryInput, TranslationHistoryItem } from '@app/shared/schemas/history';
import type {
  DeletePersonaInput,
  PersonaDto,
  SavePersonaInput,
  SetDefaultPersonaInput,
} from '@app/shared/schemas/personas';
import type { ShowItemInFolderInput } from '@app/shared/schemas/shell';
import type { AbortTranslationInput, TranslationInput } from '@app/shared/schemas/translate';
import type {
  DeleteWordInput,
  ListWordsInput,
  SaveWordInput,
  UndoDeleteInput,
} from '@app/shared/schemas/vocabulary';
import type { ElectronApi } from '@app/shared/types/api';
import type { CardActionPayload } from '@app/shared/types/card';
import type { AppRuntimeEnv } from '@app/shared/types/env';
import type { IpcCallOptions } from '@app/shared/types/telemetry';
import type {
  TranslationChunkEvent,
  TranslationDecidedEvent,
  TranslationErrorEvent,
  TranslationFinishEvent,
  TranslationLocalReadyEvent,
} from '@app/shared/types/translate';
import type { UpdaterProgress, UpdaterSnapshot } from '@app/shared/types/updater';
import { APP_ENV_ARG_PREFIX, unpackRuntimeEnv } from '@app/shared/utils/env-packer';
import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { loggerBridge } from './logger';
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

// 粘性事件缓存：捕获主进程可能先于卡片 React 挂载到达的 action，新注册监听即刻回放
let latestCardAction: CardActionPayload | null = null;
ipcRenderer.on(
  IPC_CHANNELS.CARD_EVENT_ACTION,
  (_event: Electron.IpcRendererEvent, data: CardActionPayload) => {
    latestCardAction = data;
  },
);

export const apiBridge: ElectronApi = {
  system: {
    ping: (_payload, options) => invokeTraced(IPC_CHANNELS.SYSTEM_PING, undefined, options),
    getSystemInfo: (_payload, options) =>
      invokeTraced(IPC_CHANNELS.SYSTEM_GET_INFO, undefined, options),
    getPlatform: () => process.platform,
  },
  window: {
    onCloseRequested: (cb: () => void) => {
      const listener = () => cb();
      ipcRenderer.on(IPC_CHANNELS.WINDOW_CLOSE_REQUESTED, listener);
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.WINDOW_CLOSE_REQUESTED, listener);
      };
    },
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
    testConnection: (input: TestConnectionInput, options) =>
      invokeTraced(IPC_CHANNELS.CONFIG_TEST_CONNECTION, input, options),
    onChanged: (cb: (config: AppConfig) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, config: AppConfig) => cb(config);
      ipcRenderer.on(IPC_CHANNELS.CONFIG_EVENT_CHANGED, listener);
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.CONFIG_EVENT_CHANGED, listener);
      };
    },
  },
  personas: {
    list: (_payload, options) => invokeTraced(IPC_CHANNELS.PERSONAS_LIST, undefined, options),
    save: (input: SavePersonaInput, options) =>
      invokeTraced(IPC_CHANNELS.PERSONAS_SAVE, input, options),
    delete: (input: DeletePersonaInput, options) =>
      invokeTraced(IPC_CHANNELS.PERSONAS_DELETE, input, options),
    setDefault: (input: SetDefaultPersonaInput, options) =>
      invokeTraced(IPC_CHANNELS.PERSONAS_SET_DEFAULT, input, options),
    onChanged: (cb: (personas: PersonaDto[]) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, list: PersonaDto[]) => cb(list);
      ipcRenderer.on(IPC_CHANNELS.PERSONAS_EVENT_CHANGED, listener);
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.PERSONAS_EVENT_CHANGED, listener);
      };
    },
  },
  backup: {
    export: (input: ExportBackupInput, options) =>
      invokeTraced(IPC_CHANNELS.BACKUP_EXPORT, input, options),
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
  },
  shell: {
    showItemInFolder: (input: ShowItemInFolderInput, options) =>
      invokeTraced(IPC_CHANNELS.SHELL_SHOW_ITEM_IN_FOLDER, input, options),
    openExternal: (url: string, options) =>
      invokeTraced(IPC_CHANNELS.SHELL_OPEN_EXTERNAL, url, options),
  },
  updater: {
    getState: (_payload, options) =>
      invokeTraced(IPC_CHANNELS.UPDATER_GET_STATE, undefined, options),
    check: (_payload, options) => invokeTraced(IPC_CHANNELS.UPDATER_CHECK, undefined, options),
    download: (_payload, options) =>
      invokeTraced(IPC_CHANNELS.UPDATER_DOWNLOAD, undefined, options),
    cancel: (_payload, options) => invokeTraced(IPC_CHANNELS.UPDATER_CANCEL, undefined, options),
    install: (_payload, options) => invokeTraced(IPC_CHANNELS.UPDATER_INSTALL, undefined, options),
    openWindow: (_payload, options) =>
      invokeTraced(IPC_CHANNELS.UPDATER_OPEN_WINDOW, undefined, options),
    closeWindow: (_payload, options) =>
      invokeTraced(IPC_CHANNELS.UPDATER_CLOSE_WINDOW, undefined, options),
    onStateChanged: (cb: (s: UpdaterSnapshot) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, s: UpdaterSnapshot) => cb(s);
      ipcRenderer.on(IPC_CHANNELS.UPDATER_EVENT_STATE, listener);
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.UPDATER_EVENT_STATE, listener);
      };
    },
    onProgressChanged: (cb: (p: UpdaterProgress) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, p: UpdaterProgress) => cb(p);
      ipcRenderer.on(IPC_CHANNELS.UPDATER_EVENT_PROGRESS, listener);
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.UPDATER_EVENT_PROGRESS, listener);
      };
    },
  },
  translation: {
    translate: (input: TranslationInput, options) =>
      invokeTraced(IPC_CHANNELS.TRANSLATION_TRANSLATE, input, options),
    abort: (input: AbortTranslationInput, options) =>
      invokeTraced(IPC_CHANNELS.TRANSLATION_ABORT, input, options),
    onChunk: (cb: (event: TranslationChunkEvent) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, data: TranslationChunkEvent) => cb(data);
      ipcRenderer.on(IPC_CHANNELS.TRANSLATION_EVENT_CHUNK, listener);
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.TRANSLATION_EVENT_CHUNK, listener);
      };
    },
    onLocalReady: (cb: (event: TranslationLocalReadyEvent) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, data: TranslationLocalReadyEvent) =>
        cb(data);
      ipcRenderer.on(IPC_CHANNELS.TRANSLATION_EVENT_LOCAL_READY, listener);
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.TRANSLATION_EVENT_LOCAL_READY, listener);
      };
    },
    onDecided: (cb: (event: TranslationDecidedEvent) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, data: TranslationDecidedEvent) =>
        cb(data);
      ipcRenderer.on(IPC_CHANNELS.TRANSLATION_EVENT_DECIDED, listener);
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.TRANSLATION_EVENT_DECIDED, listener);
      };
    },
    onFinish: (cb: (event: TranslationFinishEvent) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, data: TranslationFinishEvent) =>
        cb(data);
      ipcRenderer.on(IPC_CHANNELS.TRANSLATION_EVENT_FINISH, listener);
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.TRANSLATION_EVENT_FINISH, listener);
      };
    },
    onError: (cb: (event: TranslationErrorEvent) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, data: TranslationErrorEvent) => cb(data);
      ipcRenderer.on(IPC_CHANNELS.TRANSLATION_EVENT_ERROR, listener);
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.TRANSLATION_EVENT_ERROR, listener);
      };
    },
  },
  card: {
    hide: (_payload, options) => invokeTraced(IPC_CHANNELS.CARD_HIDE, undefined, options),
    setPin: (pin: boolean, options) => invokeTraced(IPC_CHANNELS.CARD_PIN_TOGGLE, { pin }, options),
    copyText: (text: string, options) =>
      invokeTraced(IPC_CHANNELS.CARD_COPY_TEXT, { text }, options),
    openInHome: (data, options) => invokeTraced(IPC_CHANNELS.CARD_OPEN_IN_HOME, data, options),
    onAction: (cb: (payload: CardActionPayload) => void) => {
      // 粘性回放：微任务推入执行，确保调用方同步注册完成
      if (latestCardAction) {
        const cached = latestCardAction;
        queueMicrotask(() => cb(cached));
      }
      const listener = (_event: Electron.IpcRendererEvent, data: CardActionPayload) => {
        latestCardAction = data;
        cb(data);
      };
      ipcRenderer.on(IPC_CHANNELS.CARD_EVENT_ACTION, listener);
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.CARD_EVENT_ACTION, listener);
      };
    },
    onOpenInHome: (cb: (payload: unknown) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, data: unknown) => cb(data);
      ipcRenderer.on(IPC_CHANNELS.CARD_OPEN_IN_HOME, listener);
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.CARD_OPEN_IN_HOME, listener);
      };
    },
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
    onChanged: (cb: (payload?: unknown) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, payload?: unknown) => cb(payload);
      ipcRenderer.on(IPC_CHANNELS.VOCABULARY_EVENT_CHANGED, listener);
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.VOCABULARY_EVENT_CHANGED, listener);
      };
    },
  },
  history: {
    get: (_payload?: void, options?: IpcCallOptions) =>
      invokeTraced(IPC_CHANNELS.HISTORY_GET, undefined, options),
    deleteItem: (input: DeleteHistoryInput, options?: IpcCallOptions) =>
      invokeTraced(IPC_CHANNELS.HISTORY_DELETE, input, options),
    clear: (_payload?: void, options?: IpcCallOptions) =>
      invokeTraced(IPC_CHANNELS.HISTORY_CLEAR, undefined, options),
    onChanged: (cb: (items: TranslationHistoryItem[]) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, items: TranslationHistoryItem[]) =>
        cb(items);
      ipcRenderer.on(IPC_CHANNELS.HISTORY_EVENT_CHANGED, listener);
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.HISTORY_EVENT_CHANGED, listener);
      };
    },
  },
  // 遵循 specs-electron-fullstack / renderer/ipc-consumption.md 安全规范
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
  invokeTraced,
};

contextBridge.exposeInMainWorld('api', apiBridge);
contextBridge.exposeInMainWorld('logger', loggerBridge);
