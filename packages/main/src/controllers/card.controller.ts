import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import {
  cardCopyInputSchema,
  cardOpenInHomeInputSchema,
  cardPinInputSchema,
} from '@app/shared/schemas/card';
import { clipboard } from 'electron';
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
}
