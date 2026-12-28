import { ErrorCode } from '@app/shared/constants/error-codes';
import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import { WINDOW_IDS } from '@app/shared/constants/windows';
import { closeBehaviorChoiceSchema } from '@app/shared/schemas/close-behavior';
import { AppError } from '../errors/app-error';
import { getHomeWindowModule } from '../modules/window/home-window.module';
import { getWindow } from '../modules/window/window-registry';
import { handleTraced } from '../telemetry/ipc-tracer';

function requireHomeWindowForSender(senderId: number) {
  const homeWindow = getHomeWindowModule();
  if (!homeWindow || getWindow(WINDOW_IDS.HOME)?.webContents.id !== senderId) {
    throw new AppError(
      'Close prompt is only available to the home window',
      ErrorCode.INVALID_ARGUMENT,
    );
  }
  return homeWindow;
}

export function registerWindowControllers(): void {
  handleTraced(IPC_CHANNELS.WINDOW_CLOSE_READY, (_data, ctx) => {
    const homeWindow = requireHomeWindowForSender(ctx.event.sender.id);
    homeWindow.markRendererReady();
    return { success: true };
  });

  handleTraced(
    IPC_CHANNELS.WINDOW_CLOSE_RESPOND,
    { schema: closeBehaviorChoiceSchema },
    async (choice, ctx) => {
      const homeWindow = requireHomeWindowForSender(ctx.event.sender.id);
      await homeWindow.respondCloseRequest(choice);
      return { success: true };
    },
  );
}
