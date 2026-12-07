import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import { deleteHistoryInputSchema, listHistoryInputSchema } from '@app/shared/schemas/history';
import { translationHistoryService } from '../services/history.service';
import { handleTraced } from '../telemetry/ipc-tracer';

export function registerHistoryControllers(): void {
  handleTraced(IPC_CHANNELS.HISTORY_GET, { schema: listHistoryInputSchema.default({}) }, (data) =>
    translationHistoryService.getRecords(data),
  );

  handleTraced(IPC_CHANNELS.HISTORY_LIST, { schema: listHistoryInputSchema.default({}) }, (data) =>
    translationHistoryService.listRecords(data),
  );

  handleTraced(IPC_CHANNELS.HISTORY_DELETE, { schema: deleteHistoryInputSchema }, (data) => ({
    success: translationHistoryService.deleteRecord(data.id),
  }));

  handleTraced(IPC_CHANNELS.HISTORY_CLEAR, () => {
    translationHistoryService.clearRecords();
    return { success: true };
  });
}
