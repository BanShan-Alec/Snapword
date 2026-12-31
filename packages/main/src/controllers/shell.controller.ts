import { existsSync } from 'node:fs';
import { ErrorCode } from '@app/shared/constants/error-codes';
import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import { openExternalInputSchema, showItemInFolderInputSchema } from '@app/shared/schemas/shell';
import { shell } from 'electron';
import { AppError } from '../errors/app-error';
import { openExternalUrl } from '../modules/security/external-urls';
import { handleTraced } from '../telemetry/ipc-tracer';

export function registerShellControllers(): void {
  handleTraced(
    IPC_CHANNELS.SHELL_SHOW_ITEM_IN_FOLDER,
    { schema: showItemInFolderInputSchema },
    (data) => {
      if (!existsSync(data.path)) {
        throw new AppError(`Target path does not exist: ${data.path}`, ErrorCode.NOT_FOUND);
      }
      shell.showItemInFolder(data.path);
      return { success: true };
    },
  );

  handleTraced(
    IPC_CHANNELS.SHELL_OPEN_EXTERNAL,
    { schema: openExternalInputSchema },
    async (url) => {
      await openExternalUrl(url);
      return { success: true };
    },
  );
}
