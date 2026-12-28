import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import { updaterCheckInputSchema, updaterMockActionSchema } from '@app/shared/schemas/updater';
import { isTest } from '../env/runtime-env';
import { getUpdaterWindowModule } from '../modules/window/updater-window.module';
import { updaterService } from '../services/updater.service';
import { handleTraced } from '../telemetry/ipc-tracer';

export function registerUpdaterControllers(): void {
  handleTraced(IPC_CHANNELS.UPDATER_GET_STATE, () => updaterService.getSnapshot());

  handleTraced(IPC_CHANNELS.UPDATER_CHECK, { schema: updaterCheckInputSchema }, ({ source }) =>
    updaterService.check(source),
  );

  handleTraced(IPC_CHANNELS.UPDATER_DOWNLOAD, () => updaterService.download());

  handleTraced(IPC_CHANNELS.UPDATER_CANCEL, () => updaterService.cancel());

  handleTraced(IPC_CHANNELS.UPDATER_INSTALL, () => updaterService.install());

  handleTraced(IPC_CHANNELS.UPDATER_OPEN_WINDOW, async () => {
    await getUpdaterWindowModule().show();
    return { success: true };
  });

  handleTraced(IPC_CHANNELS.UPDATER_CLOSE_WINDOW, () => {
    getUpdaterWindowModule().close();
    return { success: true };
  });

  // 测试环境 Mock 注入通道
  if (isTest) {
    handleTraced(IPC_CHANNELS.UPDATER_MOCK_EMIT, { schema: updaterMockActionSchema }, (data) => {
      updaterService.mockEmit(data);
      return { success: true };
    });
  }
}
