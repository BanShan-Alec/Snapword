import type { ModelProviderDto, ModelRef } from '@app/shared/schemas/model-providers';
import type { PersonaDto } from '@app/shared/schemas/personas';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Button, Popover, Tooltip } from 'antd';
import { Check, CirclePause, Copy, Redo2, Repeat2, Star } from 'lucide-react';
import { memo, useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/ui/Icon';
import { CardEditBubble } from '../CardEditBubble';

const OVERLAY_NO_DRAG_CLASSNAMES = { root: 'no-drag' } as const;

const _CardBottomBar = (props: CardBottomBarProps) => {
  useLingui();

  // ① 变量声明、解构
  const {
    mode,
    contentToCopy,
    isLoading,
    isStopped,
    isFavorite,
    initialText = '',
    activePersonaId,
    personas = [],
    modelProviders = [],
    initialModelRef,
    bubbleError = null,
    onStop,
    onRetry,
    onCopy,
    onToggleFavorite,
    onUpdateFavorite,
    onRetranslate,
    onClearBubbleError,
  } = props;

  // ② 组件状态
  const [copied, setCopied] = useState(false);
  const [duplicatePromptOpen, setDuplicatePromptOpen] = useState(false);
  const [retranslateOpen, setRetranslateOpen] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ⑤ 逻辑处理函数
  const handleCopy = async () => {
    if (!contentToCopy) return;
    try {
      if (onCopy) {
        await onCopy(contentToCopy);
      } else {
        await navigator.clipboard.writeText(contentToCopy);
      }
      setCopied(true);
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  };

  // ⑥ 组件 Effect
  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  // ⑦ 组件渲染
  return (
    <footer className="no-drag relative flex h-10 w-full shrink-0 items-center justify-between border-t border-split bg-background-sunken px-3 select-none">
      {/* 重译气泡：从底栏上方按需弹出，支持原文编辑、角色/模型切换（模型仅本次生效） */}
      {retranslateOpen && (
        <CardEditBubble
          initialValue={initialText}
          initialPersonaId={activePersonaId}
          personas={personas}
          modelProviders={modelProviders}
          initialModelRef={initialModelRef}
          error={bubbleError}
          onClose={() => {
            setRetranslateOpen(false);
            onClearBubbleError?.();
          }}
          onSubmit={(text, personaId, modelOverride) =>
            onRetranslate?.(text, personaId, modelOverride)
          }
        />
      )}

      {/* 左侧瞬态控件：流式中显示停止，已停止显示重试（右侧对齐，不挤占常驻动作位置） */}
      <div className="ml-auto flex shrink-0 items-center order-2">
        {isLoading && (
          <Button
            type="text"
            size="small"
            danger
            icon={<Icon glyph={CirclePause} size="sm" />}
            onClick={onStop}
            className="no-drag h-7 px-2 text-xs font-semibold"
          >
            {t`停止`}
          </Button>
        )}
        {isStopped && (
          <Button
            type="text"
            size="small"
            icon={<Icon glyph={Redo2} size="sm" />}
            onClick={onRetry}
            className="no-drag h-7 px-2 text-xs font-semibold text-primary-text"
          >
            {t`已停止 · 重试`}
          </Button>
        )}
      </div>

      {/* 常驻动作严格收敛且靠左排列：重译 / 复制 / 收藏（仅单词）；已移除重复的「在主窗口展开」 */}
      <div className="order-1 flex shrink-0 items-center gap-1">
        <Tooltip
          title={retranslateOpen ? undefined : t`编辑文本或切换翻译角色后重译`}
          classNames={OVERLAY_NO_DRAG_CLASSNAMES}
        >
          <Button
            type="text"
            size="small"
            data-retranslate-trigger="true"
            aria-expanded={retranslateOpen}
            aria-haspopup="dialog"
            icon={<Icon glyph={Repeat2} size="sm" />}
            onClick={() => setRetranslateOpen((prev) => !prev)}
            className={`no-drag h-7 px-2 text-xs font-medium ${
              retranslateOpen ? 'bg-background-hover text-primary-text' : ''
            }`}
          >
            {t`重译`}
          </Button>
        </Tooltip>

        <Tooltip
          title={copied ? t`已复制` : mode === 'word' ? t`复制释义` : t`复制译文`}
          classNames={OVERLAY_NO_DRAG_CLASSNAMES}
        >
          <Button
            type="text"
            size="small"
            icon={
              copied ? (
                <Icon glyph={Check} size="sm" className="text-success" />
              ) : (
                <Icon glyph={Copy} size="sm" />
              )
            }
            onClick={handleCopy}
            className="no-drag h-7 px-2 text-xs font-medium"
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
              placement="topLeft"
              arrow={false}
              classNames={OVERLAY_NO_DRAG_CLASSNAMES}
              content={
                <div className="no-drag flex flex-col gap-2 rounded-card bg-paper p-2.5 text-xs select-none">
                  <div className="font-semibold text-foreground">{t`已在生词本`}</div>
                  <div className="text-foreground-secondary">{t`是否使用当前语境更新该词条？`}</div>
                  <div className="flex items-center justify-end gap-1.5 pt-1">
                    <Button
                      size="small"
                      onClick={() => setDuplicatePromptOpen(false)}
                      className="no-drag h-7 text-xs"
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
                      className="no-drag h-7 text-xs"
                    >
                      {t`更新`}
                    </Button>
                  </div>
                </div>
              }
            >
              <Tooltip
                title={duplicatePromptOpen ? undefined : t`已在生词本，点击可更新当前语境`}
                classNames={OVERLAY_NO_DRAG_CLASSNAMES}
              >
                <Button
                  type="text"
                  size="small"
                  aria-label={t`已收藏`}
                  icon={
                    <Icon
                      glyph={Star}
                      size="sm"
                      fill="currentColor"
                      className="text-warning-icon"
                    />
                  }
                  className="no-drag h-7 border border-warning-border bg-warning-soft px-2 text-xs font-medium text-warning-text"
                >
                  {t`已收藏`}
                </Button>
              </Tooltip>
            </Popover>
          ) : (
            <Tooltip title={t`加入生词本`} classNames={OVERLAY_NO_DRAG_CLASSNAMES}>
              <Button
                type="text"
                size="small"
                aria-label={t`收藏`}
                icon={<Icon glyph={Star} size="sm" />}
                onClick={onToggleFavorite}
                className="no-drag h-7 px-2 text-xs font-medium"
              >
                {t`收藏`}
              </Button>
            </Tooltip>
          ))}
      </div>
    </footer>
  );
};

export interface CardBottomBarProps {
  mode: 'word' | 'sentence';
  contentToCopy: string;
  isLoading: boolean;
  isStopped: boolean;
  isFavorite: boolean;
  initialText?: string;
  activePersonaId?: string;
  personas?: readonly PersonaDto[];
  /** 服务商池：模型下拉过滤出 translate 能力模型（ADR-0013） */
  modelProviders?: readonly ModelProviderDto[];
  /** 气泡初始模型指派（全局 primaryModel） */
  initialModelRef?: ModelRef | null;
  /** 重译气泡内呈现的错误（INVALID_ARGUMENT / MODEL_NOT_CONFIGURED） */
  bubbleError?: string | null;
  onStop: () => void;
  onRetry: () => void;
  onCopy?: (content: string) => Promise<void>;
  onToggleFavorite: () => void;
  onUpdateFavorite?: () => void;
  onRetranslate?: (text: string, personaId?: string, modelOverride?: ModelRef) => void;
  /** 气泡关闭时清空气泡错误态 */
  onClearBubbleError?: () => void;
}

export const CardBottomBar = memo(_CardBottomBar);
