import { ErrorCode } from '@app/shared/constants/error-codes';
import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import {
  type ExportBackupResult,
  exportBackupInputSchema,
  type ImportBackupResult,
  importBackupInputSchema,
  type SelectBackupResult,
} from '@app/shared/schemas/backup';
import type { Result } from '@app/shared/types/result';
import { BrowserWindow, dialog } from 'electron';
import { broadcast } from '../modules/window/window-registry';
import { backupService } from '../services/backup.service';
import { configService } from '../services/config.service';
import { personasService } from '../services/personas.service';
import { handleTraced } from '../telemetry/ipc-tracer';
import { catchToResult, failResult, successResult } from './utils';

function formatBackupFileName(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `snapword-backup-${stamp}.json`;
}

export function registerBackupControllers(): void {
  handleTraced(
    IPC_CHANNELS.BACKUP_EXPORT,
    async (event, rawInput: unknown): Promise<Result<ExportBackupResult>> => {
      const parseResult = exportBackupInputSchema.safeParse(rawInput ?? {});
      if (!parseResult.success) {
        return failResult(parseResult.error.issues[0].message, ErrorCode.VALIDATION_ERROR);
      }

      try {
        const ownerWindow = BrowserWindow.fromWebContents(event.sender) ?? undefined;
        const saveRes = await dialog.showSaveDialog(ownerWindow!, {
          title: '导出 Snapword 备份迁移包',
          defaultPath: formatBackupFileName(),
          filters: [{ name: 'Snapword Backup JSON', extensions: ['json'] }],
        });

        if (saveRes.canceled || !saveRes.filePath) {
          return successResult({ cancelled: true });
        }

        const counts = backupService.exportBackupToFile(saveRes.filePath, parseResult.data);
        return successResult({
          cancelled: false,
          filePath: saveRes.filePath,
          counts,
        });
      } catch (err) {
        return catchToResult(err);
      }
    },
  );

  handleTraced(
    IPC_CHANNELS.BACKUP_SELECT_AND_INSPECT,
    async (event): Promise<Result<SelectBackupResult>> => {
      try {
        const ownerWindow = BrowserWindow.fromWebContents(event.sender) ?? undefined;
        const openRes = await dialog.showOpenDialog(ownerWindow!, {
          title: '选择 Snapword 备份迁移包',
          properties: ['openFile'],
          filters: [{ name: 'Snapword Backup JSON', extensions: ['json'] }],
        });

        if (openRes.canceled || openRes.filePaths.length === 0) {
          return successResult({ cancelled: true });
        }

        const filePath = openRes.filePaths[0];
        const preview = backupService.inspectBackupFile(filePath);
        return successResult({
          cancelled: false,
          filePath,
          preview,
        });
      } catch (err) {
        return catchToResult(err);
      }
    },
  );

  handleTraced(
    IPC_CHANNELS.BACKUP_IMPORT,
    async (_event, rawInput: unknown): Promise<Result<ImportBackupResult>> => {
      const parseResult = importBackupInputSchema.safeParse(rawInput ?? {});
      if (!parseResult.success) {
        return failResult(parseResult.error.issues[0].message, ErrorCode.VALIDATION_ERROR);
      }

      try {
        const result = backupService.importBackupFromFile(parseResult.data.filePath, {
          mode: parseResult.data.mode,
          passphrase: parseResult.data.passphrase,
          skipCredentials: parseResult.data.skipCredentials,
        });

        // 广播全量刷新信号，确保打开的卡片、生词本、设置页即时同步最新状态
        broadcast(IPC_CHANNELS.CONFIG_EVENT_CHANGED, configService.getConfig());
        broadcast(IPC_CHANNELS.PERSONAS_EVENT_CHANGED, personasService.listPersonas());
        broadcast(IPC_CHANNELS.VOCABULARY_EVENT_CHANGED, { action: 'import' });

        return successResult(result);
      } catch (err) {
        return catchToResult(err);
      }
    },
  );
}
