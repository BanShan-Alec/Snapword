import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import { t } from '@lingui/core/macro';
import type {
  ImportBackupInput,
  ImportBackupResult,
  SelectBackupResult,
} from '@shared/schemas/backup';
import { App } from 'antd';
import { useEffect, useState } from 'react';
import { useIpc } from '@/hooks/useIpc';
import { type BackupExportCounts, resolveExportSummary } from '../lib/backup-summary';

// 2. 可抽离的纯逻辑/子渲染函数
/**
 * 拉一次三路导出口径的条数。
 *
 * 任何一路失败都返回 `null`（摘要整块隐藏），不阻塞导出；
 * 定义在组件外是为了让挂载 / focus / 导入后三处调用共享同一份逻辑，
 * 而不必在手写 `useCallback` 里维持稳定引用（renderer 已由 React Compiler 接管记忆化）。
 */
async function fetchExportCounts(
  countVocabulary: () => Promise<{ count: number }>,
  listTerms: () => Promise<readonly unknown[]>,
  listPersonas: () => Promise<readonly unknown[]>,
): Promise<BackupExportCounts | null> {
  try {
    const [vocabulary, terms, personas] = await Promise.all([
      countVocabulary(),
      listTerms(),
      listPersonas(),
    ]);
    return {
      vocabulary: vocabulary.count,
      terms: terms.length,
      personas: personas.length,
    };
  } catch {
    return null;
  }
}

export function useBackup() {
  const { message } = App.useApp();
  // 导出摘要的三路条数：全部走既有只读通道，不新增 IPC 契约
  const { runAsync: countVocabularyAsync } = useIpc(IPC_CHANNELS.VOCABULARY_COUNT);
  const { runAsync: listTermsAsync } = useIpc(IPC_CHANNELS.TERMS_LIST);
  const { runAsync: listPersonasAsync } = useIpc(IPC_CHANNELS.PERSONAS_LIST);
  const [exportCounts, setExportCounts] = useState<BackupExportCounts | null>(null);

  const { runAsync: exportAsync, loading: isExporting } = useIpc(IPC_CHANNELS.BACKUP_EXPORT, {
    onError: (err) => {
      const detail = err.message;
      message.error(t`导出备份失败: ${detail}`);
    },
  });

  const { runAsync: selectAndInspectAsync, loading: isSelecting } = useIpc(
    IPC_CHANNELS.BACKUP_SELECT_AND_INSPECT,
    {
      onError: (err) => {
        const detail = err.message;
        message.error(t`解析备份文件失败: ${detail}`);
      },
    },
  );

  const { runAsync: importAsync, loading: isImporting } = useIpc(IPC_CHANNELS.BACKUP_IMPORT, {
    onError: (err) => {
      const detail = err.message;
      message.error(t`导入备份失败: ${detail}`);
    },
  });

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
      void fetchExportCounts(countVocabularyAsync, listTermsAsync, listPersonasAsync).then(
        setExportCounts,
      );
      return res;
    } catch {
      return null;
    }
  };

  // 挂载时算一次；窗口重新获得焦点时再算（其他页签或外部导入可能已经改变条数）
  useEffect(() => {
    fetchExportCounts(countVocabularyAsync, listTermsAsync, listPersonasAsync).then(
      setExportCounts,
    );
    const handleFocus = () => {
      fetchExportCounts(countVocabularyAsync, listTermsAsync, listPersonasAsync).then(
        setExportCounts,
      );
    };
    window.addEventListener('focus', handleFocus);
    return () => window.removeEventListener('focus', handleFocus);
  }, [countVocabularyAsync, listTermsAsync, listPersonasAsync]);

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
