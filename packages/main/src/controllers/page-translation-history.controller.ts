import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import { listPageTranslationHistoryInputSchema } from '@app/shared/schemas/page-translation-history';
import { pageTranslationHistoryService } from '../services/page-translation-history.service';
import { handleTraced } from '../telemetry/ipc-tracer';

/** 网页翻译记录只读查询（Spec B 桌面端历史视图复用；主进程唯一写者仍在桥接处理器）。 */
export function registerPageTranslationHistoryControllers(): void {
  handleTraced(
    IPC_CHANNELS.PAGE_TRANSLATION_HISTORY_LIST,
    { schema: listPageTranslationHistoryInputSchema.default({}) },
    (input) => pageTranslationHistoryService.listRecords(input),
  );
}
