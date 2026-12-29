import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Clock, Cpu } from 'lucide-react';
import { memo } from 'react';
import { Icon } from '@/components/ui/Icon';

const _CardSkeleton = (props: CardSkeletonProps) => {
  useLingui();

  // ① 变量声明、解构
  const { mode, isSlow, isWakingLocalModel = false } = props;

  const renderStatusBanner = () => {
    if (isWakingLocalModel) {
      return (
        <div
          data-testid="card-local-model-waking"
          className="flex items-center gap-1.5 rounded-control border border-border-accent bg-background-sunken px-2.5 py-1.5 text-xs text-foreground-secondary"
        >
          <Icon glyph={Cpu} size="sm" className="text-xs text-primary-text" aria-hidden="true" />
          <span>{t`正在唤醒本地模型…`}</span>
        </div>
      );
    }
    if (isSlow) {
      return (
        <div className="flex items-center gap-1.5 rounded-control border border-warning-border bg-warning-soft px-2.5 py-1.5 text-xs text-warning-text">
          <Icon glyph={Clock} size="sm" className="text-xs text-warning-icon" aria-hidden="true" />
          <span>{t`接口响应较慢，仍在请求中…`}</span>
        </div>
      );
    }
    return null;
  };

  // ⑦ 组件渲染（静态纸感骨架，严禁 shimmer / animate-pulse）
  return (
    <div className="flex flex-col gap-3 px-3.5 py-3 select-none" aria-busy="true">
      {renderStatusBanner()}

      {mode === 'word' ? (
        // 单词静态骨架：词头、2px 语境义块、2 条义项（无音标占位）
        <div className="flex flex-col gap-3">
          <div className="flex items-baseline justify-between gap-2 border-b border-split pb-2.5">
            <div className="h-6 w-32 rounded-chip bg-background-sunken" />
            <div className="h-5 w-16 rounded-chip bg-background-sunken" />
          </div>
          <div className="h-16 w-full rounded-control border border-border-accent border-l-2 border-l-border bg-background-sunken p-2.5" />
          <div className="flex flex-col gap-2 pt-1">
            <div className="h-4 w-16 rounded-chip bg-background-sunken" />
            <div className="h-5 w-full rounded-chip bg-background-sunken" />
            <div className="h-5 w-4/5 rounded-chip bg-background-sunken" />
          </div>
        </div>
      ) : (
        // 句子静态骨架：标题 + 3 行译文条
        <div className="flex flex-col gap-2.5">
          <div className="h-4 w-20 rounded-chip bg-background-sunken" />
          <div className="h-5 w-full rounded-chip bg-background-sunken" />
          <div className="h-5 w-11/12 rounded-chip bg-background-sunken" />
          <div className="h-5 w-3/4 rounded-chip bg-background-sunken" />
        </div>
      )}
    </div>
  );
};

export interface CardSkeletonProps {
  mode: 'word' | 'sentence';
  isSlow?: boolean;
  isWakingLocalModel?: boolean;
}

export const CardSkeleton = memo(_CardSkeleton);
