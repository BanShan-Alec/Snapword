import { ErrorCode } from '@app/shared/constants/error-codes';
import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import {
  type AppConfig,
  setApiKeyInputSchema,
  updateConfigInputSchema,
} from '@app/shared/schemas/config';
import type { Result } from '@app/shared/types/result';
import { getCardWindowModule } from '../modules/window/card-window.module';
import { broadcast } from '../modules/window/window-registry';
import { configService } from '../services/config.service';
import { secretService } from '../services/secret.service';
import { handleTraced } from '../telemetry/ipc-tracer';
import { catchToResult, failResult, successResult } from './utils';

export function registerConfigControllers(): void {
  handleTraced(IPC_CHANNELS.CONFIG_GET, async (): Promise<Result<AppConfig>> => {
    try {
      return successResult(configService.getConfig());
    } catch (err) {
      return catchToResult(err);
    }
  });

  handleTraced(
    IPC_CHANNELS.CONFIG_UPDATE,
    async (_event, rawInput: unknown): Promise<Result<AppConfig>> => {
      const parseResult = updateConfigInputSchema.safeParse(rawInput);
      if (!parseResult.success) {
        return failResult(parseResult.error.issues[0].message, ErrorCode.VALIDATION_ERROR);
      }
      try {
        const updated = configService.updateConfig(parseResult.data);
        if (parseResult.data.hotkey !== undefined) {
          try {
            getCardWindowModule().reregisterHotkey(updated.hotkey);
          } catch {
            // 卡片窗口尚未初始化时忽略
          }
        }
        broadcast(IPC_CHANNELS.CONFIG_EVENT_CHANGED, updated);
        return successResult(updated);
      } catch (err) {
        return catchToResult(err);
      }
    },
  );

  handleTraced(IPC_CHANNELS.CONFIG_RESET, async (): Promise<Result<AppConfig>> => {
    try {
      const reset = configService.resetConfig();
      try {
        getCardWindowModule().reregisterHotkey(reset.hotkey);
      } catch {
        // ignore
      }
      broadcast(IPC_CHANNELS.CONFIG_EVENT_CHANGED, reset);
      return successResult(reset);
    } catch (err) {
      return catchToResult(err);
    }
  });

  // 设置翻译接口 API Key（主进程 safeStorage 加密后写入 apiKeyCipher，不回传明文）
  handleTraced(
    IPC_CHANNELS.CONFIG_SET_API_KEY,
    async (_event, rawInput: unknown): Promise<Result<{ hasApiKey: boolean }>> => {
      const parsed = setApiKeyInputSchema.safeParse(rawInput);
      if (!parsed.success) {
        return failResult(parsed.error.issues[0].message, ErrorCode.VALIDATION_ERROR);
      }
      const cipher = secretService.encrypt(parsed.data.apiKey);
      if (cipher === null) {
        return failResult('当前系统不支持安全存储凭据', ErrorCode.INTERNAL_ERROR);
      }
      try {
        const updated = configService.updateConfig({ apiKeyCipher: cipher });
        broadcast(IPC_CHANNELS.CONFIG_EVENT_CHANGED, updated);
        return successResult({ hasApiKey: Boolean(updated.apiKeyCipher) });
      } catch (err) {
        return catchToResult(err);
      }
    },
  );

  // 清除翻译接口 API Key
  handleTraced(
    IPC_CHANNELS.CONFIG_CLEAR_API_KEY,
    async (): Promise<Result<{ hasApiKey: boolean }>> => {
      try {
        const updated = configService.updateConfig({ apiKeyCipher: '' });
        broadcast(IPC_CHANNELS.CONFIG_EVENT_CHANGED, updated);
        return successResult({ hasApiKey: false });
      } catch (err) {
        return catchToResult(err);
      }
    },
  );
}
