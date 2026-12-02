import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import {
  deletePersonaInputSchema,
  savePersonaInputSchema,
  setDefaultPersonaInputSchema,
} from '@app/shared/schemas/personas';
import { broadcast } from '../modules/window/window-registry';
import { configService } from '../services/config.service';
import { personasService } from '../services/personas.service';
import { handleTraced } from '../telemetry/ipc-tracer';

export function registerPersonasControllers(): void {
  handleTraced(IPC_CHANNELS.PERSONAS_LIST, () => personasService.listPersonas());

  handleTraced(IPC_CHANNELS.PERSONAS_SAVE, { schema: savePersonaInputSchema }, (data) =>
    personasService.savePersona(data),
  );

  handleTraced(IPC_CHANNELS.PERSONAS_DELETE, { schema: deletePersonaInputSchema }, (data) => {
    const res = personasService.deletePersona(data.id);
    broadcast(IPC_CHANNELS.CONFIG_EVENT_CHANGED, configService.getConfig());
    return res;
  });

  handleTraced(
    IPC_CHANNELS.PERSONAS_SET_DEFAULT,
    { schema: setDefaultPersonaInputSchema },
    (data) => {
      const res = personasService.setDefaultPersona(data.id);
      broadcast(IPC_CHANNELS.CONFIG_EVENT_CHANGED, configService.getConfig());
      return res;
    },
  );
}
