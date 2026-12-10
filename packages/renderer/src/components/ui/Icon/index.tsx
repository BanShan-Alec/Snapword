import { clsx } from 'clsx';
import type { LucideIcon, LucideProps } from 'lucide-react';
import { memo } from 'react';
import { ICON_SIZE_STEPS, ICON_STROKE_WIDTH, type IconSize } from './constants';

// 私有常量
const DEFAULT_SIZE: IconSize = 'md';

// 可抽离的逻辑处理函数/组件

/**
 * Lucide 图标统一出口（DESIGN.md §2「图标规范」）。
 *
 * 业务侧只传 `glyph` 与语义尺寸，线宽与像素尺寸由本组件统一兜住，
 * 避免各处手写 `size={18} strokeWidth={1.6}` 造成图标粗细与大小漂移。
 */
const _Icon = (props: IconProps) => {
  // 变量声明、解构
  const { glyph: Glyph, size = DEFAULT_SIZE, className, ...rest } = props;

  // 组件渲染
  return (
    <Glyph
      {...rest}
      className={clsx('shrink-0', className)}
      size={ICON_SIZE_STEPS[size]}
      strokeWidth={ICON_STROKE_WIDTH}
    />
  );
};

// props 类型定义
export interface IconProps extends Omit<LucideProps, 'size' | 'strokeWidth'> {
  /** Lucide 图标本体，直接从 `lucide-react` 引入后透传 */
  glyph: LucideIcon;
  /** 语义尺寸档位，默认 md（16px） */
  size?: IconSize;
}

export const Icon = memo(_Icon);
