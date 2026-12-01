import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { memo } from 'react';

// 私有常量

// 可抽离的逻辑处理函数/组件

const _HintBar = () => {
  useLingui();
  return (
    <footer className="flex h-7 shrink-0 items-center gap-4 border-t border-border/60 bg-background-sunken px-4 text-xs text-foreground-muted select-none">
      <span className="flex items-center gap-1.5">
        <kbd className="rounded-chip border border-border bg-background-container px-1 font-mono">
          Ctrl K
        </kbd>
        {t`命令面板`}
      </span>
      <span className="flex items-center gap-1.5">
        <kbd className="rounded-chip border border-border bg-background-container px-1 font-mono">
          Ctrl ↵
        </kbd>
        {t`立即翻译`}
      </span>
      <span className="flex items-center gap-1.5">
        <kbd className="rounded-chip border border-border bg-background-container px-1 font-mono">
          Alt W
        </kbd>
        {t`全局划词`}
      </span>
    </footer>
  );
};

export type HintBarProps = Record<string, never>;

export const HintBar = memo(_HintBar);
