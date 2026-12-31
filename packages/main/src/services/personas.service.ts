import { ErrorCode } from '@app/shared/constants/error-codes';
import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import { DEFAULT_PERSONA_ID, SYNCABLE_SETTING_KEYS } from '@app/shared/constants/preferences';
import type { PersonaDto, SavePersonaInput } from '@app/shared/schemas/personas';
import { PersonaRepository, SettingRepository } from '../db/repository';
import { AppError } from '../errors/app-error';
import { getAppConfigStore } from '../modules/config.module';
import { broadcast } from '../modules/window/window-registry';
import { secretStorageService } from './secret-storage.service';

export class PersonasService {
  constructor(
    private readonly personaRepo: PersonaRepository = new PersonaRepository(),
    private readonly settingRepo: SettingRepository = new SettingRepository(),
    private readonly getDeviceId: () => string = () => secretStorageService.getDeviceId(),
  ) {}

  ensureInitialized(): void {
    this.personaRepo.ensureSystemDefault(this.getDeviceId());
  }

  getDefaultPersonaId(): string {
    try {
      const saved = this.settingRepo.getSetting(SYNCABLE_SETTING_KEYS.PERSONA_DEFAULT_ID);
      if (saved && typeof saved.value === 'string' && saved.value.trim()) {
        const target = this.personaRepo.getById(saved.value.trim(), false);
        if (target) {
          return target.id;
        }
      }
    } catch {
      // DB 未初始化时安全回退默认系统角色
    }
    return DEFAULT_PERSONA_ID;
  }

  listPersonas(): PersonaDto[] {
    this.ensureInitialized();
    const defaultId = this.getDefaultPersonaId();
    const rows = this.personaRepo.listLivePersonas();
    return rows.map((row) => ({
      ...row,
      isDefault: row.id === defaultId,
    }));
  }

  getActiveDefaultPersona(): PersonaDto {
    const list = this.listPersonas();
    const found = list.find((p) => p.isDefault) ?? list.find((p) => p.id === DEFAULT_PERSONA_ID);
    if (found) return found;

    const ensured = this.personaRepo.ensureSystemDefault(this.getDeviceId());
    return { ...ensured, isDefault: true };
  }

  savePersona(input: SavePersonaInput): PersonaDto {
    this.ensureInitialized();
    const record = this.personaRepo.savePersona({
      ...input,
      originDevice: this.getDeviceId(),
    });
    const list = this.listPersonas();
    this.broadcastChanged(list);
    return {
      ...record,
      isDefault: record.id === this.getDefaultPersonaId(),
    };
  }

  deletePersona(id: string): { deleted: boolean; fallbackDefaultId: string } {
    this.ensureInitialized();
    const existing = this.personaRepo.getById(id, false);
    if (!existing) {
      throw new AppError('目标角色不存在', ErrorCode.NOT_FOUND);
    }
    if (existing.isSystem || id === DEFAULT_PERSONA_ID) {
      throw new AppError('系统内置角色不可删除', ErrorCode.INVALID_OPERATION);
    }

    const deleted = this.personaRepo.softDeletePersona(id, this.getDeviceId());
    let defaultId = this.getDefaultPersonaId();
    if (deleted && defaultId === id) {
      defaultId = DEFAULT_PERSONA_ID;
      this.settingRepo.setSetting(
        SYNCABLE_SETTING_KEYS.PERSONA_DEFAULT_ID,
        defaultId,
        this.getDeviceId(),
      );
      this.syncDefaultToConfigStore(defaultId);
    }

    this.broadcastChanged(this.listPersonas());
    return { deleted, fallbackDefaultId: defaultId };
  }

  setDefaultPersona(id: string): { defaultId: string } {
    this.ensureInitialized();
    const target = this.personaRepo.getById(id, false);
    if (!target) {
      throw new AppError('目标角色不存在或已被删除', ErrorCode.NOT_FOUND);
    }

    this.settingRepo.setSetting(
      SYNCABLE_SETTING_KEYS.PERSONA_DEFAULT_ID,
      target.id,
      this.getDeviceId(),
    );
    this.syncDefaultToConfigStore(target.id);
    this.broadcastChanged(this.listPersonas());
    return { defaultId: target.id };
  }

  private syncDefaultToConfigStore(defaultId: string): void {
    try {
      getAppConfigStore().set({ defaultPersonaId: defaultId });
    } catch {
      // 无 electron-store 环境容错
    }
  }

  private broadcastChanged(list: PersonaDto[]): void {
    try {
      broadcast(IPC_CHANNELS.PERSONAS_EVENT_CHANGED, list);
    } catch {
      // 无窗口环境容错
    }
  }
}

export const personasService = new PersonasService();
