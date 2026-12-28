import type { DiagnosticCheckItem, SelfCheckReport } from '@app/shared/types/diagnostics';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Button, Popconfirm, Space } from 'antd';
import { Bug, Check, Copy, FolderOpen, Pill, RotateCw, Trash2 } from 'lucide-react';
import { memo } from 'react';
import { HairlineRow } from '@/components/ui/HairlineRow';
import { Icon } from '@/components/ui/Icon';
import { PaperCard } from '@/components/ui/PaperCard';
import { StatusTag } from '@/components/ui/StatusTag';
import { resolveAppInfo } from '@/lib/app-info';
import {
  diagnosticCheckTitle,
  diagnosticStatusLabel,
  EXPECTED_DIAGNOSTIC_CHECK_IDS,
  resolveDiagnosticTone,
} from '../../lib/diagnostic-status';
import {
  SETTINGS_POPUP_CLASS_NAMES,
  SETTINGS_ROW_DESC_CLASS,
  SETTINGS_ROW_LABEL_CLASS,
  SETTINGS_ROW_TITLE_CLASS,
} from '../../lib/surface-style';

// 1. 私有常量

// 2. 可抽离的纯逻辑/子渲染函数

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
  const errorCount = report?.recentErrors.length ?? 0;
  const { license } = resolveAppInfo(
    typeof window === 'undefined' ? undefined : window.__APP_ENV__?.appInfo,
  );

  // ⑤ 逻辑处理函数

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  return (
    <div className="flex flex-col gap-4">
      {/* 区块 1：当前版本与更新入口——检查更新为全组唯一实心主按钮 */}
      <PaperCard flush>
        <HairlineRow first>
          <div className={SETTINGS_ROW_LABEL_CLASS}>
            <span className={SETTINGS_ROW_TITLE_CLASS}>{t`当前版本`}</span>
            <span className={SETTINGS_ROW_DESC_CLASS}>
              {license
                ? t`${license} 开源协议 · 本地优先无账号体系 · 检查最新版本与下载安装`
                : t`本地优先无账号体系 · 检查最新版本与下载安装`}
            </span>
          </div>
          <span className="rounded-chip border border-split px-1.5 py-0.5 font-mono text-xs text-foreground-secondary tabular-nums">
            v{appVersion}
          </span>
          <Button type="primary" size="small" onClick={onOpenUpdaterWindow}>
            {t`检查更新`}
          </Button>
        </HairlineRow>

        <HairlineRow>
          <div className={SETTINGS_ROW_LABEL_CLASS}>
            <span className={SETTINGS_ROW_TITLE_CLASS}>{t`反馈问题`}</span>
            <span className={SETTINGS_ROW_DESC_CLASS}>
              {t`遇到异常可在 GitHub Issues 附带诊断信息反馈，便于定位环境差异`}
            </span>
          </div>
          <Button size="small" icon={<Icon glyph={Bug} size="sm" />} onClick={onOpenIssues}>
            {t`反馈问题`}
          </Button>
        </HairlineRow>
      </PaperCard>

      {/* 区块 2：8 项自检诊断 */}
      <PaperCard flush>
        <HairlineRow first className="flex-wrap">
          <div className={SETTINGS_ROW_LABEL_CLASS}>
            <span className={`${SETTINGS_ROW_TITLE_CLASS} flex items-center gap-1.5`}>
              <Icon glyph={Pill} size="sm" className="text-foreground-muted" />
              {t`8 项自检诊断`}
            </span>
            <span className={SETTINGS_ROW_DESC_CLASS}>
              {t`检查版本、UIA 取词、白名单保护、热键注册、模型连通、系统代理、本地词典与脱敏错误日志（绝不显示明文 Key 或原文）`}
            </span>
          </div>
          <Space size="small" wrap>
            <Button
              size="small"
              icon={<Icon glyph={RotateCw} size="sm" />}
              loading={isRunningSelfCheck}
              data-testid="run-diagnostics-btn"
              onClick={() => onRunSelfCheck(true)}
            >
              {t`运行诊断`}
            </Button>
            <Button
              size="small"
              icon={
                hasCopiedReport ? <Icon glyph={Check} size="sm" /> : <Icon glyph={Copy} size="sm" />
              }
              disabled={!report}
              data-testid="copy-diagnostics-btn"
              onClick={onCopyReport}
            >
              {hasCopiedReport ? t`已复制` : t`复制诊断信息`}
            </Button>
            <Button
              size="small"
              icon={<Icon glyph={FolderOpen} size="sm" />}
              onClick={onOpenLogFolder}
            >
              {t`打开日志目录`}
            </Button>
            <Popconfirm
              classNames={SETTINGS_POPUP_CLASS_NAMES}
              title={t`确认清空诊断日志文件？`}
              description={t`将清空主进程与渲染进程本地日志及历史归档文件，无法撤销。`}
              okText={t`确认清空`}
              cancelText={t`取消`}
              okButtonProps={{ size: 'small', danger: true }}
              cancelButtonProps={{ size: 'small' }}
              onConfirm={onClearLogs}
            >
              {/* 常态弱化为文字态，悬停才显色，避免与主按钮抢注意力 */}
              <Button
                type="text"
                size="small"
                danger
                icon={<Icon glyph={Trash2} size="sm" />}
                loading={isClearingLogs}
              >
                {t`清空日志`}
              </Button>
            </Popconfirm>
          </Space>
        </HairlineRow>

        {items.length === 0 ? (
          <HairlineRow>
            <div data-testid="diagnostics-empty-state" className="flex flex-col gap-2">
              <span className="text-13 text-foreground">
                {t`尚未运行本次自检。点击「运行诊断」即可一次性检测以下 8 项：`}
              </span>
              <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                {EXPECTED_DIAGNOSTIC_CHECK_IDS.map((id, idx) => (
                  <span key={id} className="text-13 text-foreground-secondary tabular-nums">
                    {idx + 1}. {diagnosticCheckTitle(id, id)}
                  </span>
                ))}
              </div>
            </div>
          </HairlineRow>
        ) : (
          <div data-testid="diagnostics-results-list" className="flex flex-col">
            {items.map((item, index) => (
              <HairlineRow key={item.id} first={index === 0} className="items-start">
                <div className="flex flex-1 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={SETTINGS_ROW_TITLE_CLASS}>
                      {diagnosticCheckTitle(item.id, item.label)}
                    </span>
                    <StatusTag tone={resolveDiagnosticTone(item.status)}>
                      {diagnosticStatusLabel(item.status)}
                    </StatusTag>
                  </div>
                  <span data-testid={`diagnostic-item-${item.id}`} className="flex flex-col gap-1">
                    <span className="text-13 font-medium text-foreground">{item.summary}</span>
                    <span className="font-mono text-xs text-foreground-secondary break-all select-text">
                      {item.detail}
                    </span>
                    {item.nextStep && (
                      <span className="text-13 text-primary-text">{item.nextStep}</span>
                    )}
                  </span>
                </div>
              </HairlineRow>
            ))}

            {/* 最近 50 条脱敏错误日志：单框发丝线，不再套灰底凹槽 */}
            <HairlineRow className="items-start">
              <div className="flex flex-1 flex-col gap-1.5">
                <div className="flex items-baseline justify-between gap-2">
                  <span
                    className={SETTINGS_ROW_TITLE_CLASS}
                  >{t`最近错误日志（已脱敏，最多 50 条）`}</span>
                  <span className="font-mono text-xs text-foreground-muted tabular-nums">
                    {errorCount} / 50
                  </span>
                </div>
                <div
                  data-testid="diagnostics-error-logs"
                  className="max-h-48 overflow-y-auto rounded-control border border-split px-3 py-2.5 font-mono text-xs text-foreground-secondary select-text"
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
            </HairlineRow>
          </div>
        )}
      </PaperCard>
    </div>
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
