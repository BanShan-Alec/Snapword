import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import {
  cardCopyInputSchema,
  cardOpenInHomeInputSchema,
  cardPinInputSchema,
} from '@app/shared/schemas/card';
import { clipboard } from 'electron';
import { evaluateClipboardFallback } from '../modules/window/card-shortcut';
import { getCardWindowModule } from '../modules/window/card-window.module';
import { handleTraced } from '../telemetry/ipc-tracer';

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
  handleTraced(IPC_CHANNELS.CARD_READ_CLIPBOARD, async () =>
    evaluateClipboardFallback(await clipboard.readText(), 'preview'),
  );
}
