import { z } from 'zod';

export const backupImportModeSchema = z.enum(['merge', 'overwrite']);
export type BackupImportMode = z.infer<typeof backupImportModeSchema>;

export const importBackupInputSchema = z.object({
  filePath: z.string().min(1, '备份文件路径不能为空'),
  mode: backupImportModeSchema.default('merge'),
});
export type ImportBackupInput = z.infer<typeof importBackupInputSchema>;

export interface BackupPreview {
  schemaVersion: number;
  exportedAt: string;
  deviceId: string;
  vocabularyCount: number;
  termCount: number;
  personaCount: number;
  settingCount: number;
}

export interface SelectBackupResult {
  cancelled: boolean;
  filePath?: string;
  preview?: BackupPreview;
}

export interface ExportBackupResult {
  cancelled: boolean;
  filePath?: string;
  counts?: {
    vocabulary: number;
    terms: number;
    personas: number;
    settings: number;
  };
}

export interface ImportBackupResult {
  mode: BackupImportMode;
  applied: {
    vocabulary: number;
    terms: number;
    personas: number;
    settings: number;
  };
  backupFiles: {
    dbBackupPath?: string;
    configBackupPath?: string;
  };
}
