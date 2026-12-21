import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import {
  listPageTranslationHistoryInputSchema,
  openPageTranslationSourceInputSchema,
} from '@app/shared/schemas/page-translation-history';
import { openPageTranslationSourceUrl } from '../modules/security/external-urls';
import { pageTranslationHistoryService } from '../services/page-translation-history.service';
import { handleTraced } from '../telemetry/ipc-tracer';

/** 网页翻译记录只读查询（Spec B 桌面端历史视图复用；主进程唯一写者仍在桥接处理器）。 */
export function registerPageTranslationHistoryControllers(): void {
  handleTraced(
    IPC_CHANNELS.PAGE_TRANSLATION_HISTORY_LIST,
    { schema: listPageTranslationHistoryInputSchema.default({}) },
    (input) => pageTranslationHistoryService.listRecords(input),
  );

  // 只读导航：用系统默认浏览器打开某条记录的来源页面。
  // 来源站点不受 shell 外链 origin 白名单约束，这里只过协议闸门（http/https）。
  handleTraced(
    IPC_CHANNELS.PAGE_TRANSLATION_HISTORY_OPEN_SOURCE,
    { schema: openPageTranslationSourceInputSchema },
    async (url) => {
      await openPageTranslationSourceUrl(url);
      return { success: true };
    },
  );
}
