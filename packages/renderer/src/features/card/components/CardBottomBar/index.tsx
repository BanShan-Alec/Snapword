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
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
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
  useLingui();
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
    <footer className="relative flex h-9 shrink-0 w-full items-center justify-between border-t border-border/60 bg-background-sunken px-3 select-none">
      {/* 改词气泡：从底栏上方按需弹出 */}
      {editOpen && (
        <CardEditBubble
          initialValue={initialText}
          onClose={() => setEditOpen(false)}
          onSubmit={(text) => onRetranslate?.(text)}
        />
      )}

      {/* 左侧：流式中显示停止，已停止显示重试（瞬态控件，不计入常驻动作） */}
      <div className="flex items-center shrink-0">
        {isLoading && (
          <Button
            type="text"
            size="small"
            danger
            icon={<PauseCircleOutlined />}
            onClick={onStop}
            className="h-7 px-1.5 text-xs font-semibold"
          >
            {t`停止`}
          </Button>
        )}
        {isStopped && (
          <Button
            type="text"
            size="small"
            icon={<RedoOutlined />}
            onClick={onRetry}
            className="h-7 px-1.5 text-xs font-semibold text-primary-text"
          >
            {t`已停止 · 重试`}
          </Button>
        )}
      </div>

      {/* 右侧常驻动作 ≤ 4：改词、复制、收藏（仅单词）、在主窗口展开 */}
      <div className="flex items-center gap-0.5 ml-auto shrink-0">
        <Tooltip title={t`改词：改词或改句后原地重译`}>
          <Button
            type="text"
            size="small"
            icon={<EditOutlined />}
            onClick={() => setEditOpen((prev) => !prev)}
            className="h-7 px-1.5 text-xs"
          >
            {t`改词`}
          </Button>
        </Tooltip>

        <Tooltip title={copied ? t`已复制` : mode === 'word' ? t`点击复制` : t`点击复制译文`}>
          <Button
            type="text"
            size="small"
            icon={copied ? <CheckOutlined className="text-success" /> : <CopyOutlined />}
            onClick={handleCopy}
            className="h-7 px-1.5 text-xs"
          >
            {copied ? t`已复制` : t`复制`}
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
                  <div className="font-semibold text-foreground">{t`已收藏 · 更新 / 取消`}</div>
                  <div className="text-foreground-secondary">
                    {t`是否使用当前语境片段更新该词条？`}
                  </div>
                  <div className="flex items-center justify-end gap-1.5 pt-1">
                    <Button
                      size="small"
                      onClick={() => setDuplicatePromptOpen(false)}
                      className="h-7 text-xs"
                    >
                      {t`取消`}
                    </Button>
                    <Button
                      size="small"
                      type="primary"
                      onClick={() => {
                        setDuplicatePromptOpen(false);
                        onUpdateFavorite?.();
                      }}
                      className="h-7 text-xs"
                    >
                      {t`更新`}
                    </Button>
                  </div>
                </div>
              }
            >
              <Tooltip title={duplicatePromptOpen ? undefined : t`已在生词本`}>
                <Button
                  type="text"
                  size="small"
                  aria-label={t`已在生词本`}
                  icon={<StarFilled className="text-warning" />}
                  className="h-7 w-7 p-0"
                />
              </Tooltip>
            </Popover>
          ) : (
            <Tooltip title={t`加入生词本`}>
              <Button
                type="text"
                size="small"
                aria-label={t`加入生词本`}
                icon={<StarOutlined />}
                onClick={onToggleFavorite}
                className="h-7 w-7 p-0"
              />
            </Tooltip>
          ))}

        <Tooltip title={t`在主窗口展开完整阅读`}>
          <Button
            type={isOverflowing ? 'primary' : 'text'}
            size="small"
            icon={<ExpandOutlined />}
            onClick={onOpenInHome}
            className={`h-7 px-1.5 text-xs font-semibold ${
              isOverflowing ? '' : 'text-primary-text hover:bg-primary-light'
            }`}
          >
            {t`在主窗口展开`}
          </Button>
        </Tooltip>
      </div>
    </footer>
  );
};
