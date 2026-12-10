import { clsx } from 'clsx';
import type { ReactNode } from 'react';
import { memo } from 'react';
import {
  EMPTY_STATE_DESCRIPTION_CLASS,
  EMPTY_STATE_TEXT_CLASS,
  EMPTY_STATE_TITLE_CLASS,
} from './tokens';

// 私有常量

// 可抽离的逻辑处理函数/组件

/**
 * 安静文字空态：替代 antd `<Empty>` 的灰盒插画，
 * 只用两行墨阶文字（+ 可选安静操作）说明「暂无内容」。
 */
const _EmptyState = (props: EmptyStateProps) => {
  // 变量声明、解构
  const { title, description, action, className } = props;

  // 组件渲染
  return (
    <div className={clsx(EMPTY_STATE_TEXT_CLASS, className)}>
      {title && <p className={EMPTY_STATE_TITLE_CLASS}>{title}</p>}
      {description && <p className={EMPTY_STATE_DESCRIPTION_CLASS}>{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
};

// props 类型定义
export interface EmptyStateProps {
  title?: ReactNode;
  description?: ReactNode;
  /** 可选安静操作（文字按钮 / 链接） */
  action?: ReactNode;
  className?: string;
}

export const EmptyState = memo(_EmptyState);
