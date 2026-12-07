import {
  CheckOutlined,
  CloseCircleOutlined,
  CopyOutlined,
  InfoCircleOutlined,
  RedoOutlined,
} from '@ant-design/icons';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Button } from 'antd';
import { memo, useEffect, useRef, useState } from 'react';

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
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-5 py-4 select-none">
      <div
        className={`flex w-full max-w-sm flex-col gap-2.5 rounded-card border p-3.5 ${
          isError
            ? 'border-danger-border bg-danger-soft text-left'
            : 'border-border-accent bg-background-sunken text-center items-center'
        }`}
      >
        <div className={`flex items-center gap-2 ${isError ? '' : 'flex-col'}`}>
          <div
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
              isError ? 'bg-canvas text-danger' : 'bg-canvas text-primary-text'
            }`}
          >
            {isError ? (
              <CloseCircleOutlined className="text-base" aria-hidden="true" />
            ) : (
              <InfoCircleOutlined className="text-base" aria-hidden="true" />
            )}
          </div>

          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-foreground break-words">{message}</div>
            {isError && (
              <div className="mt-0.5 text-xs leading-relaxed text-danger-text">
                {t`请检查网络连接或翻译接口配置，稍后重试或复制原文手动处理。`}
              </div>
            )}
          </div>
        </div>

        <div
          className={`flex flex-wrap items-center gap-2 pt-1 ${isError ? '' : 'justify-center'}`}
        >
          {isError && onRetry && (
            <Button
              type="primary"
              size="small"
              icon={<RedoOutlined />}
              onClick={onRetry}
              className="no-drag text-xs font-semibold"
            >
              {t`重试`}
            </Button>
          )}

          {text && (
            <Button
              size="small"
              icon={copied ? <CheckOutlined className="text-success" /> : <CopyOutlined />}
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
