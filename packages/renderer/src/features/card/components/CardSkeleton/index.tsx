import { LoadingOutlined } from '@ant-design/icons';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import type React from 'react';

export interface CardSkeletonProps {
  mode: 'word' | 'sentence';
  isSlow?: boolean;
}

export const CardSkeleton: React.FC<CardSkeletonProps> = ({ mode, isSlow }) => {
  useLingui();
  return (
    <div className="flex flex-col gap-3 px-3 py-3 select-none">
      {isSlow && (
        <div className="flex items-center gap-1.5 rounded-chip bg-warning/10 px-2.5 py-1 text-xs text-foreground-secondary">
          <LoadingOutlined className="animate-spin text-xs text-warning" />
          <span>{t`接口响应较慢，仍在请求中…`}</span>
        </div>
      )}

      {mode === 'word' ? (
        // 单词骨架：4-6 行静态灰条 (词头、音标、语境义、2 条义项)
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-3">
            <div className="h-7 w-32 rounded-chip bg-background-sunken" />
            <div className="h-5 w-24 rounded-chip bg-background-sunken" />
          </div>
          <div className="h-16 w-full rounded-control border-l-4 border-border bg-background-sunken p-2" />
          <div className="flex flex-col gap-2 pt-1">
            <div className="h-4 w-16 rounded-chip bg-background-sunken" />
            <div className="h-5 w-full rounded-chip bg-background-sunken" />
            <div className="h-5 w-4/5 rounded-chip bg-background-sunken" />
          </div>
        </div>
      ) : (
        // 句子骨架：2-3 行静态灰条
        <div className="flex flex-col gap-2.5">
          <div className="h-4 w-20 rounded-chip bg-background-sunken" />
          <div className="h-6 w-full rounded-chip bg-background-sunken" />
          <div className="h-6 w-11/12 rounded-chip bg-background-sunken" />
          <div className="h-6 w-3/4 rounded-chip bg-background-sunken" />
        </div>
      )}
    </div>
  );
};
