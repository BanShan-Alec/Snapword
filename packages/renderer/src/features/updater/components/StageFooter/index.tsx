import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import type { UpdaterSnapshot } from '@shared/types/updater';
import { Button } from 'antd';
import { clsx } from 'clsx';
import { Download, Redo2, RotateCw } from 'lucide-react';
import type React from 'react';
import { memo } from 'react';
import { Icon } from '@/components/ui/Icon';
import {
  getUpdaterActions,
  type UpdaterAction,
  type UpdaterActionHandlers,
  type UpdaterActionIcon,
} from '../../status-mapping';

// 私有常量

/** 动作图标：语义键 → antd 图标（本模块只做映射，语义键由状态映射层给出） */
const ACTION_ICONS: Record<UpdaterActionIcon, React.ReactNode> = {
  refresh: <Icon glyph={RotateCw} size="sm" />,
  download: <Icon glyph={Download} size="sm" />,
  restart: <Icon glyph={Redo2} size="sm" />,
};

// 可抽离的逻辑处理函数/组件

/** 只读数值读数：占动作按钮的版式位但不借用 disabled 按钮
 * （antd disabled 色板把读数压到 1.8:1，百分比是状态数据，必须保持正文对比度）
 */
function renderReadOnly(action: UpdaterAction, key: string): React.ReactNode {
  return (
    <span
      key={key}
      className="inline-flex h-7 items-center gap-1.5 rounded-pill border border-border-accent bg-background-sunken px-2.5 font-mono text-xs font-medium tabular-nums text-foreground"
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

/** 单个动作按钮：loading/disabled/aria-label/mono/icon 均由状态映射层给出 */
function renderAction(action: UpdaterAction, key: string): React.ReactNode {
  if (action.readOnly) {
    return renderReadOnly(action, key);
  }

  return (
    <Button
      key={key}
      size="small"
      type={action.variant === 'primary' ? 'primary' : 'default'}
      icon={action.icon ? ACTION_ICONS[action.icon] : undefined}
      loading={action.loading}
      disabled={action.disabled}
      aria-busy={action.loading}
      onClick={action.onClick}
      className={action.mono ? 'h-7 px-2 font-mono text-xs tabular-nums' : 'h-7 px-2 text-xs'}
    >
      {action.label}
    </Button>
  );
}

/**
 * 状态舞台的沉底动作行（DESIGN.md §4.4「各态主/次动作统一沉底右下角」）。
 *
 * 上段结论区（StatusSection + 进度/日志盒）与动作行的垂直分工由父级 `justify-between` 决定：
 * 动作永远贴舞台右下角，只有错误态例外——左侧补一句「不影响什么」的兜底说明，
 * 让用户在选择重试之前先知道功能没有全丢。
 */
const _StageFooter = (props: StageFooterProps) => {
  useLingui();

  // ① 变量声明、解构
  const { snapshot, handlers } = props;

  // ② 组件状态

  // ③ 网络IO / 异步操作

  // ④ 数据转换 / 派生
  const actions = getUpdaterActions(snapshot, handlers);
  const isError = snapshot.state === 'error';

  // ⑤ 逻辑处理函数

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  return (
    <div className={clsx('flex items-end gap-4', isError ? 'justify-between' : 'justify-end')}>
      {isError && (
        <p className="m-0 min-w-0 flex-1 text-xs leading-snug text-foreground-secondary">
          {t`不影响本地词典与翻译功能使用，也可前往开源仓库手动下载。`}
        </p>
      )}
      <div className="flex shrink-0 items-center gap-2">
        {actions.primary && renderAction(actions.primary, 'primary')}
        {actions.secondary && renderAction(actions.secondary, 'secondary')}
      </div>
    </div>
  );
};

// 4. Props 类型定义
export interface StageFooterProps {
  /** 更新器状态快照（含 currentVersion） */
  snapshot: UpdaterSnapshot;
  /** 动作路由所需的五个处理器 */
  handlers: UpdaterActionHandlers;
}

// 5. 导出与 Memo
export const StageFooter = memo(_StageFooter);
