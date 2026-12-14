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
