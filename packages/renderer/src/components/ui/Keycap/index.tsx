import { clsx } from 'clsx';
import type { ReactNode } from 'react';
import { memo } from 'react';

// 私有常量

/** 快捷键帽变体：默认纸面底 / 弱边框半透 / 暖棕浅强调（index.css 的 .kbd-* 组） */
export const KEYCAP_VARIANT_CLASS = Object.freeze({
  default: 'kbd',
  weak: 'kbd kbd-weak',
  accent: 'kbd kbd-accent',
});

export type KeycapVariant = keyof typeof KEYCAP_VARIANT_CLASS;

// 可抽离的逻辑处理函数/组件

/**
 * 快捷键帽：`.kbd` 的 React 出口，按语义选变体而不是手拼底色与边框。
 *
 * - `weak`：顶栏/侧栏/页脚等低噪声位置（弱边框半透，不抢视线）；
 * - `accent`：唯一主按钮与命令面板激活行内（暖棕浅强调）。
 */
const _Keycap = (props: KeycapProps) => {
  // 变量声明、解构
  const { variant = 'default', className, children } = props;

  // 组件渲染
  return <kbd className={clsx(KEYCAP_VARIANT_CLASS[variant], className)}>{children}</kbd>;
};

// props 类型定义
export interface KeycapProps {
  variant?: KeycapVariant;
  className?: string;
  children: ReactNode;
}

export const Keycap = memo(_Keycap);
