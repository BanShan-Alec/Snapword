import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import {
  logInputSchema,
  performActionInputSchema,
  runSelfCheckInputSchema,
} from '@app/shared/schemas/diagnostics';
import { diagnosticsService } from '../services/diagnostics.service';
import { handleTraced } from '../telemetry/ipc-tracer';

export function registerDiagnosticsControllers(): void {
  // 架构豁免：DIAGNOSTICS_LOG 属于日志落盘传输管道本体，trace: false 跳过 span 与 IPC 调试日志
  // 避免递归自噪，同时仍统一解包 TracedIpcPayload、校验入参并包装 Result。
  handleTraced(
    IPC_CHANNELS.DIAGNOSTICS_LOG,
    { schema: logInputSchema, trace: false },
    (data, ctx) => {
      diagnosticsService.logMessage(data, ctx.windowName, ctx.windowId ?? ctx.event.sender?.id);
      return { success: true };
    },
  );

  handleTraced(IPC_CHANNELS.DIAGNOSTICS_OPEN_LOG_FOLDER, () => diagnosticsService.openLogFolder());

  handleTraced(
    IPC_CHANNELS.DIAGNOSTICS_PERFORM_ACTION,
    { schema: performActionInputSchema },
    (data) => diagnosticsService.performAction(data),
  );

  handleTraced(
    IPC_CHANNELS.DIAGNOSTICS_RUN_SELF_CHECK,
    { schema: runSelfCheckInputSchema },
    (data) => diagnosticsService.runSelfCheck(data),
  );

  handleTraced(IPC_CHANNELS.DIAGNOSTICS_CLEAR_LOGS, () => diagnosticsService.clearLogs());
}
