import type { ReactNode } from 'react';
import { memo } from 'react';
import { choiceCardClass } from './tokens';

// 私有常量

// 可抽离的逻辑处理函数/组件

/**
 * 可点击单选卡：设置页里「二选一/多选一」的整卡点击形态，
 * 用中性描边差异表达选中，避免与唯一主按钮的品牌栗棕抢注意力。
 */
const _ChoiceCard = (props: ChoiceCardProps) => {
  // 变量声明、解构
  const { selected, title, description, extra, icon, disabled, onSelect, className } = props;

  // 逻辑处理函数
  const handleClick = () => {
    if (!disabled) {
      onSelect();
    }
  };

  // 组件渲染
  return (
    <button
      type="button"
      aria-pressed={selected}
      disabled={disabled}
      onClick={handleClick}
      className={choiceCardClass({ selected, className })}
    >
      {icon && <span className="mt-0.5 shrink-0 text-foreground-secondary">{icon}</span>}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm text-foreground">{title}</span>
        {description && <span className="text-xs text-foreground-secondary">{description}</span>}
      </span>
      {extra && <span className="shrink-0">{extra}</span>}
    </button>
  );
};

// props 类型定义
export interface ChoiceCardProps {
  selected: boolean;
  title: ReactNode;
  description?: ReactNode;
  /** 右侧附加信息（价格 / 状态胶囊 / 快捷键） */
  extra?: ReactNode;
  icon?: ReactNode;
  disabled?: boolean;
  onSelect: () => void;
  className?: string;
}

export const ChoiceCard = memo(_ChoiceCard);
