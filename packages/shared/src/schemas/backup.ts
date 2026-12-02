import { z } from 'zod';

export const backupImportModeSchema = z.enum(['merge', 'overwrite']);
export type BackupImportMode = z.infer<typeof backupImportModeSchema>;

export const exportBackupInputSchema = z
  .object({
    includeCredentials: z.boolean().default(false),
    passphrase: z.string().max(128).optional(),
  })
  .refine((data) => !data.includeCredentials || Boolean(data.passphrase?.trim()), {
    message: '包含敏感凭据时必须设置迁移口令',
    path: ['passphrase'],
  });
export type ExportBackupInput = z.infer<typeof exportBackupInputSchema>;

export const importBackupInputSchema = z.object({
  filePath: z.string().min(1, '备份文件路径不能为空'),
  mode: backupImportModeSchema.default('merge'),
  passphrase: z.string().max(128).optional(),
  skipCredentials: z.boolean().default(false),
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
  hasEncryptedCredentials: boolean;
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
    includesCredentials: boolean;
  };
}

export interface ImportBackupResult {
  mode: BackupImportMode;
  applied: {
    vocabulary: number;
    terms: number;
    personas: number;
    settings: number;
    credentialsRestored: boolean;
  };
  backupFiles: {
    dbBackupPath?: string;
    configBackupPath?: string;
  };
}
