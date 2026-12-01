import { ErrorCode } from '@app/shared/constants/error-codes';
import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import {
  deletePersonaInputSchema,
  type PersonaDto,
  savePersonaInputSchema,
  setDefaultPersonaInputSchema,
} from '@app/shared/schemas/personas';
import type { Result } from '@app/shared/types/result';
import { broadcast } from '../modules/window/window-registry';
import { configService } from '../services/config.service';
import { personasService } from '../services/personas.service';
import { handleTraced } from '../telemetry/ipc-tracer';
import { catchToResult, failResult, successResult } from './utils';

export function registerPersonasControllers(): void {
  handleTraced(IPC_CHANNELS.PERSONAS_LIST, async (): Promise<Result<PersonaDto[]>> => {
    try {
      return successResult(personasService.listPersonas());
    } catch (err) {
      return catchToResult(err);
    }
  });

  handleTraced(
    IPC_CHANNELS.PERSONAS_SAVE,
    async (_event, rawInput: unknown): Promise<Result<PersonaDto>> => {
      const parseResult = savePersonaInputSchema.safeParse(rawInput ?? {});
      if (!parseResult.success) {
        return failResult(parseResult.error.issues[0].message, ErrorCode.VALIDATION_ERROR);
      }
      try {
        return successResult(personasService.savePersona(parseResult.data));
      } catch (err) {
        return catchToResult(err);
      }
    },
  );

  handleTraced(
    IPC_CHANNELS.PERSONAS_DELETE,
    async (
      _event,
      rawInput: unknown,
    ): Promise<Result<{ deleted: boolean; fallbackDefaultId: string }>> => {
      const parseResult = deletePersonaInputSchema.safeParse(rawInput ?? {});
      if (!parseResult.success) {
        return failResult(parseResult.error.issues[0].message, ErrorCode.VALIDATION_ERROR);
      }
      try {
        const res = personasService.deletePersona(parseResult.data.id);
        broadcast(IPC_CHANNELS.CONFIG_EVENT_CHANGED, configService.getConfig());
        return successResult(res);
      } catch (err) {
        return catchToResult(err);
      }
    },
  );

  handleTraced(
    IPC_CHANNELS.PERSONAS_SET_DEFAULT,
    async (_event, rawInput: unknown): Promise<Result<{ defaultId: string }>> => {
      const parseResult = setDefaultPersonaInputSchema.safeParse(rawInput ?? {});
      if (!parseResult.success) {
        return failResult(parseResult.error.issues[0].message, ErrorCode.VALIDATION_ERROR);
      }
      try {
        const res = personasService.setDefaultPersona(parseResult.data.id);
        broadcast(IPC_CHANNELS.CONFIG_EVENT_CHANGED, configService.getConfig());
        return successResult(res);
      } catch (err) {
        return catchToResult(err);
      }
    },
  );
}
