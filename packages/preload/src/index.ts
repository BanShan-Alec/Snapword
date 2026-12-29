// @sentry/electron/preload 通过 vite.config.ts 的 ssr.noExternal: true 完全内联打包进 dist/index.cjs，
// 运行时零外部依赖，故作为 devDependencies 安装与管理
import '@sentry/electron/preload';
import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import type { ElectronApi } from '@app/shared/types/api';
import type { AppRuntimeEnv } from '@app/shared/types/env';
import { APP_ENV_ARG_PREFIX, unpackRuntimeEnv } from '@app/shared/utils/env-packer';
import { contextBridge, webUtils } from 'electron';
import { defineIpcBridge } from './ipc-bridge';
import { loggerBridge } from './logger';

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

/**
 * 安全桥接表：三组通道各自列一次，实现（追踪转发 / 粘性缓存 / 事件订阅）由工厂按键生成。
 * 通道名在 preload 里只出现这一处——不存在「方法名 ↔ 通道」可写错的第二句话。
 * apiBridge: ElectronApi 标注保证漏登任一契约成员都在编译期报错。
 */
export const apiBridge: ElectronApi = {
  ...defineIpcBridge({
    invoke: [
      IPC_CHANNELS.SYSTEM_PING,
      IPC_CHANNELS.SYSTEM_GET_INFO,
      IPC_CHANNELS.SYSTEM_GET_AUTO_LAUNCH_STATUS,
      IPC_CHANNELS.WINDOW_CLOSE_READY,
      IPC_CHANNELS.WINDOW_CLOSE_RESPOND,
      IPC_CHANNELS.CONFIG_GET,
      IPC_CHANNELS.CONFIG_UPDATE,
      IPC_CHANNELS.CONFIG_RESET,
      IPC_CHANNELS.CONFIG_TEST_CONNECTION,
      IPC_CHANNELS.CONFIG_PROVIDER_CREATE,
      IPC_CHANNELS.CONFIG_PROVIDER_UPDATE,
      IPC_CHANNELS.CONFIG_PROVIDER_DELETE,
      IPC_CHANNELS.CONFIG_PROVIDER_SET_API_KEY,
      IPC_CHANNELS.CONFIG_UPDATE_MODEL_ASSIGNMENTS,
      IPC_CHANNELS.CONFIG_FETCH_MODELS,
      IPC_CHANNELS.PERSONAS_LIST,
      IPC_CHANNELS.PERSONAS_SAVE,
      IPC_CHANNELS.PERSONAS_DELETE,
      IPC_CHANNELS.PERSONAS_SET_DEFAULT,
      IPC_CHANNELS.BACKUP_EXPORT,
      IPC_CHANNELS.BACKUP_SELECT_AND_INSPECT,
      IPC_CHANNELS.BACKUP_IMPORT,
      IPC_CHANNELS.DIAGNOSTICS_LOG,
      IPC_CHANNELS.DIAGNOSTICS_OPEN_LOG_FOLDER,
      IPC_CHANNELS.DIAGNOSTICS_PERFORM_ACTION,
      IPC_CHANNELS.DIAGNOSTICS_RUN_SELF_CHECK,
      IPC_CHANNELS.DIAGNOSTICS_CLEAR_LOGS,
      IPC_CHANNELS.SHELL_SHOW_ITEM_IN_FOLDER,
      IPC_CHANNELS.SHELL_OPEN_EXTERNAL,
      IPC_CHANNELS.UPDATER_GET_STATE,
      IPC_CHANNELS.UPDATER_CHECK,
      IPC_CHANNELS.UPDATER_DOWNLOAD,
      IPC_CHANNELS.UPDATER_CANCEL,
      IPC_CHANNELS.UPDATER_INSTALL,
      IPC_CHANNELS.UPDATER_OPEN_WINDOW,
      IPC_CHANNELS.UPDATER_CLOSE_WINDOW,
      IPC_CHANNELS.TRANSLATION_TRANSLATE,
      IPC_CHANNELS.TRANSLATION_ABORT,
      IPC_CHANNELS.CARD_HIDE,
      IPC_CHANNELS.CARD_PIN_TOGGLE,
      IPC_CHANNELS.CARD_COPY_TEXT,
      IPC_CHANNELS.CARD_OPEN_IN_HOME,
      IPC_CHANNELS.CARD_READ_CLIPBOARD,
      IPC_CHANNELS.VOCABULARY_SAVE,
      IPC_CHANNELS.VOCABULARY_LIST,
      IPC_CHANNELS.VOCABULARY_GET_BY_WORD,
      IPC_CHANNELS.VOCABULARY_COUNT,
      IPC_CHANNELS.VOCABULARY_DELETE,
      IPC_CHANNELS.VOCABULARY_UNDO_DELETE,
      IPC_CHANNELS.VOCABULARY_CLEAR,
      IPC_CHANNELS.VOCABULARY_EXPORT_CSV,
      IPC_CHANNELS.VOCABULARY_UPDATE_TAGS,
      IPC_CHANNELS.TERMS_LIST,
      IPC_CHANNELS.TERMS_SAVE,
      IPC_CHANNELS.TERMS_TOGGLE_ENABLED,
      IPC_CHANNELS.TERMS_DELETE,
      IPC_CHANNELS.TERMS_UNDO_DELETE,
      IPC_CHANNELS.HISTORY_GET,
      IPC_CHANNELS.HISTORY_LIST,
      IPC_CHANNELS.HISTORY_DELETE,
      IPC_CHANNELS.HISTORY_CLEAR,
      IPC_CHANNELS.PAGE_TRANSLATION_HISTORY_LIST,
      IPC_CHANNELS.PAGE_TRANSLATION_HISTORY_OPEN_SOURCE,
    ],
    sticky: [
      IPC_CHANNELS.CONFIG_EVENT_CHANGED,
      IPC_CHANNELS.UPDATER_EVENT_STATE,
      IPC_CHANNELS.CARD_EVENT_ACTION,
      IPC_CHANNELS.DEEP_LINK_EVENT_ACTION,
    ],
    event: [
      IPC_CHANNELS.WINDOW_CLOSE_REQUESTED,
      IPC_CHANNELS.PERSONAS_EVENT_CHANGED,
      IPC_CHANNELS.UPDATER_EVENT_PROGRESS,
      IPC_CHANNELS.TRANSLATION_EVENT_CHUNK,
      IPC_CHANNELS.TRANSLATION_EVENT_LOCAL_READY,
      IPC_CHANNELS.TRANSLATION_EVENT_DECIDED,
      IPC_CHANNELS.TRANSLATION_EVENT_FINISH,
      IPC_CHANNELS.TRANSLATION_EVENT_ERROR,
      IPC_CHANNELS.TRANSLATION_EVENT_ABORTED,
      IPC_CHANNELS.CARD_EVENT_OPEN_IN_HOME,
      IPC_CHANNELS.VOCABULARY_EVENT_CHANGED,
      IPC_CHANNELS.TERMS_EVENT_CHANGED,
      IPC_CHANNELS.HISTORY_EVENT_CHANGED,
    ],
  }),
  // 非通道成员：本地同步桥，不经 ipcRenderer
  getPlatform: () => process.platform,
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
};

contextBridge.exposeInMainWorld('api', apiBridge);
contextBridge.exposeInMainWorld('logger', loggerBridge);
