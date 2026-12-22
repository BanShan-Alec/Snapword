import { LOCAL_LLM_PROVIDER_ID } from '@shared/constants/model-presets';
import type { AppConfig } from '@shared/schemas/config';
import type { LocalModelProgressEvent } from '@shared/schemas/local-model';
import type {
  LocalLlmRuntimeBackend,
  LocalLlmRuntimeState,
  LocalLlmRuntimeStatus,
  LocalModelCatalogItem,
  LocalModelDownloadProgress,
  LocalModelInstallStatus,
} from '@shared/types/local-model';
import type { StatusTone } from '@/components/ui/StatusTag/tone';

/**
 * 端侧模型管理卡片纯格式化与派生工具（零 React / 零 IPC）。
 */

export function formatModelBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatDownloadSpeed(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return '0 KB/s';
  if (bytesPerSecond < 1024 * 1024) {
    return `${(bytesPerSecond / 1024).toFixed(1)} KB/s`;
  }
  if (bytesPerSecond < 1024 * 1024 * 1024) {
    return `${(bytesPerSecond / (1024 * 1024)).toFixed(2)} MB/s`;
  }
  return `${(bytesPerSecond / (1024 * 1024 * 1024)).toFixed(2)} GB/s`;
}

/** 判断指定端侧模型是否已是当前默认主翻译模型（且语境决策跟随主翻译模型） */
export function isLocalModelAssignedAsDefault(
  appConfig: AppConfig | null,
  modelId: string,
): boolean {
  return (
    appConfig?.primaryModel?.providerId === LOCAL_LLM_PROVIDER_ID &&
    appConfig.primaryModel.modelId === modelId &&
    appConfig.judgeModel === null
  );
}

/** 判断指定端侧模型是否正在担任主翻译模型（含语境另指派场景） */
export function isLocalModelPrimary(appConfig: AppConfig | null, modelId: string): boolean {
  return (
    appConfig?.primaryModel?.providerId === LOCAL_LLM_PROVIDER_ID &&
    appConfig.primaryModel.modelId === modelId
  );
}

export interface LocalModelRowView {
  status: LocalModelInstallStatus;
  progress: LocalModelDownloadProgress | null;
}

/**
 * 合并目录快照条目与实时进度推送：
 * - 正在下载 / 校验事件覆盖快照态以提供丝滑百分比；
 * - 终态（completed / cancelled / error）交回最新快照或清理在途条，避免陈旧事件锁死按钮。
 */
export function resolveModelRowView(
  item: LocalModelCatalogItem,
  liveEvent?: LocalModelProgressEvent,
): LocalModelRowView {
  if (liveEvent) {
    if (liveEvent.phase === 'downloading') {
      return {
        status: 'downloading',
        progress: {
          phase: 'downloading',
          source: liveEvent.source,
          percent: Math.min(100, Math.max(0, liveEvent.percent)),
          transferredBytes: liveEvent.transferredBytes,
          totalBytes: liveEvent.totalBytes,
          bytesPerSecond: liveEvent.bytesPerSecond,
        },
      };
    }
    if (liveEvent.phase === 'verifying') {
      return {
        status: 'verifying',
        progress: {
          phase: 'verifying',
          source: liveEvent.source,
          percent: 100,
          transferredBytes: liveEvent.transferredBytes,
          totalBytes: liveEvent.totalBytes,
          bytesPerSecond: 0,
        },
      };
    }
  }
  return {
    status: item.status,
    progress: item.progress,
  };
}

export interface LocalRuntimeStateMeta {
  state: LocalLlmRuntimeState;
  tone: StatusTone;
  dot: boolean;
}

/**
 * 将端侧引擎运行时状态映射为统一视觉语义（与 StatusTag 五档对齐，不含文案以保持零 i18n 耦合）。
 */
export function resolveRuntimeStateMeta(
  runtimeStatus: LocalLlmRuntimeStatus | null | undefined,
  installedCount: number,
): LocalRuntimeStateMeta {
  const state: LocalLlmRuntimeState =
    runtimeStatus?.state ?? (installedCount > 0 ? 'stopped' : 'uninstalled');

  switch (state) {
    case 'ready':
      return { state, tone: 'success', dot: true };
    case 'starting':
    case 'switching':
      return { state, tone: 'warning', dot: true };
    case 'error':
      return { state, tone: 'danger', dot: true };
    case 'stopped':
      return { state, tone: 'neutral', dot: true };
    default:
      return { state: 'uninstalled', tone: 'neutral', dot: false };
  }
}

/** 判定当前运行态下「立即释放内存 / 重置引擎」按钮是否可用（活跃态或异常态均可点击复位） */
export function canReleaseLocalRuntime(
  runtimeStatus: LocalLlmRuntimeStatus | null | undefined,
): boolean {
  const state = runtimeStatus?.state;
  return state === 'ready' || state === 'starting' || state === 'switching' || state === 'error';
}

/** 格式化硬件加速后端展示标签（Vulkan GPU / Metal GPU / CPU / Mock） */
export function formatRuntimeBackendTag(
  backend: LocalLlmRuntimeBackend | null | undefined,
): string | null {
  switch (backend) {
    case 'vulkan':
      return 'Vulkan GPU';
    case 'metal':
      return 'Metal GPU';
    case 'cpu':
      return 'CPU';
    case 'mock':
      return 'Mock';
    default:
      return null;
  }
}
