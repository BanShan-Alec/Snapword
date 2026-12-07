export interface ActionResult {
  success: boolean;
  message: string;
}

export interface OpenLogFolderResult {
  success: boolean;
  path: string;
}

export type DiagnosticCheckStatus = 'pass' | 'warn' | 'fail' | 'unknown';

export type DiagnosticCheckId =
  | 'version'
  | 'uia'
  | 'whitelist'
  | 'hotkey'
  | 'api'
  | 'proxy'
  | 'storage'
  | 'logs';

export interface DiagnosticCheckItem {
  id: DiagnosticCheckId;
  label: string;
  status: DiagnosticCheckStatus;
  summary: string;
  detail: string;
  nextStep?: string;
}

export interface SelfCheckReport {
  checkedAt: string;
  appVersion: string;
  platform: string;
  arch: string;
  electronVersion: string;
  nodeVersion: string;
  chromeVersion: string;
  serviceVersion: string;
  addonVersion: string;
  items: DiagnosticCheckItem[];
  recentErrors: string[];
  logDirectory: string;
}

export interface ClearLogsResult {
  success: boolean;
  clearedFiles: number;
}
