import type { BackupPreview } from '@app/shared/schemas/backup';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@lingui/core/macro', () => {
  const t = (strings: TemplateStringsArray, ...values: unknown[]) =>
    strings.reduce(
      (acc, chunk, index) => acc + chunk + (index < values.length ? String(values[index]) : ''),
      '',
    );
  return { t };
});

import {
  formatBackupFileName,
  formatExportSummary,
  resolveExportSummary,
  summarizeBackupPreview,
} from '@/features/settings/lib/backup-summary';

const samplePreview: BackupPreview = {
  schemaVersion: 1,
  exportedAt: '2026-12-08T10:00:00.000Z',
  deviceId: 'device-a',
  vocabularyCount: 12,
  termCount: 3,
  personaCount: 2,
  settingCount: 5,
};

describe('备份与迁移卡片的可导出条数摘要（Issue #83 / spec #74 §5）', () => {
  it('导出摘要按生词 / 术语 / 角色顺序拼出完整句式', () => {
    expect(formatExportSummary({ vocabulary: 14, terms: 4, personas: 3 })).toBe(
      '当前可导出：14 条生词、4 条术语、3 个角色及偏好设置',
    );
  });

  it('任一类为 0 时仍保留完整句式，不省略单位与品类', () => {
    expect(formatExportSummary({ vocabulary: 0, terms: 0, personas: 0 })).toBe(
      '当前可导出：0 条生词、0 条术语、0 个角色及偏好设置',
    );
  });

  it('三路计数任一缺失或非法时整块隐藏（返回 null），绝不用 0 冒充空库', () => {
    expect(resolveExportSummary(null)).toBeNull();
    expect(resolveExportSummary(undefined)).toBeNull();
    expect(resolveExportSummary({ vocabulary: 3, terms: Number.NaN, personas: 1 })).toBeNull();
    expect(resolveExportSummary({ vocabulary: 3, terms: -1, personas: 1 })).toBeNull();
    expect(resolveExportSummary({ vocabulary: 3, terms: 1, personas: 2 })).toBe(
      '当前可导出：3 条生词、1 条术语、2 个角色及偏好设置',
    );
  });

  it('导入预览统计映射为四枚胶囊，偏好设置只表达有无而非条数', () => {
    const stats = summarizeBackupPreview(samplePreview);
    expect(stats.map((stat) => stat.label)).toEqual(['生词本', '术语表', '翻译角色', '偏好设置']);
    expect(stats.map((stat) => stat.value)).toEqual(['12 条', '3 条', '2 个', '已包含']);
    expect(stats.map((stat) => stat.testId)).toEqual([
      'import-stat-vocabulary',
      'import-stat-terms',
      'import-stat-personas',
      'import-stat-settings',
    ]);
  });

  it('预览里没有偏好设置时第四枚胶囊降级为「无」', () => {
    const stats = summarizeBackupPreview({ ...samplePreview, settingCount: 0 });
    expect(stats.at(-1)?.value).toBe('无');
  });

  it('文件名胶囊只取路径末段，Windows 与 POSIX 路径都成立', () => {
    expect(formatBackupFileName('C:\\Users\\demo\\snapword-backup.json')).toBe(
      'snapword-backup.json',
    );
    expect(formatBackupFileName('/home/demo/snapword-backup.json')).toBe('snapword-backup.json');
    expect(formatBackupFileName('snapword-backup.json')).toBe('snapword-backup.json');
    expect(formatBackupFileName(undefined)).toBe('');
  });
});
