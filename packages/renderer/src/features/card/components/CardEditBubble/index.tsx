import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Button, Input, type InputRef, Tooltip } from 'antd';
import type React from 'react';
import { useEffect, useRef, useState } from 'react';

export interface CardEditBubbleProps {
  initialValue: string;
  onClose: () => void;
  onSubmit: (text: string) => void;
}

/**
 * 改词气泡（ADR-0006 扩展）：默认隐藏，点击底栏「改词」后从底栏上方弹出。
 * 由父组件在打开时条件挂载，故 useState 以 initialValue 作为初始值即完成预填。
 * 单行输入 + 「重译」主按钮；Enter 提交并收起；Esc 或点击气泡外（仍在卡片内）只关闭气泡。
 */
export const CardEditBubble: React.FC<CardEditBubbleProps> = ({
  initialValue,
  onClose,
  onSubmit,
}) => {
  useLingui();
  const [value, setValue] = useState(initialValue);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<InputRef>(null);

  // 挂载即聚焦输入框
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // 点击气泡外部（仍在卡片内）只关闭气泡；Esc 亦关闭气泡
  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        onClose();
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  const submit = () => {
    const trimmed = value.trim();
    if (!trimmed) return;
    onSubmit(trimmed);
    onClose();
  };

  return (
    <div
      ref={containerRef}
      className="absolute bottom-full left-2 right-2 z-50 mb-1.5 rounded-panel border border-border bg-background-elevated p-2 shadow-overlay"
      role="dialog"
      aria-label={t`改词`}
    >
      <div className="flex items-center gap-2">
        <Input
          ref={inputRef}
          size="small"
          value={value}
          placeholder={t`改词 / 改句，回车重新翻译`}
          onChange={(event) => setValue(event.target.value)}
          onPressEnter={submit}
          className="flex-1 text-xs"
          aria-label={t`改词输入框`}
        />
        <Tooltip title={t`回车重新翻译`}>
          <Button type="primary" size="small" onClick={submit} className="text-xs">
            {t`重译`}
          </Button>
        </Tooltip>
      </div>
    </div>
  );
};
