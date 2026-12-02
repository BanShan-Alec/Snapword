import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import { exportBackupInputSchema, importBackupInputSchema } from '@app/shared/schemas/backup';
import { BrowserWindow, dialog } from 'electron';
import { broadcast } from '../modules/window/window-registry';
import { backupService } from '../services/backup.service';
import { configService } from '../services/config.service';
import { personasService } from '../services/personas.service';
import { handleTraced } from '../telemetry/ipc-tracer';

function formatBackupFileName(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `snapword-backup-${stamp}.json`;
}

export function registerBackupControllers(): void {
  handleTraced(
    IPC_CHANNELS.BACKUP_EXPORT,
    { schema: exportBackupInputSchema.default({ includeCredentials: false }) },
    async (data, { event }) => {
      const ownerWindow = BrowserWindow.fromWebContents(event.sender);
      // 发件窗口可能已销毁（如渲染层崩溃后重放）；存在时作对话框宿主，否则无宿主弹出
      const saveRes = ownerWindow
        ? await dialog.showSaveDialog(ownerWindow, {
            title: '导出 Snapword 备份迁移包',
            defaultPath: formatBackupFileName(),
            filters: [{ name: 'Snapword Backup JSON', extensions: ['json'] }],
          })
        : await dialog.showSaveDialog({
            title: '导出 Snapword 备份迁移包',
            defaultPath: formatBackupFileName(),
            filters: [{ name: 'Snapword Backup JSON', extensions: ['json'] }],
          });

      if (saveRes.canceled || !saveRes.filePath) {
        return { cancelled: true };
      }

      const counts = backupService.exportBackupToFile(saveRes.filePath, data);
      return {
        cancelled: false,
        filePath: saveRes.filePath,
        counts,
      };
    },
  );

  handleTraced(IPC_CHANNELS.BACKUP_SELECT_AND_INSPECT, async (_data, { event }) => {
    const ownerWindow = BrowserWindow.fromWebContents(event.sender);
    const openRes = ownerWindow
      ? await dialog.showOpenDialog(ownerWindow, {
          title: '选择 Snapword 备份迁移包',
          properties: ['openFile'],
          filters: [{ name: 'Snapword Backup JSON', extensions: ['json'] }],
        })
      : await dialog.showOpenDialog({
          title: '选择 Snapword 备份迁移包',
          properties: ['openFile'],
          filters: [{ name: 'Snapword Backup JSON', extensions: ['json'] }],
        });

    if (openRes.canceled || openRes.filePaths.length === 0) {
      return { cancelled: true };
    }

    const filePath = openRes.filePaths[0];
    const preview = backupService.inspectBackupFile(filePath);
    return {
      cancelled: false,
      filePath,
      preview,
    };
  });

  handleTraced(IPC_CHANNELS.BACKUP_IMPORT, { schema: importBackupInputSchema }, (data) => {
    const result = backupService.importBackupFromFile(data.filePath, {
      mode: data.mode,
      passphrase: data.passphrase,
      skipCredentials: data.skipCredentials,
    });

    // 广播全量刷新信号，确保打开的卡片、生词本、设置页即时同步最新状态
    broadcast(IPC_CHANNELS.CONFIG_EVENT_CHANGED, configService.getConfig());
    broadcast(IPC_CHANNELS.PERSONAS_EVENT_CHANGED, personasService.listPersonas());
    broadcast(IPC_CHANNELS.VOCABULARY_EVENT_CHANGED, { action: 'import' });

    return result;
  });
}
