import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Button, Tooltip } from 'antd';
import { Check, Copy } from 'lucide-react';
import { memo, useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/ui/Icon';

const TOOLTIP_NO_DRAG_CLASSNAMES = { root: 'no-drag' } as const;

const _CardSourceText = (props: CardSourceTextProps) => {
  useLingui();

  // ① 变量声明、解构
  const { text, onCopy } = props;

  // ② 组件状态
  const [isExpanded, setIsExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ④ 数据转换 / 派生
  const lines = text.split('\n');
  const needsExpand = text.length > 60 || lines.length > 1;

  // ⑤ 逻辑处理函数
  const handleCopy = async () => {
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
  if (!text) return null;

  return (
    // Issue #84：压回约 34px 单行可展开条（h-8.5），复制与展开控件与原文同行
    <div
      className={`mx-3.5 mt-2.5 flex gap-1.5 rounded-control border border-border-accent bg-background-sunken px-2.5 text-xs text-foreground-secondary ${
        isExpanded ? 'items-start py-1.5' : 'h-8.5 items-center'
      }`}
    >
      <div
        className={`min-w-0 flex-1 whitespace-pre-wrap break-words font-sans leading-relaxed select-text ${
          !isExpanded && needsExpand ? 'line-clamp-1' : ''
        }`}
      >
        {text}
      </div>

      {needsExpand && (
        <Button
          type="link"
          size="small"
          onClick={() => setIsExpanded((prev) => !prev)}
          className="no-drag h-6 shrink-0 p-0 text-xs text-primary-text"
        >
          {isExpanded ? t`收起原文` : t`展开原文`}
        </Button>
      )}

      <Tooltip title={copied ? t`已复制` : t`复制原文`} classNames={TOOLTIP_NO_DRAG_CLASSNAMES}>
        <Button
          type="text"
          size="small"
          aria-label={t`复制原文`}
          icon={
            copied ? (
              <Icon glyph={Check} size="sm" className="text-success" />
            ) : (
              <Icon glyph={Copy} size="sm" />
            )
          }
          onClick={handleCopy}
          className="no-drag h-6 w-6 shrink-0 px-0"
        />
      </Tooltip>
    </div>
  );
};

export interface CardSourceTextProps {
  text: string;
  onCopy?: (content: string) => Promise<void>;
}

export const CardSourceText = memo(_CardSourceText);
