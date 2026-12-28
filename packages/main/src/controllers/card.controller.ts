import { ErrorCode } from '@app/shared/constants/error-codes';
import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import {
  cardCopyInputSchema,
  cardOpenInHomeInputSchema,
  cardPinInputSchema,
} from '@app/shared/schemas/card';
import { clipboard } from 'electron';
import { AppError } from '../errors/app-error';
import { getLogManager } from '../modules/log.module';
import { evaluateClipboardFallback } from '../modules/window/card-shortcut';
import { getCardWindowModule } from '../modules/window/card-window.module';
import { handleTraced } from '../telemetry/ipc-tracer';

/** 剪贴板读取失败时回给渲染层的结构化错误文案（渲染层用固定 hint 展示，不回显底层异常） */
const CLIPBOARD_READ_FAILED_MESSAGE = '读取剪贴板失败，请重试';

/**
 * 单次只读剪贴板并评估（spec #93 §3）。
 *
 * - 读取失败（剪贴板被占用 / 返回非字符串）转成 `AppError`：`handleTraced` 包成
 *   `Result` error，渲染层既有 catch 分支用 `clipboardReadFailedHint()` 展示，
 *   不会把一个裸系统错误抛进 IPC 通道；
 * - 超长文本在评估阶段即回落 `too_long`（仅回 `charCount`），不会把几十 KB 内容
 *   整个塞进跨进程返回值。
 * - 隐私红线：日志只记「读取失败」事实，绝不记录剪贴板内容或底层异常详情。
 */
async function readClipboardFallbackPreview() {
  let rawText: string;
  try {
    rawText = await clipboard.readText();
  } catch (err) {
    getLogManager()
      .scoped('Card')
      .warn(
        `Failed to read clipboard for fallback: ${err instanceof Error ? err.name : typeof err}`,
      );
    throw new AppError(CLIPBOARD_READ_FAILED_MESSAGE, ErrorCode.INTERNAL_ERROR);
  }

  return evaluateClipboardFallback(rawText, 'preview');
}

export function registerCardControllers(): void {
  handleTraced(IPC_CHANNELS.CARD_HIDE, () => {
    getCardWindowModule().hideCard();
    return { success: true };
  });

  handleTraced(IPC_CHANNELS.CARD_PIN_TOGGLE, { schema: cardPinInputSchema }, (data) => {
    getCardWindowModule().setPin(data.pin);
    return { success: true };
  });

  handleTraced(IPC_CHANNELS.CARD_COPY_TEXT, { schema: cardCopyInputSchema }, (data) => {
    clipboard.writeText(data.text);
    return { success: true };
  });

  handleTraced(
    IPC_CHANNELS.CARD_OPEN_IN_HOME,
    { schema: cardOpenInHomeInputSchema.optional() },
    (rawInput) => {
      getCardWindowModule().openInHome(rawInput);
      return { success: true };
    },
  );

  // 划词失效兜底：由用户显式触发的一次性只读，不含后台监听与按键模拟（spec #93 §3）
  handleTraced(IPC_CHANNELS.CARD_READ_CLIPBOARD, () => readClipboardFallbackPreview());
}
