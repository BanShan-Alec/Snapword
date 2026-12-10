import { clsx } from 'clsx';
import { memo } from 'react';
import { STATUS_TONE_TOKENS, type StatusTone } from '@/components/ui/StatusTag/tone';

// 私有常量

// 可抽离的逻辑处理函数/组件

/**
 * 纯状态圆点：列表行首/侧栏里替代状态文案的极简信号，
 * 颜色与 StatusTag 同源，不单独维护第二套语义映射。
 */
const _StatusDot = (props: StatusDotProps) => {
  // 变量声明、解构
  const { tone, className } = props;

  // 组件渲染
  return (
    <span
      aria-hidden="true"
      className={clsx(
        'inline-block size-1.5 shrink-0 rounded-full',
        STATUS_TONE_TOKENS[tone].dot,
        className,
      )}
    />
  );
};

// props 类型定义
export interface StatusDotProps {
  tone: StatusTone;
  className?: string;
}

export const StatusDot = memo(_StatusDot);
