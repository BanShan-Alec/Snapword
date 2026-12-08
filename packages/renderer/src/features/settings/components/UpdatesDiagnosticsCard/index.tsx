import {
  CheckOutlined,
  CloudDownloadOutlined,
  CopyOutlined,
  DeleteOutlined,
  FolderOpenOutlined,
  GithubOutlined,
  MedicineBoxOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import { APP_INFO } from '@app/shared/constants/app-info';
import type {
  DiagnosticCheckId,
  DiagnosticCheckItem,
  DiagnosticCheckStatus,
  SelfCheckReport,
} from '@app/shared/types/diagnostics';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Button, Divider, Popconfirm, Space } from 'antd';
import { memo } from 'react';
import { AppCard } from '@/components/ui/AppCard';
import { CardTitle } from '@/components/ui/CardTitle';
import { StatusTag } from '@/components/ui/StatusTag';

// 1. 私有常量
const POPUP_CLASS_NAMES = { root: 'no-drag' } as const;

const STATUS_TO_TONE: Readonly<
  Record<DiagnosticCheckStatus, 'success' | 'warning' | 'danger' | 'info'>
> = {
  pass: 'success',
  warn: 'warning',
  fail: 'danger',
  unknown: 'info',
};

const EXPECTED_CHECK_IDS: readonly DiagnosticCheckId[] = [
  'version',
  'uia',
  'whitelist',
  'hotkey',
  'api',
  'proxy',
  'storage',
  'logs',
];

// 2. 可抽离的纯逻辑/子渲染函数
function renderStatusLabel(status: DiagnosticCheckStatus): string {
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

function renderCheckTitle(id: DiagnosticCheckId, fallback: string): string {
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

// 3. 组件本体
const _UpdatesDiagnosticsCard = (props: UpdatesDiagnosticsCardProps) => {
  useLingui();

  // ① 变量声明、解构
  const {
    appVersion,
    report,
    isRunningSelfCheck,
    isClearingLogs,
    hasCopiedReport,
    onRunSelfCheck,
    onClearLogs,
    onOpenLogFolder,
    onOpenUpdaterWindow,
    onOpenIssues,
    onCopyReport,
  } = props;

  // ② 组件状态

  // ③ 网络IO

  // ④ 数据转换 / 派生
  const items: DiagnosticCheckItem[] = report?.items ?? [];

  // ⑤ 逻辑处理函数

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  return (
    <section
      id="settings-section-diagnostics"
      data-settings-section="diagnostics"
      aria-labelledby="settings-heading-diagnostics"
      className="scroll-mt-4"
    >
      <AppCard
        title={
          <div id="settings-heading-diagnostics">
            <CardTitle
              icon={<CloudDownloadOutlined />}
              title={t`软件更新与自检诊断`}
              subtitle={t`查看应用版本、唤起更新窗口，并执行 8 项环境与接口自检`}
            />
          </div>
        }
      >
        <div className="flex flex-col gap-4 text-xs">
          {/* 区块 1：当前版本与更新窗口 */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-control bg-background-sunken p-3">
            <div className="flex-1 min-w-48">
              <div className="flex items-baseline gap-2 flex-wrap">
                <span className="text-13 font-semibold text-foreground">{APP_INFO.name}</span>
                <span className="rounded-chip border border-border-accent bg-canvas px-1.5 py-0.5 font-mono text-xs text-foreground-secondary tabular-nums">
                  v{appVersion}
                </span>
              </div>
              <span className="mt-1 block max-w-prose text-xs text-foreground-secondary">
                {t`${APP_INFO.license} 开源协议 · 本地优先无账号体系 · 检查最新版本与下载安装`}
              </span>
            </div>
            <Space size="small" wrap>
              <Button size="small" icon={<GithubOutlined />} onClick={onOpenIssues}>
                {t`反馈问题`}
              </Button>
              <Button size="small" onClick={onOpenUpdaterWindow}>
                {t`检查更新`}
              </Button>
            </Space>
          </div>

          <Divider className="my-0" />

          {/* 区块 2：8 项自检诊断 */}
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                  <MedicineBoxOutlined className="text-primary" />
                  <span>{t`8 项自检诊断`}</span>
                </span>
                <span className="mt-0.5 block text-xs text-foreground-secondary">
                  {t`检查版本、UIA 取词、白名单保护、热键注册、模型连通、系统代理、本地词典与脱敏错误日志（绝不显示明文 Key 或原文）`}
                </span>
              </div>

              <Space size="small" wrap>
                <Button
                  type="primary"
                  size="small"
                  icon={<ReloadOutlined />}
                  loading={isRunningSelfCheck}
                  data-testid="run-diagnostics-btn"
                  onClick={() => onRunSelfCheck(true)}
                >
                  {t`运行诊断`}
                </Button>
                <Button
                  size="small"
                  icon={hasCopiedReport ? <CheckOutlined /> : <CopyOutlined />}
                  disabled={!report}
                  data-testid="copy-diagnostics-btn"
                  onClick={onCopyReport}
                >
                  {hasCopiedReport ? t`已复制` : t`复制诊断信息`}
                </Button>
                <Button size="small" icon={<FolderOpenOutlined />} onClick={onOpenLogFolder}>
                  {t`打开日志目录`}
                </Button>
                <Popconfirm
                  classNames={POPUP_CLASS_NAMES}
                  title={t`确认清空诊断日志文件？`}
                  description={t`将清空主进程与渲染进程本地日志及历史归档文件，无法撤销。`}
                  okText={t`确认清空`}
                  cancelText={t`取消`}
                  okButtonProps={{ size: 'small', danger: true }}
                  cancelButtonProps={{ size: 'small' }}
                  onConfirm={onClearLogs}
                >
                  <Button size="small" danger icon={<DeleteOutlined />} loading={isClearingLogs}>
                    {t`清空日志`}
                  </Button>
                </Popconfirm>
              </Space>
            </div>

            {items.length === 0 ? (
              <div
                data-testid="diagnostics-empty-state"
                className="flex flex-col gap-2 rounded-control border border-dashed border-border bg-background-sunken/60 p-3.5 text-xs text-foreground-secondary"
              >
                <span className="font-medium text-foreground">
                  {t`尚未运行本次自检。点击右上角「运行诊断」即可一次性检测以下 8 项：`}
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-foreground-secondary">
                  {EXPECTED_CHECK_IDS.map((id, idx) => (
                    <span key={id} className="tabular-nums">
                      {idx + 1}. {renderCheckTitle(id, id)}
                    </span>
                  ))}
                </div>
              </div>
            ) : (
              <div data-testid="diagnostics-results-list" className="flex flex-col gap-2">
                {items.map((item) => (
                  <div
                    key={item.id}
                    data-testid={`diagnostic-item-${item.id}`}
                    className="flex flex-col gap-1 rounded-control border border-split bg-background-sunken p-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-13 font-semibold text-foreground">
                        {renderCheckTitle(item.id, item.label)}
                      </span>
                      <StatusTag tone={STATUS_TO_TONE[item.status]}>
                        {renderStatusLabel(item.status)}
                      </StatusTag>
                    </div>
                    <span className="text-xs font-medium text-foreground">{item.summary}</span>
                    <span className="font-mono text-xs text-foreground-secondary break-all select-text">
                      {item.detail}
                    </span>
                    {item.nextStep && (
                      <span className="text-xs text-primary-text">{item.nextStep}</span>
                    )}
                  </div>
                ))}

                {/* 最近 50 条脱敏错误日志凹槽框 */}
                <div className="flex flex-col gap-1.5 pt-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-13 font-semibold text-foreground">
                      {t`最近错误日志（已脱敏，最多 50 条）`}
                    </span>
                    <span className="font-mono text-xs text-foreground-muted tabular-nums">
                      {report ? `${report.recentErrors.length} / 50` : '0 / 50'}
                    </span>
                  </div>
                  <div
                    data-testid="diagnostics-error-logs"
                    className="max-h-48 overflow-y-auto rounded-card border border-split bg-background-sunken p-3 font-mono text-xs text-foreground-secondary select-text"
                  >
                    {report && report.recentErrors.length > 0 ? (
                      <div className="flex flex-col gap-1">
                        {report.recentErrors.map((line, index) => (
                          <div key={`${index}-${line.slice(0, 24)}`} className="break-all">
                            {line}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <span>{t`当前日志文件中未记录错误行。`}</span>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </AppCard>
    </section>
  );
};

// 4. Props 类型定义
export interface UpdatesDiagnosticsCardProps {
  appVersion: string;
  report: SelfCheckReport | null;
  isRunningSelfCheck: boolean;
  isClearingLogs: boolean;
  hasCopiedReport: boolean;
  onRunSelfCheck: (testConnection?: boolean) => void;
  onClearLogs: () => void;
  onOpenLogFolder: () => void;
  onOpenUpdaterWindow: () => void;
  onOpenIssues: () => void;
  onCopyReport: () => void;
}

// 5. 导出与 Memo
export const UpdatesDiagnosticsCard = memo(_UpdatesDiagnosticsCard);
