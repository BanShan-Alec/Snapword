import type { ReactNode } from 'react';
import { memo } from 'react';
import { hairlineRowClass } from './tokens';

// 私有常量

// 可抽离的逻辑处理函数/组件

/**
 * 发丝线分隔行：列表内相邻条目之间唯一的视觉分隔手段，
 * 不再用「卡片套卡片 + 灰底块」制造层级。
 */
const _HairlineRow = (props: HairlineRowProps) => {
  // 变量声明、解构
  const { children, first, className } = props;

  // 组件渲染
  return <div className={hairlineRowClass({ first, className })}>{children}</div>;
};

// props 类型定义
export interface HairlineRowProps {
  children: ReactNode;
  /** 分组首行：去掉上发丝线 */
  first?: boolean;
  className?: string;
}

export const HairlineRow = memo(_HairlineRow);
