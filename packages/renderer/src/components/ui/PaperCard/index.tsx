import { clsx } from 'clsx';
import type { ReactNode } from 'react';
import { memo } from 'react';
import { CardTitle } from '@/components/ui/CardTitle';
import { PAPER_CARD_BODY_CLASS, PAPER_CARD_CLASS, PAPER_CARD_HEADER_CLASS } from './tokens';

// 私有常量

// 可抽离的逻辑处理函数/组件

/**
 * 纸面分组卡：剥离 antd Card 的中后台形态（头部灰条、悬浮抬升），
 * 只保留「纯白纸面 + 发丝线 + 同心圆角」的编辑排版语义。
 */
const _PaperCard = (props: PaperCardProps) => {
  // 变量声明、解构
  const { title, subtitle, extra, children, className, bodyClassName } = props;
  const hasHeader = Boolean(title || extra);

  // 组件渲染
  return (
    <div className={clsx(PAPER_CARD_CLASS, className)}>
      {hasHeader && (
        <div className={PAPER_CARD_HEADER_CLASS}>
          {title ? <CardTitle title={title} subtitle={subtitle} /> : <span className="min-w-0" />}
          {extra && <div className="ms-auto shrink-0">{extra}</div>}
        </div>
      )}
      <div className={clsx(PAPER_CARD_BODY_CLASS, bodyClassName)}>{children}</div>
    </div>
  );
};

// props 类型定义
export interface PaperCardProps {
  title?: ReactNode;
  subtitle?: ReactNode;
  /** 头部右侧动作区（按钮 / 状态胶囊），自动右对齐 */
  extra?: ReactNode;
  children?: ReactNode;
  className?: string;
  bodyClassName?: string;
}

export const PaperCard = memo(_PaperCard);
