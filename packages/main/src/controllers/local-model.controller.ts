import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import {
  cancelLocalModelDownloadInputSchema,
  deleteLocalModelInputSchema,
  downloadLocalModelInputSchema,
} from '@app/shared/schemas/local-model';
import { getLocalLlmSupervisorModule } from '../modules/local-llm-supervisor.module';
import { broadcast } from '../modules/window/window-registry';
import { configService } from '../services/config.service';
import { localModelDownloadService } from '../services/local-model-download.service';
import { handleTraced } from '../telemetry/ipc-tracer';

let progressBridgeRegistered = false;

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

  handleTraced(IPC_CHANNELS.LOCAL_MODEL_LIST, () => localModelDownloadService.getCatalogSnapshot());

  handleTraced(
    IPC_CHANNELS.LOCAL_MODEL_DOWNLOAD,
    { schema: downloadLocalModelInputSchema },
    async (data) => {
      const result = await localModelDownloadService.downloadModel(data.modelId);
      // 下载完成后内置 snapword-local.models 实时变化，广播最新配置给所有窗口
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
      // Windows 句柄保护：若被删模型正常驻在端侧推理子进程中，先卸载释放文件锁再删除
      const supervisor = getLocalLlmSupervisorModule();
      if (supervisor.getSnapshot().activeModelId === data.modelId) {
        await supervisor.unloadModel().catch(() => {
          // 卸载失败不阻断后续清理尝试
        });
      }
      const result = await localModelDownloadService.deleteModel(data.modelId);
      // 同步广播已更新的 snapword-local.models 与级联回退后的场景指派
      broadcast(IPC_CHANNELS.CONFIG_EVENT_CHANGED, result.config);
      return result;
    },
  );
}
