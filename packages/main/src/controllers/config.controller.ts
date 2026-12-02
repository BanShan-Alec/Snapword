import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import { testConnectionInputSchema, updateConfigInputSchema } from '@app/shared/schemas/config';
import { getCardWindowModule } from '../modules/window/card-window.module';
import { broadcast } from '../modules/window/window-registry';
import { configService } from '../services/config.service';
import { translationService } from '../services/translation.service';
import { handleTraced } from '../telemetry/ipc-tracer';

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

  handleTraced(
    IPC_CHANNELS.CONFIG_TEST_CONNECTION,
    { schema: testConnectionInputSchema.default({ target: 'primary' }) },
    (data) => translationService.testConnection(data),
  );
}
