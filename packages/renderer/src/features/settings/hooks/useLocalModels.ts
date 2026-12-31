import { ErrorCode } from '@app/shared/constants/error-codes';
import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import { t } from '@lingui/core/macro';
import type { LocalModelProgressEvent } from '@shared/schemas/local-model';
import type { LocalLlmRuntimeStatus, LocalModelCatalogSnapshot } from '@shared/types/local-model';
import { App } from 'antd';
import { useEffect, useState } from 'react';
import { useIpc } from '@/hooks/useIpc';
import { callIpc, IpcError, subscribeIpc } from '@/lib/ipc';

/** 主进程抛出前已推送终态进度事件的错误码：订阅回调已触发回拉，catch 中不再重复请求 */
const TERMINAL_EVENT_ERROR_CODES: ReadonlySet<string> = new Set([
  ErrorCode.LOCAL_MODEL_DOWNLOAD_FAILED,
  ErrorCode.LOCAL_MODEL_CHECKSUM_MISMATCH,
]);

export interface UseLocalModelsResult {
  snapshot: LocalModelCatalogSnapshot | null;
  error?: Error | undefined;
  isLoading: boolean;
  progressById: Readonly<Record<string, LocalModelProgressEvent | undefined>>;
  errorById: Readonly<Record<string, string | undefined>>;
  deletingModelId: string | null;
  cancellingModelId: string | null;
  runtimeStatus: LocalLlmRuntimeStatus | null;
  isReleasingRuntime: boolean;
  handleDownload: (modelId: string) => Promise<void>;
  handleCancel: (modelId: string) => Promise<void>;
  handleDelete: (modelId: string) => Promise<void>;
  handleReleaseRuntime: () => Promise<void>;
  refresh: () => void;
}

/**
 * 端侧模型按需下载与管理 Hook：
 * - 遵循 manual-only 与「事件不是状态源」纪律：挂载与终态事件统一回查 `IPC_CHANNELS.LOCAL_MODEL_LIST`；
 * - 订阅 `IPC_CHANNELS.LOCAL_MODEL_EVENT_PROGRESS` 并在 cleanup 成对释放；
 * - 下载失败（磁盘空间不足 / SHA-256 校验失败 / 网络错误）回填模型行内联错误并 toast 提示。
 */
export function useLocalModels(): UseLocalModelsResult {
  const { message } = App.useApp();

  const [progressById, setProgressById] = useState<
    Record<string, LocalModelProgressEvent | undefined>
  >({});
  const [errorById, setErrorById] = useState<Record<string, string | undefined>>({});
  const [deletingModelId, setDeletingModelId] = useState<string | null>(null);
  const [cancellingModelId, setCancellingModelId] = useState<string | null>(null);
  const [isReleasingRuntime, setIsReleasingRuntime] = useState(false);

  const {
    data: snapshot,
    error: listError,
    loading: isLoading,
    run: fetchListRun,
    refresh,
    mutate: setSnapshot,
  } = useIpc(IPC_CHANNELS.LOCAL_MODEL_LIST, {
    onError: (err) => {
      const detail = err.message;
      message.error(t`读取端侧模型目录失败: ${detail}`);
    },
  });

  const {
    data: runtimeStatus,
    run: fetchRuntimeStatusRun,
    mutate: setRuntimeStatus,
  } = useIpc(IPC_CHANNELS.LOCAL_MODEL_GET_RUNTIME_STATUS);

  useEffect(() => {
    fetchListRun();
    fetchRuntimeStatusRun();
  }, [fetchListRun, fetchRuntimeStatusRun]);

  useEffect(() => {
    const unbind = subscribeIpc(IPC_CHANNELS.LOCAL_MODEL_EVENT_PROGRESS, (event) => {
      if (event.phase === 'downloading' || event.phase === 'verifying') {
        setProgressById((prev) => ({ ...prev, [event.modelId]: event }));
        return;
      }

      // 终态（completed / cancelled / error）：清掉瞬时进度覆盖并回拉真源快照
      setProgressById((prev) => {
        if (!(event.modelId in prev)) return prev;
        const next = { ...prev };
        delete next[event.modelId];
        return next;
      });
      if (event.phase === 'error') {
        logger.warn('[local-model] Download error event received', {
          modelId: event.modelId,
          source: event.source,
          errorCode: event.errorCode ?? 'UNKNOWN',
        });
        if (event.error) {
          setErrorById((prev) => ({ ...prev, [event.modelId]: event.error }));
        }
      }
      fetchListRun();
      fetchRuntimeStatusRun();
    });

    const unbindRuntime = subscribeIpc(IPC_CHANNELS.LOCAL_MODEL_EVENT_RUNTIME_STATUS, (status) => {
      setRuntimeStatus(status);
    });

    return () => {
      unbind();
      unbindRuntime();
    };
  }, [fetchListRun, fetchRuntimeStatusRun, setRuntimeStatus]);

  // 「UI 有错 ⇒ 渲染日志必有行」：运行态错误经初始快照或粘性推送到达时补记呈现日志
  useEffect(() => {
    if (runtimeStatus?.state === 'error') {
      logger.warn('[local-model] Runtime error state presented', {
        degradedToCpu: runtimeStatus.degradedToCpu,
        hasErrorMessage: Boolean(runtimeStatus.errorMessage),
      });
    }
  }, [runtimeStatus?.state, runtimeStatus?.degradedToCpu, runtimeStatus?.errorMessage]);

  const clearModelError = (modelId: string) => {
    setErrorById((prev) => {
      if (!(modelId in prev)) return prev;
      const next = { ...prev };
      delete next[modelId];
      return next;
    });
  };

  const handleDownload = async (modelId: string) => {
    clearModelError(modelId);
    try {
      const result = await callIpc(IPC_CHANNELS.LOCAL_MODEL_DOWNLOAD, { modelId });
      setSnapshot(result.snapshot);
      message.success(t`端侧模型已下载并校验就绪`);
    } catch (err) {
      if (err instanceof IpcError && err.code === ErrorCode.LOCAL_MODEL_DOWNLOAD_ABORTED) {
        message.info(t`已取消模型下载，下次可断点续传`);
        return;
      }
      const detail = err instanceof Error ? err.message : String(err);
      setErrorById((prev) => ({ ...prev, [modelId]: detail }));
      message.error(detail);
      // 预检类异常（未找到 / 下载中 / 磁盘空间不足）不会推终态进度事件，仍需兜底回拉真源
      if (
        !(
          err instanceof IpcError &&
          err.code !== undefined &&
          TERMINAL_EVENT_ERROR_CODES.has(err.code)
        )
      ) {
        fetchListRun();
      }
    }
  };

  const handleCancel = async (modelId: string) => {
    setCancellingModelId(modelId);
    try {
      await callIpc(IPC_CHANNELS.LOCAL_MODEL_CANCEL, { modelId });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      message.error(t`取消下载失败: ${detail}`);
    } finally {
      setCancellingModelId((prev) => (prev === modelId ? null : prev));
    }
  };

  const handleDelete = async (modelId: string) => {
    clearModelError(modelId);
    setDeletingModelId(modelId);
    try {
      const result = await callIpc(IPC_CHANNELS.LOCAL_MODEL_DELETE, { modelId });
      setSnapshot(result.snapshot);
      fetchRuntimeStatusRun();
      message.success(t`已删除本地模型并释放磁盘空间`);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      setErrorById((prev) => ({ ...prev, [modelId]: detail }));
      message.error(t`删除本地模型失败: ${detail}`);
    } finally {
      setDeletingModelId((prev) => (prev === modelId ? null : prev));
    }
  };

  const handleReleaseRuntime = async () => {
    setIsReleasingRuntime(true);
    try {
      const result = await callIpc(IPC_CHANNELS.LOCAL_MODEL_RELEASE_RUNTIME);
      setRuntimeStatus(result.status);
      message.success(t`已释放端侧模型内存`);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      message.error(t`释放端侧内存失败: ${detail}`);
      fetchRuntimeStatusRun();
    } finally {
      setIsReleasingRuntime(false);
    }
  };

  return {
    snapshot: snapshot ?? null,
    error: listError,
    isLoading,
    progressById,
    errorById,
    deletingModelId,
    cancellingModelId,
    runtimeStatus: runtimeStatus ?? null,
    isReleasingRuntime,
    handleDownload,
    handleCancel,
    handleDelete,
    handleReleaseRuntime,
    refresh,
  };
}
