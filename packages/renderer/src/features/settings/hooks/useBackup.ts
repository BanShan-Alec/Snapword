import { t } from '@lingui/core/macro';
import type {
  ExportBackupInput,
  ImportBackupInput,
  ImportBackupResult,
  SelectBackupResult,
} from '@shared/schemas/backup';
import { App } from 'antd';
import { useIpc } from '@/hooks/useIpc';

export function useBackup() {
  const { message } = App.useApp();

  const { runAsync: exportAsync, loading: isExporting } = useIpc('backup.export', {
    onError: (err) => {
      const detail = err.message;
      message.error(t`导出备份失败: ${detail}`);
    },
  });

  const { runAsync: selectAndInspectAsync, loading: isSelecting } = useIpc(
    'backup.selectAndInspect',
    {
      onError: (err) => {
        const detail = err.message;
        message.error(t`解析备份文件失败: ${detail}`);
      },
    },
  );

  const { runAsync: importAsync, loading: isImporting } = useIpc('backup.import', {
    onError: (err) => {
      const detail = err.message;
      message.error(t`导入备份失败: ${detail}`);
    },
  });

  const handleExportBackup = async (input: ExportBackupInput): Promise<boolean> => {
    try {
      const res = await exportAsync(input);
      if (res.cancelled) {
        return false;
      }
      const counts = res.counts;
      if (counts) {
        message.success(
          t`备份已导出（生词 ${counts.vocabulary} · 角色 ${counts.personas} · 设置 ${counts.settings}）`,
        );
      } else {
        message.success(t`备份包已导出`);
      }
      return true;
    } catch {
      return false;
    }
  };

  const handleSelectBackup = async (): Promise<SelectBackupResult | null> => {
    try {
      return await selectAndInspectAsync();
    } catch {
      return null;
    }
  };

  const handleImportBackup = async (
    input: ImportBackupInput,
  ): Promise<ImportBackupResult | null> => {
    try {
      const res = await importAsync(input);
      message.success(
        t`导入成功（应用生词 ${res.applied.vocabulary} · 角色 ${res.applied.personas} · 设置 ${res.applied.settings}）`,
      );
      return res;
    } catch {
      return null;
    }
  };

  return {
    isExporting,
    isSelecting,
    isImporting,
    handleExportBackup,
    handleSelectBackup,
    handleImportBackup,
  };
}
