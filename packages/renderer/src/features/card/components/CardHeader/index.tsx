import {
  CloseOutlined,
  HolderOutlined,
  PushpinFilled,
  PushpinOutlined,
  WindowsOutlined,
} from '@ant-design/icons';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Button, Tooltip } from 'antd';
import type React from 'react';
import { StatusTag } from '@/components/ui/StatusTag';

export interface CardHeaderProps {
  mode: 'word' | 'sentence';
  isPinned: boolean;
  onTogglePin: () => void;
  onClose: () => void;
  onOpenInHome: () => void;
}

export const CardHeader: React.FC<CardHeaderProps> = ({
  mode,
  isPinned,
  onTogglePin,
  onClose,
  onOpenInHome,
}) => {
  useLingui();

  const handleHeaderDoubleClick = (event: React.MouseEvent<HTMLElement>) => {
    const target = event.target as HTMLElement | null;
    if (target?.closest('button, [role="button"], .no-drag')) {
      return;
    }
    onOpenInHome();
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: header double-click opens translation in home window without nesting buttons
    <header
      onDoubleClick={handleHeaderDoubleClick}
      className="flex h-8 shrink-0 w-full items-center justify-between border-b border-border/60 bg-background-sunken px-3 select-none [app-region:drag] [-webkit-app-region:drag]"
    >
      {/* 左侧可拖拽区域与模式徽标 */}
      <div className="flex items-center gap-2 cursor-move">
        <HolderOutlined className="text-xs text-foreground-muted" />
        <StatusTag tone={mode === 'word' ? 'info' : 'success'}>
          {mode === 'word' ? t`词典` : t`翻译`}
        </StatusTag>
      </div>

      {/* 右侧三个静默图标：防误关 / 在主窗口打开 / 关闭（严禁响应拖拽） */}
      <div className="no-drag flex items-center gap-0.5 [-webkit-app-region:no-drag] [app-region:no-drag]">
        <Tooltip
          title={
            isPinned ? t`取消防误关` : t`只防止点击外部关闭；切换应用仍会关闭，新划词会替换内容`
          }
        >
          <Button
            type="text"
            size="small"
            aria-label={t`防误关`}
            icon={isPinned ? <PushpinFilled className="text-primary" /> : <PushpinOutlined />}
            onClick={onTogglePin}
            className="flex h-7 w-7 items-center justify-center p-0"
          />
        </Tooltip>

        <Tooltip title={t`在主窗口打开`}>
          <Button
            type="text"
            size="small"
            aria-label={t`在主窗口打开`}
            icon={<WindowsOutlined />}
            onClick={onOpenInHome}
            className="flex h-7 w-7 items-center justify-center p-0"
          />
        </Tooltip>

        <Tooltip title={t`关闭卡片`}>
          <Button
            type="text"
            size="small"
            aria-label={t`关闭卡片`}
            icon={<CloseOutlined className="text-xs" />}
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center p-0 hover:text-danger"
          />
        </Tooltip>
      </div>
    </header>
  );
};
