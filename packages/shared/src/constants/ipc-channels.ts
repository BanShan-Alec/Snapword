/**
 * IPC 通信通道常量定义 (IPC Channels)
 */
export const IPC_CHANNELS = {
  SYSTEM_PING: 'system:ping',
  SYSTEM_GET_INFO: 'system:get-info',
  SYSTEM_GET_AUTO_LAUNCH_STATUS: 'system:get-auto-launch-status',

  CONFIG_GET: 'config:get',
  CONFIG_UPDATE: 'config:update',
  CONFIG_RESET: 'config:reset',
  CONFIG_TEST_CONNECTION: 'config:test-connection',

  // 模型服务商池与场景指派（ADR-0013）：CRUD、密钥单向写入与指派更新走专用通道，
  // 与 config:update（普通偏好字段）隔离；连通性测试复用既有通道。
  CONFIG_PROVIDER_CREATE: 'config:provider:create',
  CONFIG_PROVIDER_UPDATE: 'config:provider:update',
  CONFIG_PROVIDER_DELETE: 'config:provider:delete',
  CONFIG_PROVIDER_SET_API_KEY: 'config:provider:set-api-key',
  CONFIG_UPDATE_MODEL_ASSIGNMENTS: 'config:update-model-assignments',
  CONFIG_FETCH_MODELS: 'config:fetch-models',

  // 翻译角色通道 (Personas IPC Channels)
  PERSONAS_LIST: 'personas:list',
  PERSONAS_SAVE: 'personas:save',
  PERSONAS_DELETE: 'personas:delete',
  PERSONAS_SET_DEFAULT: 'personas:set-default',
  PERSONAS_EVENT_CHANGED: 'personas:event:changed',

  // 备份与迁移通道 (Backup & Migration IPC Channels)
  BACKUP_EXPORT: 'backup:export',
  BACKUP_SELECT_AND_INSPECT: 'backup:select-and-inspect',
  BACKUP_IMPORT: 'backup:import',

  DIAGNOSTICS_LOG: 'diagnostics:log',
  DIAGNOSTICS_OPEN_LOG_FOLDER: 'diagnostics:open-log-folder',
  DIAGNOSTICS_PERFORM_ACTION: 'diagnostics:perform-action',
  DIAGNOSTICS_RUN_SELF_CHECK: 'diagnostics:run-self-check',
  DIAGNOSTICS_CLEAR_LOGS: 'diagnostics:clear-logs',

  SHELL_SHOW_ITEM_IN_FOLDER: 'shell:show-item-in-folder',
  SHELL_OPEN_EXTERNAL: 'shell:open-external',

  // 自动更新通道 (Updater IPC Channels)
  UPDATER_GET_STATE: 'updater:get-state',
  UPDATER_CHECK: 'updater:check',
  UPDATER_DOWNLOAD: 'updater:download',
  UPDATER_CANCEL: 'updater:cancel',
  UPDATER_INSTALL: 'updater:install',
  UPDATER_OPEN_WINDOW: 'updater:open-window',
  UPDATER_CLOSE_WINDOW: 'updater:close-window',
  UPDATER_EVENT_STATE: 'updater:event:state',
  UPDATER_EVENT_PROGRESS: 'updater:event:progress',
  UPDATER_MOCK_EMIT: 'updater:mock:emit',

  // 跨窗口配置广播 (Config broadcast)
  CONFIG_EVENT_CHANGED: 'config:event:changed',

  // 关闭行为询问 (Close behavior prompt)
  WINDOW_CLOSE_REQUESTED: 'window:event:close-requested',
  WINDOW_CLOSE_READY: 'window:close-ready',
  WINDOW_CLOSE_RESPOND: 'window:close-respond',

  // 取词与选区通道 (Capture IPC Channels)
  CAPTURE_CURRENT: 'capture:current',
  CAPTURE_GET_STATUS: 'capture:get-status',
  CAPTURE_EVENT_DOT_CLICKED: 'capture:event:dot-clicked',
  CAPTURE_EVENT_RESULT: 'capture:event:result',
  CAPTURE_EVENT_STATUS: 'capture:event:status',

  // 流式翻译通道 (Translation Pipeline)
  TRANSLATION_TRANSLATE: 'translation:translate',
  TRANSLATION_ABORT: 'translation:abort',
  TRANSLATION_EVENT_CHUNK: 'translation:event:chunk',
  TRANSLATION_EVENT_LOCAL_READY: 'translation:event:local-ready',
  TRANSLATION_EVENT_DECIDED: 'translation:event:decided',
  TRANSLATION_EVENT_FINISH: 'translation:event:finish',
  TRANSLATION_EVENT_ERROR: 'translation:event:error',
  // 「一停全停」终止广播（spec #93）：主进程向所有附着同一 requestId 的窗口同步已停止态
  TRANSLATION_EVENT_ABORTED: 'translation:event:aborted',

  // 翻译卡片通道 (Card Window IPC Channels)
  CARD_SHOW: 'card:show',
  CARD_HIDE: 'card:hide',
  CARD_PIN_TOGGLE: 'card:pin-toggle',
  CARD_COPY_TEXT: 'card:copy-text',
  CARD_OPEN_IN_HOME: 'card:open-in-home',
  // 划词失效兜底：单次读取剪贴板并返回结构化评估结果（spec #93）
  CARD_READ_CLIPBOARD: 'card:read-clipboard',
  CARD_EVENT_ACTION: 'card:event:action',
  CARD_EVENT_OPEN_IN_HOME: 'card:event:open-in-home',

  // 生词本通道 (Vocabulary IPC Channels)
  VOCABULARY_SAVE: 'vocabulary:save',
  VOCABULARY_LIST: 'vocabulary:list',
  VOCABULARY_GET_BY_WORD: 'vocabulary:get-by-word',
  VOCABULARY_COUNT: 'vocabulary:count',
  VOCABULARY_DELETE: 'vocabulary:delete',
  VOCABULARY_UNDO_DELETE: 'vocabulary:undo-delete',
  VOCABULARY_CLEAR: 'vocabulary:clear',
  VOCABULARY_EXPORT_CSV: 'vocabulary:export-csv',
  VOCABULARY_UPDATE_TAGS: 'vocabulary:update-tags',
  VOCABULARY_EVENT_CHANGED: 'vocabulary:event:changed',

  // 翻译历史通道 (Translation History IPC Channels)
  HISTORY_GET: 'history:get',
  HISTORY_LIST: 'history:list',
  HISTORY_CLEAR: 'history:clear',
  HISTORY_DELETE: 'history:delete',
  HISTORY_EVENT_CHANGED: 'history:event:changed',

  // 网页翻译记录只读查询通道（Spec B 桌面端历史视图复用，spec #115 预留）
  PAGE_TRANSLATION_HISTORY_LIST: 'page-translation-history:list',
  // 打开网页翻译记录的来源页面（只读导航；协议闸门 http/https，不走 shell 外链的 origin 白名单）
  PAGE_TRANSLATION_HISTORY_OPEN_SOURCE: 'page-translation-history:open-source',

  // 术语表通道 (Glossary / Terms IPC Channels)
  TERMS_LIST: 'terms:list',
  TERMS_SAVE: 'terms:save',
  TERMS_TOGGLE_ENABLED: 'terms:toggle-enabled',
  TERMS_DELETE: 'terms:delete',
  TERMS_UNDO_DELETE: 'terms:undo-delete',
  TERMS_EVENT_CHANGED: 'terms:event:changed',

  // 端侧模型下载、管理与运行状态通道 (Local Model IPC Channels, #108 / #110)
  LOCAL_MODEL_LIST: 'local-model:list',
  LOCAL_MODEL_DOWNLOAD: 'local-model:download',
  LOCAL_MODEL_CANCEL: 'local-model:cancel',
  LOCAL_MODEL_DELETE: 'local-model:delete',
  LOCAL_MODEL_EVENT_PROGRESS: 'local-model:event:progress',
  LOCAL_MODEL_GET_RUNTIME_STATUS: 'local-model:get-runtime-status',
  LOCAL_MODEL_RELEASE_RUNTIME: 'local-model:release-runtime',
  LOCAL_MODEL_EVENT_RUNTIME_STATUS: 'local-model:event:runtime-status',
  // 自定义协议深链动作推送通道（ADR-0018 / spec #153）：粘性推送，消灭冷启动挂载竞态
  DEEP_LINK_EVENT_ACTION: 'deep-link:action',
} as const;

export type IpcChannel = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS];
