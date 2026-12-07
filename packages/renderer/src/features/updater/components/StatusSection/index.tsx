import { DownloadOutlined, RedoOutlined, ReloadOutlined } from '@ant-design/icons';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import type { UpdaterSnapshot } from '@shared/types/updater';
import { Alert, Button, Spin } from 'antd';
import type React from 'react';
import { memo } from 'react';
import { StatusTag } from '@/components/ui/StatusTag';
import {
  getStatusDescription,
  getStatusHeader,
  getUpdaterActions,
  showsCompactStatus,
  type UpdaterAction,
  type UpdaterActionHandlers,
  type UpdaterActionIcon,
} from '../../status-mapping';

// 可抽离的逻辑处理函数/组件

/** 动作图标：语义键 → antd 图标（本模块只做映射，语义键由状态映射层给出） */
const ACTION_ICONS: Record<UpdaterActionIcon, React.ReactNode> = {
  refresh: <ReloadOutlined />,
  download: <DownloadOutlined />,
  restart: <RedoOutlined />,
};

/** 只读数值读数：占动作按钮的版式位但不借用 disabled 按钮
 * （antd disabled 色板把读数压到 1.8:1，百分比是状态数据，必须保持正文对比度）
 */
function renderReadOnly(action: UpdaterAction, key: string): React.ReactNode {
  return (
    <span
      key={key}
      className="inline-flex h-7 items-center gap-1.5 rounded-control border border-border-accent bg-background-sunken px-2.5 font-mono text-xs font-medium tabular-nums text-foreground"
    >
      {action.icon && (
        <span aria-hidden="true" className="text-foreground-secondary">
          {ACTION_ICONS[action.icon]}
        </span>
      )}
      {action.label}
    </span>
  );
}

/** 单个动作按钮：loading/disabled/aria-label/mono/icon 均由状态映射层给出
 * 行式排布用小号（h-7 px-2 text-xs，对齐 Motrix）：状态行与按钮必须能同排放下；
 * 空态排布用 middle（h-8）：按钮独立成行后，小号按钮会在放大的结论文案下显得缩颈
 */
function renderAction(action: UpdaterAction, key: string, compact = false): React.ReactNode {
  if (action.readOnly) {
    return renderReadOnly(action, key);
  }

  // 空态里按钮独占一行，标题已经把话说完了：检查中的禁用按钮只是把“正在检查”重复第三遍。
  // 进度感只留一个 spinner，把“像按钮但不是按钮”的东西从版面上拿掉。
  if (compact && action.loading) {
    return <Spin key={key} size="small" />;
  }

  // 尺寸与字重样式收口：compact 真值时继承父级紧凑态，非 compact 按等宽/常规二分
  const sizeClassName = compact
    ? undefined
    : action.mono
      ? 'h-7 px-2 text-xs font-mono tabular-nums'
      : 'h-7 px-2 text-xs';

  return (
    <Button
      key={key}
      size={compact ? 'middle' : 'small'}
      type={action.variant === 'primary' ? 'primary' : 'default'}
      icon={action.icon ? ACTION_ICONS[action.icon] : undefined}
      loading={action.loading}
      disabled={action.disabled}
      aria-busy={action.loading}
      onClick={action.onClick}
      className={sizeClassName}
    >
      {action.label}
    </Button>
  );
}

const _StatusSection = (props: StatusSectionProps) => {
  useLingui();

  // ① 变量声明、解构
  const { snapshot, handlers } = props;

  // ② 组件状态

  // ③ 网络IO / 异步操作

  // ④ 数据转换 / 派生
  const { title, subtitle } = getStatusHeader(snapshot);
  const actions = getUpdaterActions(snapshot, handlers);
  // 语义结论进 Alert 主文案，原始报文降级为描述行（DESIGN §5：错误原文必须可选中复制）
  const errorDescription = getStatusDescription(snapshot);
  const rawError = snapshot.error;
  // 空态：没有进度卡与日志卡时，状态块就是整窗唯一内容（见 showsCompactStatus）
  const compact = showsCompactStatus(snapshot);

  // ⑤ 逻辑处理函数

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  return (
    <section
      aria-label={t`应用更新`}
      aria-live="polite"
      // 空态用 my-auto 吸收剩余高度（内容超高时自动外边距归零，不会把顶部裁掉）；
      // 用 section 自身而不是父级 justify-center：父级在有卡片时仍是自顶向下的流
      className={compact ? 'my-auto flex flex-col items-center' : 'shrink-0'}
    >
      {compact ? (
        <div className="flex flex-col items-center text-center">
          {snapshot.state === 'up-to-date' && (
            <div className="mb-2.5">
              <StatusTag tone="success">{t`检查完成`}</StatusTag>
            </div>
          )}
          <h3 className="m-0 text-balance text-lg leading-tight font-semibold tracking-tight text-foreground">
            {title}
          </h3>
          <p className="m-0 mt-2 max-w-md text-balance text-sm leading-relaxed text-foreground-secondary">
            {subtitle}
          </p>
          <div className="mt-5 flex items-center justify-center gap-2">
            {actions.primary && renderAction(actions.primary, 'primary', true)}
            {actions.secondary && renderAction(actions.secondary, 'secondary', true)}
          </div>
          {/* 检查中只剩一个无字 spinner，补一句预期时长，免得转圈看起来像卡住了 */}
          {snapshot.state === 'checking' && (
            <p className="m-0 mt-3 text-xs text-foreground-secondary">{t`通常几秒内完成`}</p>
          )}
        </div>
      ) : (
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-2">
              <h3 className="m-0 text-base leading-tight font-semibold tracking-tight text-foreground">
                {title}
              </h3>
              {snapshot.state === 'downloaded' && (
                <StatusTag tone="success">{t`校验通过 · 可安装`}</StatusTag>
              )}
            </div>
            <p className="m-0 mt-1 text-xs leading-relaxed text-foreground-secondary">{subtitle}</p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {actions.primary && renderAction(actions.primary, 'primary')}
            {actions.secondary && renderAction(actions.secondary, 'secondary')}
          </div>
        </div>
      )}

      {snapshot.state === 'error' && (
        <>
          <Alert
            className="mt-3"
            type="error"
            showIcon
            title={errorDescription}
            description={
              rawError ? (
                <span className="font-mono text-xs break-all select-text">{rawError}</span>
              ) : undefined
            }
          />
          <p className="m-0 mt-2 text-xs text-foreground-secondary">
            {t`不影响本地词典与翻译功能使用，也可前往开源仓库手动下载。`}
          </p>
        </>
      )}
    </section>
  );
};

// 4. Props 类型定义
export interface StatusSectionProps {
  /** 更新器状态快照（含 currentVersion） */
  snapshot: UpdaterSnapshot;
  /** 动作路由所需的五个处理器 */
  handlers: UpdaterActionHandlers;
}

// 5. 导出与 Memo
export const StatusSection = memo(_StatusSection);
