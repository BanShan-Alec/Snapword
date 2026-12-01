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
import type React from 'react';
import { useState } from 'react';

export interface CardNoticeProps {
  notice: string | null;
  error: string | null;
  text?: string;
  onRetry?: () => void;
  onClose: () => void;
}

export const CardNotice: React.FC<CardNoticeProps> = ({
  notice,
  error,
  text,
  onRetry,
  onClose,
}) => {
  useLingui();
  const [copied, setCopied] = useState(false);

  const message = error || notice || t`未获取到选中文本`;
  const isError = Boolean(error);

  const handleCopyText = async () => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  };

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-4 select-none">
      <div className="flex h-10 w-10 items-center justify-center rounded-full bg-background-sunken">
        {isError ? (
          <CloseCircleOutlined className="text-xl text-danger" />
        ) : (
          <InfoCircleOutlined className="text-xl text-primary" />
        )}
      </div>

      <div className={`flex flex-col gap-1 max-w-xs ${isError ? 'text-left' : 'text-center'}`}>
        <div className="text-sm font-semibold text-foreground break-words">{message}</div>
        {isError && (
          <div className="text-xs text-foreground-secondary">
            {t`请检查网络连接或接口配置，稍后点击重试。`}
          </div>
        )}
      </div>

      <div className="flex items-center gap-2 pt-1">
        {isError && onRetry && (
          <Button
            type="primary"
            size="small"
            icon={<RedoOutlined />}
            onClick={onRetry}
            className="text-xs"
          >
            {t`重试`}
          </Button>
        )}

        {text && (
          <Button
            size="small"
            icon={copied ? <CheckOutlined className="text-success" /> : <CopyOutlined />}
            onClick={handleCopyText}
            className="text-xs"
          >
            {copied ? t`已复制原文` : t`复制原文`}
          </Button>
        )}

        <Button size="small" onClick={onClose} className="text-xs">
          {t`关闭`}
        </Button>
      </div>
    </div>
  );
};
