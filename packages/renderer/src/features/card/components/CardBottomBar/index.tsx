import {
  CheckOutlined,
  CopyOutlined,
  EditOutlined,
  ExpandOutlined,
  PauseCircleOutlined,
  RedoOutlined,
  StarFilled,
  StarOutlined,
} from '@ant-design/icons';
import { Button, Popover, Tooltip } from 'antd';
import type React from 'react';
import { useState } from 'react';
import { CardEditBubble } from '../CardEditBubble';

export interface CardBottomBarProps {
  mode: 'word' | 'sentence';
  contentToCopy: string;
  isLoading: boolean;
  isStopped: boolean;
  isFavorite: boolean;
  isOverflowing?: boolean;
  initialText?: string;
  onStop: () => void;
  onRetry: () => void;
  onToggleFavorite: () => void;
  onUpdateFavorite?: () => void;
  onOpenInHome: () => void;
  onRetranslate?: (text: string) => void;
}

export const CardBottomBar: React.FC<CardBottomBarProps> = ({
  mode,
  contentToCopy,
  isLoading,
  isStopped,
  isFavorite,
  isOverflowing = false,
  initialText = '',
  onStop,
  onRetry,
  onToggleFavorite,
  onUpdateFavorite,
  onOpenInHome,
  onRetranslate,
}) => {
  const [copied, setCopied] = useState(false);
  const [duplicatePromptOpen, setDuplicatePromptOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);

  const handleCopy = async () => {
    if (!contentToCopy) return;
    try {
      if (window.api?.card?.copyText) {
        await window.api.card.copyText(contentToCopy);
      } else {
        await navigator.clipboard.writeText(contentToCopy);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      try {
        await navigator.clipboard.writeText(contentToCopy);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      } catch {
        // ignore
      }
    }
  };

  return (
    <footer className="relative flex h-[34px] shrink-0 w-full items-center justify-between border-t border-border bg-background-elevated/90 px-3 select-none">
      {/* 改词气泡：从底栏上方按需弹出 */}
      {editOpen && (
        <CardEditBubble
          initialValue={initialText}
          onClose={() => setEditOpen(false)}
          onSubmit={(text) => onRetranslate?.(text)}
        />
      )}

      {/* 左侧：流式中显示停止，已停止显示重试（瞬态控件，不计入常驻动作） */}
      <div className="flex items-center">
        {isLoading && (
          <Button
            type="text"
            size="small"
            danger
            icon={<PauseCircleOutlined />}
            onClick={onStop}
            className="h-6 text-xs font-medium"
          >
            停止
          </Button>
        )}
        {isStopped && (
          <Button
            type="text"
            size="small"
            icon={<RedoOutlined />}
            onClick={onRetry}
            className="h-6 text-xs font-medium text-primary"
          >
            已停止 · 重试
          </Button>
        )}
      </div>

      {/* 右侧常驻动作 ≤ 4：改词、复制、收藏（仅单词）、在主窗口展开 */}
      <div className="flex items-center gap-1 ml-auto">
        <Tooltip title="改词：改词或改句后原地重译">
          <Button
            type="text"
            size="small"
            icon={<EditOutlined />}
            onClick={() => setEditOpen((prev) => !prev)}
            className="h-6 px-2 text-xs"
          >
            改词
          </Button>
        </Tooltip>

        <Tooltip title={copied ? '已复制' : mode === 'word' ? '点击复制' : '点击复制译文'}>
          <Button
            type="text"
            size="small"
            icon={copied ? <CheckOutlined className="text-success" /> : <CopyOutlined />}
            onClick={handleCopy}
            className="h-6 px-2 text-xs"
          >
            {copied ? '已复制' : '复制'}
          </Button>
        </Tooltip>

        {mode === 'word' &&
          (isFavorite ? (
            <Popover
              open={duplicatePromptOpen}
              onOpenChange={setDuplicatePromptOpen}
              trigger="click"
              placement="topRight"
              content={
                <div className="flex flex-col gap-2 p-1 text-xs select-none">
                  <div className="font-medium text-foreground">已收藏 · 更新 / 取消</div>
                  <div className="text-foreground-secondary">是否使用当前语境片段更新该词条？</div>
                  <div className="flex items-center justify-end gap-1.5 pt-1">
                    <Button
                      size="small"
                      onClick={() => setDuplicatePromptOpen(false)}
                      className="h-6 text-xs"
                    >
                      取消
                    </Button>
                    <Button
                      size="small"
                      type="primary"
                      onClick={() => {
                        setDuplicatePromptOpen(false);
                        onUpdateFavorite?.();
                      }}
                      className="h-6 text-xs"
                    >
                      更新
                    </Button>
                  </div>
                </div>
              }
            >
              <Tooltip title={duplicatePromptOpen ? undefined : '已在生词本'}>
                <Button
                  type="text"
                  size="small"
                  icon={<StarFilled className="text-warning" />}
                  className="h-6 w-6 p-0"
                />
              </Tooltip>
            </Popover>
          ) : (
            <Tooltip title="加入生词本">
              <Button
                type="text"
                size="small"
                icon={<StarOutlined />}
                onClick={onToggleFavorite}
                className="h-6 w-6 p-0"
              />
            </Tooltip>
          ))}

        <Tooltip title="在主窗口展开完整阅读">
          <Button
            type={isOverflowing ? 'primary' : 'text'}
            ghost={isOverflowing}
            size="small"
            icon={<ExpandOutlined />}
            onClick={onOpenInHome}
            className={`h-6 px-2 text-xs font-medium ${
              isOverflowing ? '' : 'text-primary hover:bg-primary-light'
            }`}
          >
            在主窗口展开
          </Button>
        </Tooltip>
      </div>
    </footer>
  );
};
