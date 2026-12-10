import { t } from '@lingui/core/macro';
import type { DiagnosticCheckId, DiagnosticCheckStatus } from '@shared/types/diagnostics';
import type { StatusTone } from '@/components/ui/StatusTag/tone';

/**
 * 自检胶囊语气：直接取 `StatusTag` 的 `StatusTone` 子集（不重定义一套字面量），
 * 自检没有「中性」档，`unknown` 归入 info。
 */
export type DiagnosticTone = Exclude<StatusTone, 'neutral'>;

/**
 * 8 项自检的固定 id 与顺序：既是空态预告清单，也是与主进程报告对齐的契约。
 */
export const EXPECTED_DIAGNOSTIC_CHECK_IDS: readonly DiagnosticCheckId[] = [
  'version',
  'uia',
  'whitelist',
  'hotkey',
  'api',
  'proxy',
  'storage',
  'logs',
];

const STATUS_TO_TONE: Readonly<Record<DiagnosticCheckStatus, DiagnosticTone>> = {
  pass: 'success',
  warn: 'warning',
  fail: 'danger',
  unknown: 'info',
};

/**
 * 通过 / 留意 / 异常 / 未知 → 状态胶囊语气。
 */
export function resolveDiagnosticTone(status: DiagnosticCheckStatus): DiagnosticTone {
  return STATUS_TO_TONE[status];
}

/**
 * 状态胶囊文案（全中文，与纸面文案同语域）。
 */
export function diagnosticStatusLabel(status: DiagnosticCheckStatus): string {
  switch (status) {
    case 'pass':
      return t`正常`;
    case 'warn':
      return t`留意`;
    case 'fail':
      return t`异常`;
    case 'unknown':
      return t`未知`;
  }
}

/**
 * 检查项标题以 id 为准（主进程 label 仅作兜底），保证空态与结果态同一套文案。
 */
export function diagnosticCheckTitle(id: DiagnosticCheckId, fallback: string): string {
  switch (id) {
    case 'version':
      return t`版本与运行时`;
    case 'uia':
      return t`UIA 取词与钩子`;
    case 'whitelist':
      return t`取词范围与隐私保护`;
    case 'hotkey':
      return t`全局划词热键`;
    case 'api':
      return t`模型接口连通性`;
    case 'proxy':
      return t`系统网络代理`;
    case 'storage':
      return t`本地词典与数据存储`;
    case 'logs':
      return t`错误日志（最近 50 条）`;
    default:
      return fallback;
  }
}
