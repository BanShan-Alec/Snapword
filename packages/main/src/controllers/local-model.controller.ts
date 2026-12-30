import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import { LOCAL_LLM_PROVIDER_ID } from '@app/shared/constants/model-presets';
import type { AppConfig } from '@app/shared/schemas/config';
import {
  cancelLocalModelDownloadInputSchema,
  deleteLocalModelInputSchema,
  downloadLocalModelInputSchema,
} from '@app/shared/schemas/local-model';
import { getCaptureSupervisorModule } from '../modules/capture-supervisor.module';
import { getLocalLlmSupervisorModule } from '../modules/local-llm-supervisor.module';
import { getLogManager } from '../modules/log.module';
import { broadcast } from '../modules/window/window-registry';
import { configService } from '../services/config.service';
import { localModelDownloadService } from '../services/local-model-download.service';
import { handleTraced } from '../telemetry/ipc-tracer';

let progressBridgeRegistered = false;
let runtimeStatusBridgeRegistered = false;
let dotPrewarmBridgeRegistered = false;

/**
 * 解析当前场景指派中是否指向内置端侧引擎，并返回优先预热的端侧模型 ID。
 * 优先级：主翻译模型 > 语境决策模型；均非端侧时返回 null。
 */
export function resolveLocalPrewarmTarget(config: {
  primaryModel?: AppConfig['primaryModel'];
  judgeModel?: AppConfig['judgeModel'];
}): string | null {
  if (config.primaryModel?.providerId === LOCAL_LLM_PROVIDER_ID && config.primaryModel.modelId) {
    return config.primaryModel.modelId;
  }
  if (config.judgeModel?.providerId === LOCAL_LLM_PROVIDER_ID && config.judgeModel.modelId) {
    return config.judgeModel.modelId;
  }
  return null;
}

/**
 * 划词圆点浮现触发的后台投机预热：
 * - 仅当主翻译或语境决策指向 `snapword-local` 且当前运行态为 `stopped` 时触发；
 * - 通过 microtask 异步发起，绝不阻塞圆点渲染或取词事件派发。
 */
export function triggerDotSpeculativePrewarm(): void {
  try {
    const targetModelId = resolveLocalPrewarmTarget(configService.getModelAssignmentsSnapshot());
    if (!targetModelId) {
      return;
    }
    const supervisor = getLocalLlmSupervisorModule();
    if (supervisor.getRuntimeStatus().state !== 'stopped') {
      return;
    }
    queueMicrotask(() => {
      void supervisor.prewarm(targetModelId);
    });
  } catch (err) {
    // 投机预热容错：绝不影响取词与圆点主路径，但记录告警便于排障
    getLogManager().scoped('LocalModelController').warn('dot speculative prewarm failed:', err);
  }
}

/**
 * 将本地模型管理器接线到 ConfigService（内置 snapword-local 可用模型列表）
 * 与 LocalLlmSupervisorModule（模型绝对路径与已安装清单解析器）。
 */
export function wireLocalModelResolvers(): void {
  configService.setLocalModelsResolver(() => localModelDownloadService.listInstalledModelIds());
  getLocalLlmSupervisorModule().setModelResolvers({
    resolveModelPath: (modelId) => localModelDownloadService.resolveInstalledModelPath(modelId),
    listInstalledModels: () => localModelDownloadService.listInstalledModelIds(),
  });
}

export function registerLocalModelControllers(): void {
  wireLocalModelResolvers();

  if (!progressBridgeRegistered) {
    progressBridgeRegistered = true;
    localModelDownloadService.onProgress((event) => {
      broadcast(IPC_CHANNELS.LOCAL_MODEL_EVENT_PROGRESS, event);
    });
  }

  if (!runtimeStatusBridgeRegistered) {
    runtimeStatusBridgeRegistered = true;
    getLocalLlmSupervisorModule().onRuntimeStatusChange((status) => {
      broadcast(IPC_CHANNELS.LOCAL_MODEL_EVENT_RUNTIME_STATUS, status);
    });
  }

  if (!dotPrewarmBridgeRegistered) {
    try {
      getCaptureSupervisorModule().on('dot_shown', () => {
        triggerDotSpeculativePrewarm();
      });
      dotPrewarmBridgeRegistered = true;
    } catch (err) {
      // 取词监督器未就绪时忽略，不置位以便后续重试
      getLogManager()
        .scoped('LocalModelController')
        .warn('dot_shown prewarm bridge registration skipped:', err);
    }
  }

  handleTraced(IPC_CHANNELS.LOCAL_MODEL_LIST, () => localModelDownloadService.getCatalogSnapshot());

  handleTraced(
    IPC_CHANNELS.LOCAL_MODEL_DOWNLOAD,
    { schema: downloadLocalModelInputSchema },
    async (data) => {
      const result = await localModelDownloadService.downloadModel(data.modelId);
      // 下载完成后内置 snapword-local.models 与运行态（uninstalled -> stopped）实时变化
      getLocalLlmSupervisorModule().refreshRuntimeStatus();
      broadcast(IPC_CHANNELS.CONFIG_EVENT_CHANGED, configService.getConfig());
      return result;
    },
  );

  handleTraced(
    IPC_CHANNELS.LOCAL_MODEL_CANCEL,
    { schema: cancelLocalModelDownloadInputSchema },
    (data) => localModelDownloadService.cancelDownload(data.modelId),
  );

  handleTraced(
    IPC_CHANNELS.LOCAL_MODEL_DELETE,
    { schema: deleteLocalModelInputSchema },
    async (data) => {
      // Windows 句柄保护：若被删模型正常驻在端侧推理子进程中，先释放并退出子进程再删除，避免残留空活子进程滞留 ready
      const supervisor = getLocalLlmSupervisorModule();
      const deletingActiveModel = supervisor.getSnapshot().activeModelId === data.modelId;
      if (deletingActiveModel) {
        await supervisor.releaseRuntime().catch(() => {
          // 释放失败不阻断后续磁盘清理尝试
        });
      }
      const result = await localModelDownloadService.deleteModel(data.modelId);
      if (
        !deletingActiveModel &&
        localModelDownloadService.listInstalledModelIds().length === 0 &&
        supervisor.getSnapshot().running
      ) {
        await supervisor.releaseRuntime().catch(() => {
          // 删空模型后兜底释放空活子进程
        });
      }
      supervisor.refreshRuntimeStatus();
      // 同步广播已更新的 snapword-local.models 与级联回退后的场景指派
      broadcast(IPC_CHANNELS.CONFIG_EVENT_CHANGED, result.config);
      return result;
    },
  );

  handleTraced(IPC_CHANNELS.LOCAL_MODEL_GET_RUNTIME_STATUS, () =>
    getLocalLlmSupervisorModule().getRuntimeStatus(),
  );

  handleTraced(IPC_CHANNELS.LOCAL_MODEL_RELEASE_RUNTIME, () =>
    getLocalLlmSupervisorModule().releaseRuntime(),
  );
}
