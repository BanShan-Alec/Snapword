import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import {
  deleteTermInputSchema,
  saveTermInputSchema,
  toggleTermEnabledInputSchema,
  undoDeleteTermInputSchema,
} from '@app/shared/schemas/terms';
import { termService } from '../services/term.service';
import { handleTraced } from '../telemetry/ipc-tracer';

export function registerTermControllers(): void {
  handleTraced(IPC_CHANNELS.TERMS_LIST, () => termService.listTerms());

  handleTraced(IPC_CHANNELS.TERMS_SAVE, { schema: saveTermInputSchema }, (data) =>
    termService.saveTerm(data),
  );

  handleTraced(
    IPC_CHANNELS.TERMS_TOGGLE_ENABLED,
    { schema: toggleTermEnabledInputSchema },
    (data) => termService.toggleEnabled(data.id, data.enabled),
  );

  handleTraced(IPC_CHANNELS.TERMS_DELETE, { schema: deleteTermInputSchema }, (data) =>
    termService.deleteTerm(data.id),
  );

  handleTraced(IPC_CHANNELS.TERMS_UNDO_DELETE, { schema: undoDeleteTermInputSchema }, (data) =>
    termService.undoDelete(data.batchId),
  );
}
