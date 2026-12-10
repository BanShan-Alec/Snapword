import { clsx } from 'clsx';
import type { ReactNode } from 'react';
import { memo } from 'react';
import { STATUS_TONE_TOKENS, type StatusTone, shouldRenderDot, statusTagClass } from './tone';

// 私有常量

// 可抽离的逻辑处理函数/组件

/**
 * 语义状态胶囊：全圆角 + 柔彩浅底 + 浅边 + 深阶文字，零隐性外边距。
 *
 * 不复用 antd `Tag`（会带 `margin-inline-end: 8px` 与后台风方角），
 * 状态圆点按需可选，默认只留文字。
 */
const _StatusTag = (props: StatusTagProps) => {
  // 变量声明、解构
  const { tone, dot, children } = props;

  // 组件渲染
  return (
    <span className={statusTagClass(tone)}>
      {shouldRenderDot(dot) && (
        <span
          aria-hidden="true"
          className={clsx('inline-block size-1.5 rounded-full', STATUS_TONE_TOKENS[tone].dot)}
        />
      )}
      {children}
    </span>
  );
};

// props 类型定义
export interface StatusTagProps {
  tone: StatusTone;
  children: ReactNode;
  /** 是否在文字前带纯状态圆点（默认不带） */
  dot?: boolean;
}

export const StatusTag = memo(_StatusTag);
