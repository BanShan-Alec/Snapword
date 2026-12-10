import { t } from '@lingui/core/macro';
import type {
  ImportBackupInput,
  ImportBackupResult,
  SelectBackupResult,
} from '@shared/schemas/backup';
import { App } from 'antd';
import { useCallback, useEffect, useState } from 'react';
import { useIpc } from '@/hooks/useIpc';
import { type BackupExportCounts, resolveExportSummary } from '../lib/backup-summary';

export function useBackup() {
  const { message } = App.useApp();
  // 导出摘要的三路条数：全部走既有只读通道，不新增 IPC 契约
  const { runAsync: countVocabularyAsync } = useIpc('vocabulary.getCount');
  const { runAsync: listTermsAsync } = useIpc('terms.list');
  const { runAsync: listPersonasAsync } = useIpc('personas.list');
  const [exportCounts, setExportCounts] = useState<BackupExportCounts | null>(null);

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

  /** 重算「当前可导出条数」：计数任一失败则摘要整块隐藏，绝不阻塞导出 */
  const refreshExportCounts = useCallback(async () => {
    try {
      const [vocabulary, terms, personas] = await Promise.all([
        countVocabularyAsync(),
        listTermsAsync(),
        listPersonasAsync(),
      ]);
      setExportCounts({
        vocabulary: vocabulary.count,
        terms: terms.length,
        personas: personas.length,
      });
    } catch {
      setExportCounts(null);
    }
  }, [countVocabularyAsync, listTermsAsync, listPersonasAsync]);

  const handleExportBackup = async (): Promise<boolean> => {
    try {
      const res = await exportAsync();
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
      // 导入会改写生词本 / 术语表 / 角色，立即重算导出摘要
      void refreshExportCounts();
      return res;
    } catch {
      return null;
    }
  };

  // 挂载时算一次；窗口重新获得焦点时再算（其他页签或外部导入可能已经改变条数）
  useEffect(() => {
    // biome-ignore lint/nursery/useReactCompiler: 首帧向主进程拉一次条数，结果才是导出摘要的唯一来源，没有可派生值
    refreshExportCounts();
    const handleFocus = () => {
      refreshExportCounts();
    };
    window.addEventListener('focus', handleFocus);
    return () => window.removeEventListener('focus', handleFocus);
  }, [refreshExportCounts]);

  return {
    exportSummary: resolveExportSummary(exportCounts),
    isExporting,
    isSelecting,
    isImporting,
    handleExportBackup,
    handleSelectBackup,
    handleImportBackup,
  };
}
