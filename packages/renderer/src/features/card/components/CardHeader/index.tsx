import { DEFAULT_PERSONA_NAME } from '@app/shared/constants/preferences';
import type { CardInputSource } from '@app/shared/types/card';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Button, Tooltip } from 'antd';
import { GripVertical, Maximize2, Pin, X } from 'lucide-react';
import type React from 'react';
import { memo } from 'react';
import { Icon } from '@/components/ui/Icon';
import { StatusTag } from '@/components/ui/StatusTag';

const TOOLTIP_NO_DRAG_CLASSNAMES = { root: 'no-drag' } as const;

const _CardHeader = (props: CardHeaderProps) => {
  useLingui();

  // ① 变量声明、解构
  const {
    mode,
    personaName = DEFAULT_PERSONA_NAME,
    isPinned,
    inputSource,
    onTogglePin,
    onClose,
    onOpenInHome,
  } = props;

  // ④ 数据转换 / 派生
  // 图钉语义已从「防误关」升级为「窗口置顶」：直接控制 win.setAlwaysOnTop（spec #93 §4）
  const pinLabel = isPinned ? t`取消置顶` : t`置顶卡片`;
  const pinTooltip = isPinned ? t`取消置顶` : t`置顶卡片（切到其他窗口仍保持最前）`;

  // ⑤ 逻辑处理函数
  const handleHeaderDoubleClick = (event: React.MouseEvent<HTMLElement>) => {
    const target = event.target as HTMLElement | null;
    if (target?.closest('button, [role="button"], .no-drag')) {
      return;
    }
    onOpenInHome();
  };

  // ⑦ 组件渲染
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: header double-click opens translation in home window without nesting buttons
    <header
      onDoubleClick={handleHeaderDoubleClick}
      className="drag-region flex h-9.5 w-full shrink-0 items-center justify-between gap-1.5 border-b border-split bg-shell px-2.5 select-none"
    >
      {/* 左侧可拖拽握把 + 模式标识 + 只读翻译角色徽标 */}
      <div className="flex min-w-0 items-center gap-1.5 cursor-move">
        <Icon
          glyph={GripVertical}
          size="sm"
          className="shrink-0 text-xs text-foreground-muted"
          aria-hidden="true"
        />
        <StatusTag tone={mode === 'word' ? 'info' : 'success'}>
          {mode === 'word' ? t`词典` : t`翻译`}
        </StatusTag>
        {inputSource === 'clipboard' && <StatusTag tone="neutral">{t`剪贴板`}</StatusTag>}
        <Tooltip
          title={t`当前翻译角色（点击底部「重译」可切换）`}
          classNames={TOOLTIP_NO_DRAG_CLASSNAMES}
        >
          <output
            data-testid="card-persona-badge"
            aria-label={t`当前翻译角色：${personaName}`}
            className="no-drag inline-flex max-w-32 cursor-default items-center rounded-control bg-background-sunken px-2 py-0.5 text-xs font-medium text-foreground-secondary"
          >
            <span className="truncate">{personaName}</span>
          </output>
        </Tooltip>
      </div>

      {/* 右侧三枚静默图标：窗口置顶 / 在主窗口打开 / 关闭（无边框浮层严禁响应拖拽） */}
      <div className="no-drag flex shrink-0 items-center gap-0.5">
        <Tooltip title={pinTooltip} classNames={TOOLTIP_NO_DRAG_CLASSNAMES}>
          <Button
            type="text"
            size="small"
            aria-label={pinLabel}
            aria-pressed={isPinned}
            icon={
              isPinned ? (
                <Icon glyph={Pin} size="sm" fill="currentColor" className="text-primary" />
              ) : (
                <Icon glyph={Pin} size="sm" />
              )
            }
            onClick={onTogglePin}
            className={`no-drag flex h-6.5 w-6.5 items-center justify-center p-0 ${
              isPinned ? 'bg-background-hover' : ''
            }`}
          />
        </Tooltip>

        <Tooltip title={t`在主窗口打开`} classNames={TOOLTIP_NO_DRAG_CLASSNAMES}>
          <Button
            type="text"
            size="small"
            aria-label={t`在主窗口打开`}
            icon={<Icon glyph={Maximize2} size="sm" />}
            onClick={onOpenInHome}
            className="no-drag flex h-6.5 w-6.5 items-center justify-center p-0"
          />
        </Tooltip>

        <Tooltip title={t`关闭卡片`} classNames={TOOLTIP_NO_DRAG_CLASSNAMES}>
          <Button
            type="text"
            size="small"
            aria-label={t`关闭卡片`}
            icon={<Icon glyph={X} size="sm" className="text-xs" />}
            onClick={onClose}
            className="no-drag flex h-6.5 w-6.5 items-center justify-center p-0 hover:text-danger"
          />
        </Tooltip>
      </div>
    </header>
  );
};

export interface CardHeaderProps {
  mode: 'word' | 'sentence';
  personaName?: string;
  isPinned: boolean;
  /** 内容来源：剪贴板兜底命中时展示中性「剪贴板」徽标（spec #93 §1） */
  inputSource?: CardInputSource;
  onTogglePin: () => void;
  onClose: () => void;
  onOpenInHome: () => void;
}

export const CardHeader = memo(_CardHeader);
