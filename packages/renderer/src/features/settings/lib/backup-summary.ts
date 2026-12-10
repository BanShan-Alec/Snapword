import { t } from '@lingui/core/macro';
import type { BackupPreview } from '@shared/schemas/backup';

/** 当前可导出条数的三路来源：生词本 / 术语表 / 翻译角色 */
export interface BackupExportCounts {
  vocabulary: number;
  terms: number;
  personas: number;
}

/** 导入预览里的一枚统计胶囊 */
export interface BackupPreviewStat {
  label: string;
  value: string;
  /** e2e / 单测定位用稳定后缀，完整写法 `import-stat-<key>` */
  testId: string;
}

/**
 * 判定三路计数是否可用于展示：任一缺失或非法即整块隐藏，
 * 避免用 0 冒充「空库」误导用户。
 */
function isUsableCount(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/**
 * 拼出导出卡顶部的「当前可导出」动态摘要；任一路计数不可用时返回 null。
 */
export function resolveExportSummary(counts: BackupExportCounts | null | undefined): string | null {
  if (!counts) return null;
  const { vocabulary, terms, personas } = counts;
  if (!isUsableCount(vocabulary) || !isUsableCount(terms) || !isUsableCount(personas)) {
    return null;
  }
  return formatExportSummary(counts);
}

/**
 * 导出摘要固定句式：生词 → 术语 → 角色与偏好，单位各不相同，便于一眼对账。
 */
export function formatExportSummary(counts: BackupExportCounts): string {
  const { vocabulary, terms, personas } = counts;
  return t`当前可导出：${vocabulary} 条生词、${terms} 条术语、${personas} 个角色及偏好设置`;
}

/**
 * 备份预览四枚统计胶囊：偏好设置只表达「有无」，不暴露内部键值条数。
 */
export function summarizeBackupPreview(preview: BackupPreview): BackupPreviewStat[] {
  return [
    { label: t`生词本`, value: t`${preview.vocabularyCount} 条`, testId: 'import-stat-vocabulary' },
    { label: t`术语表`, value: t`${preview.termCount} 条`, testId: 'import-stat-terms' },
    { label: t`翻译角色`, value: t`${preview.personaCount} 个`, testId: 'import-stat-personas' },
    {
      label: t`偏好设置`,
      value: preview.settingCount > 0 ? t`已包含` : t`无`,
      testId: 'import-stat-settings',
    },
  ];
}

/**
 * 文件名胶囊只取路径末段：Windows 反斜杠与 POSIX 斜杠都要切干净，
 * 避免把用户目录路径铺进弹窗。
 */
export function formatBackupFileName(filePath?: string | null): string {
  if (!filePath) return '';
  const segments = filePath.split(/[\\/]/u);
  return segments.at(-1) ?? '';
}
