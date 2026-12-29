import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import { updateConfigInputSchema } from '@app/shared/schemas/config';
import {
  createProviderInputSchema,
  deleteProviderInputSchema,
  fetchProviderModelsInputSchema,
  providerConnectivityTestInputSchema,
  setProviderApiKeyInputSchema,
  updateModelAssignmentsInputSchema,
  updateProviderInputSchema,
} from '@app/shared/schemas/model-providers';
import { getLocalLlmSupervisorModule } from '../modules/local-llm-supervisor.module';
import { getLogManager } from '../modules/log.module';
import { getCardWindowModule } from '../modules/window/card-window.module';
import { broadcast } from '../modules/window/window-registry';
import { configService } from '../services/config.service';
import { translationService } from '../services/translation.service';
import { handleTraced } from '../telemetry/ipc-tracer';
import { resolveLocalPrewarmTarget } from './local-model.controller';

export function registerConfigControllers(): void {
  handleTraced(IPC_CHANNELS.CONFIG_GET, () => configService.getConfig());

  handleTraced(IPC_CHANNELS.CONFIG_UPDATE, { schema: updateConfigInputSchema }, (data) => {
    const updated = configService.updateConfig(data);
    if (data.hotkey !== undefined) {
      try {
        getCardWindowModule().reregisterHotkey(updated.hotkey);
      } catch {
        // 卡片窗口尚未初始化时忽略
      }
    }
    broadcast(IPC_CHANNELS.CONFIG_EVENT_CHANGED, updated);
    return updated;
  });

  handleTraced(IPC_CHANNELS.CONFIG_RESET, () => {
    const reset = configService.resetConfig();
    try {
      getCardWindowModule().reregisterHotkey(reset.hotkey);
    } catch {
      // ignore
    }
    broadcast(IPC_CHANNELS.CONFIG_EVENT_CHANGED, reset);
    return reset;
  });

  // ---------- 服务商池（ADR-0013 §5）----------

  handleTraced(
    IPC_CHANNELS.CONFIG_PROVIDER_CREATE,
    { schema: createProviderInputSchema },
    (data) => {
      const updated = configService.createProvider(data);
      // 直接复用 handler 已算出的 updated，避免二次全量 getConfig（解密批量化后仍为 N 次 DPAPI）
      broadcast(IPC_CHANNELS.CONFIG_EVENT_CHANGED, updated);
      return updated;
    },
  );

  handleTraced(
    IPC_CHANNELS.CONFIG_PROVIDER_UPDATE,
    { schema: updateProviderInputSchema },
    (data) => {
      const updated = configService.updateProvider(data);
      broadcast(IPC_CHANNELS.CONFIG_EVENT_CHANGED, updated);
      return updated;
    },
  );

  handleTraced(
    IPC_CHANNELS.CONFIG_PROVIDER_DELETE,
    { schema: deleteProviderInputSchema },
    (data) => {
      const updated = configService.deleteProvider(data);
      broadcast(IPC_CHANNELS.CONFIG_EVENT_CHANGED, updated);
      return updated;
    },
  );

  // 单向写：null / 空串 = 清除；返回值仅含脱敏 apiKeyStatus，永不含明文或密文
  handleTraced(
    IPC_CHANNELS.CONFIG_PROVIDER_SET_API_KEY,
    { schema: setProviderApiKeyInputSchema },
    (data) => {
      const updated = configService.setProviderApiKey(data);
      broadcast(IPC_CHANNELS.CONFIG_EVENT_CHANGED, updated);
      return updated;
    },
  );

  handleTraced(
    IPC_CHANNELS.CONFIG_UPDATE_MODEL_ASSIGNMENTS,
    { schema: updateModelAssignmentsInputSchema },
    (data) => {
      const updated = configService.updateModelAssignments(data);
      broadcast(IPC_CHANNELS.CONFIG_EVENT_CHANGED, updated);
      // 设为默认主翻译模型（或语境模型指向端侧）时，后台静默预加载提前消化首次 Vulkan Shader 编译
      const assignedLocalModelId = resolveLocalPrewarmTarget(data);
      if (assignedLocalModelId) {
        queueMicrotask(() => {
          try {
            void getLocalLlmSupervisorModule()
              .prewarm(assignedLocalModelId)
              .catch((err: unknown) => {
                getLogManager().scoped('ConfigController').warn('local model prewarm failed:', err);
              });
          } catch (err) {
            getLogManager().scoped('ConfigController').warn('local model prewarm failed:', err);
          }
        });
      }
      return updated;
    },
  );

  // 连通性测试：providerId（已保存服务商）或草稿（protocol/baseUrl/apiKey/modelId）
  handleTraced(
    IPC_CHANNELS.CONFIG_TEST_CONNECTION,
    { schema: providerConnectivityTestInputSchema },
    (data) => translationService.testConnection(data),
  );

  // 拉取上游模型列表（经协议适配器分发：providerId 或草稿）
  handleTraced(
    IPC_CHANNELS.CONFIG_FETCH_MODELS,
    { schema: fetchProviderModelsInputSchema },
    (data) => translationService.fetchProviderModels(data),
  );
}
