import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Button } from 'antd';
import { Check, CircleX, Copy, Info, Redo2 } from 'lucide-react';
import { memo, useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/ui/Icon';

const _CardNotice = (props: CardNoticeProps) => {
  useLingui();

  // ① 变量声明、解构
  const { notice, error, text, onRetry, onCopy, onClose } = props;

  // ② 组件状态
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ④ 数据转换 / 派生
  const message = error || notice || t`未获取到选中文本`;
  const isError = Boolean(error);

  // ⑤ 逻辑处理函数
  const handleCopyText = async () => {
    if (!text) return;
    try {
      if (onCopy) {
        await onCopy(text);
      } else {
        await navigator.clipboard.writeText(text);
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
  // 错误态贴顶：红字标题贴顶占首行（不再居中大卡片），措施按钮紧随其下；提示态保持居中轻量卡片
  if (isError) {
    return (
      <div className="flex flex-1 flex-col items-start gap-2.5 px-3.5 pt-3 select-none">
        <div className="flex w-full items-start gap-2">
          <Icon
            glyph={CircleX}
            size="sm"
            className="mt-0.5 shrink-0 text-danger"
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-danger-text break-words">{message}</div>
            <div className="mt-1 text-xs leading-relaxed text-foreground-secondary">
              {t`请检查网络连接或翻译接口配置，稍后重试或复制原文手动处理。`}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onRetry && (
            <Button
              type="primary"
              size="small"
              icon={<Icon glyph={Redo2} size="sm" />}
              onClick={onRetry}
              className="no-drag text-xs font-semibold"
            >
              {t`重试`}
            </Button>
          )}

          {text && (
            <Button
              size="small"
              icon={
                copied ? (
                  <Icon glyph={Check} size="sm" className="text-success" />
                ) : (
                  <Icon glyph={Copy} size="sm" />
                )
              }
              onClick={handleCopyText}
              className="no-drag text-xs"
            >
              {copied ? t`已复制原文` : t`复制原文`}
            </Button>
          )}

          <Button size="small" onClick={onClose} className="no-drag text-xs">
            {t`关闭`}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-5 py-4 select-none">
      <div className="flex w-full max-w-sm flex-col items-center gap-2.5 rounded-card border border-border-accent bg-background-sunken p-3.5 text-center">
        <div className="flex flex-col items-center gap-2">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-canvas text-primary-text">
            <Icon glyph={Info} size="md" className="text-base" aria-hidden="true" />
          </div>

          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-foreground break-words">{message}</div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          {text && (
            <Button
              size="small"
              icon={
                copied ? (
                  <Icon glyph={Check} size="sm" className="text-success" />
                ) : (
                  <Icon glyph={Copy} size="sm" />
                )
              }
              onClick={handleCopyText}
              className="no-drag text-xs"
            >
              {copied ? t`已复制原文` : t`复制原文`}
            </Button>
          )}

          <Button size="small" onClick={onClose} className="no-drag text-xs">
            {t`关闭`}
          </Button>
        </div>
      </div>
    </div>
  );
};

export interface CardNoticeProps {
  notice: string | null;
  error: string | null;
  text?: string;
  onRetry?: () => void;
  onCopy?: (content: string) => Promise<void>;
  onClose: () => void;
}

export const CardNotice = memo(_CardNotice);
