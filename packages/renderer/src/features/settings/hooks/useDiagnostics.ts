import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import { t } from '@lingui/core/macro';
import { App } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useIpc } from '@/hooks/useIpc';
import { resolveAppInfo } from '@/lib/app-info';
import { callIpc } from '@/lib/ipc';
import { formatDiagnosticsReportText } from '../lib/sections';

export function useDiagnostics() {
  const { message } = App.useApp();
  const [hasCopiedReport, setHasCopiedReport] = useState(false);
  const copyResetTimerRef = useRef<number | null>(null);

  const { data: updaterSnapshot, run: fetchUpdaterStateRun } = useIpc(
    IPC_CHANNELS.UPDATER_GET_STATE,
  );

  const {
    data: report,
    loading: isRunningSelfCheck,
    runAsync: runSelfCheckAsync,
  } = useIpc(IPC_CHANNELS.DIAGNOSTICS_RUN_SELF_CHECK, {
    onError: (err) => {
      const detail = err.message;
      message.error(t`执行自检诊断失败：${detail}。请稍后重试或打开日志目录查看详情`);
    },
  });

  const { runAsync: clearLogsAsync, loading: isClearingLogs } = useIpc(
    IPC_CHANNELS.DIAGNOSTICS_CLEAR_LOGS,
    {
      onSuccess: (res) => {
        message.success(t`已清空 ${res.clearedFiles} 个日志文件`);
      },
      onError: (err) => {
        const detail = err.message;
        message.error(t`清空日志失败：${detail}。请关闭占用日志文件的程序后重试`);
      },
    },
  );

  useEffect(() => {
    fetchUpdaterStateRun();
  }, [fetchUpdaterStateRun]);

  // 卸载时清掉「已复制」回退计时器，避免对已卸载组件 setState
  useEffect(() => {
    return () => {
      if (copyResetTimerRef.current !== null) {
        window.clearTimeout(copyResetTimerRef.current);
        copyResetTimerRef.current = null;
      }
    };
  }, []);

  /** 重置「已复制」标记：同一时刻只保留一个回退计时器 */
  const scheduleCopyReset = () => {
    if (copyResetTimerRef.current !== null) {
      window.clearTimeout(copyResetTimerRef.current);
    }
    copyResetTimerRef.current = window.setTimeout(() => {
      setHasCopiedReport(false);
      copyResetTimerRef.current = null;
    }, 2000);
  };

  const handleRunSelfCheck = async (testConnection = true) => {
    try {
      await runSelfCheckAsync({ testConnection });
    } catch {
      // 错误已由 useIpc onError 提示
    }
  };

  const handleClearLogs = async () => {
    try {
      await clearLogsAsync();
      await runSelfCheckAsync({ testConnection: false });
    } catch {
      // 错误已由 useIpc onError 提示
    }
  };

  const handleOpenLogFolder = async () => {
    try {
      await callIpc(IPC_CHANNELS.DIAGNOSTICS_OPEN_LOG_FOLDER);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      message.error(t`打开日志目录失败：${detail}`);
    }
  };

  const handleOpenUpdaterWindow = async () => {
    try {
      await callIpc(IPC_CHANNELS.UPDATER_OPEN_WINDOW);
    } catch {
      message.error(t`打开更新窗口失败，请稍后重试`);
    }
  };

  const handleOpenIssues = async () => {
    try {
      const { issuesUrl } = resolveAppInfo(window.__APP_ENV__?.appInfo);
      if (!issuesUrl) return;
      await callIpc(IPC_CHANNELS.SHELL_OPEN_EXTERNAL, issuesUrl);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      message.error(t`打开反馈页面失败：${detail}`);
    }
  };

  const handleCopyReport = async () => {
    if (!report) return;
    const text = formatDiagnosticsReportText(report);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        await callIpc(IPC_CHANNELS.CARD_COPY_TEXT, { text });
      }
      setHasCopiedReport(true);
      message.success(t`已复制脱敏诊断信息到剪贴板`);
      scheduleCopyReset();
    } catch {
      try {
        await callIpc(IPC_CHANNELS.CARD_COPY_TEXT, { text });
        setHasCopiedReport(true);
        message.success(t`已复制脱敏诊断信息到剪贴板`);
        scheduleCopyReset();
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        message.error(t`复制诊断信息失败：${detail}`);
      }
    }
  };

  return {
    appVersion: report?.appVersion ?? updaterSnapshot?.currentVersion ?? '1.0.0',
    report: report ?? null,
    isRunningSelfCheck,
    isClearingLogs,
    hasCopiedReport,
    handleRunSelfCheck,
    handleClearLogs,
    handleOpenLogFolder,
    handleOpenUpdaterWindow,
    handleOpenIssues,
    handleCopyReport,
  };
}
