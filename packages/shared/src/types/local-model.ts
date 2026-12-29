import type { LocalModelTier } from '../constants/local-models';
import type { ModelCapability } from '../constants/model-presets';
import type { AppConfig } from '../schemas/config';
import type { LocalModelDownloadPhase, LocalModelDownloadSource } from '../schemas/local-model';

export type LocalModelInstallStatus = 'not_installed' | 'downloading' | 'verifying' | 'installed';

export interface LocalModelDownloadProgress {
  phase: LocalModelDownloadPhase;
  source?: LocalModelDownloadSource;
  percent: number;
  transferredBytes: number;
  totalBytes: number;
  bytesPerSecond: number;
}

export interface LocalModelCatalogItem {
  id: string;
  displayName: string;
  tier: LocalModelTier;
  quantization: string;
  capabilities: readonly ModelCapability[];
  sizeBytes: number;
  recommendedHardware: string;
  sha256: string;
  fileName: string;
  status: LocalModelInstallStatus;
  installedSizeBytes: number | null;
  installedAt: number | null;
  partialBytes: number;
  progress: LocalModelDownloadProgress | null;
}

export interface LocalModelCatalogSnapshot {
  models: LocalModelCatalogItem[];
  totalInstalledBytes: number;
  modelsDir: string;
}

export interface LocalModelDownloadResult {
  modelId: string;
  filePath: string;
  sizeBytes: number;
  sha256: string;
  source: LocalModelDownloadSource;
  resumed: boolean;
  snapshot: LocalModelCatalogSnapshot;
}

export interface LocalModelCancelResult {
  modelId: string;
  cancelled: boolean;
}

export interface LocalModelDeleteResult {
  modelId: string;
  deleted: boolean;
  snapshot: LocalModelCatalogSnapshot;
  config: AppConfig;
}

/** 端侧推理引擎统一运行时状态（#110） */
export type LocalLlmRuntimeState =
  | 'uninstalled'
  | 'stopped'
  | 'starting'
  | 'ready'
  | 'switching'
  | 'error';

/** 端侧推理引擎当前硬件加速后端标识（#110） */
export type LocalLlmRuntimeBackend = 'vulkan' | 'metal' | 'cpu' | 'mock' | null;

/** 端侧推理引擎运行时状态快照（主进程向渲染层双窗口推送与查询单一契约） */
export interface LocalLlmRuntimeStatus {
  state: LocalLlmRuntimeState;
  activeModelId: string | null;
  backend: LocalLlmRuntimeBackend;
  degradedToCpu: boolean;
  errorMessage: string | null;
}

/** 手动释放端侧内存与子进程结果 */
export interface LocalLlmReleaseRuntimeResult {
  released: boolean;
  status: LocalLlmRuntimeStatus;
}
