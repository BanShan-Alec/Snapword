import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Badge } from 'antd';
import { memo } from 'react';

// 1. 私有常量

// 2. 可抽离的纯逻辑/子渲染函数

// 3. 组件本体
const _HintBar = () => {
  useLingui();

  // ① 变量声明、解构

  // ② 组件状态

  // ③ 网络IO

  // ④ 数据转换 / 派生
  const shortcuts = [
    { keycap: 'Ctrl+P', label: t`检索历史与命令` },
    { keycap: 'Ctrl+↵', label: t`立即翻译` },
    { keycap: 'Ctrl+N', label: t`新建翻译` },
    { keycap: 'Ctrl+B', label: t`折叠侧栏` },
    { keycap: 'Alt+W', label: t`全局划词` },
  ];

  // ⑤ 逻辑处理函数

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  return (
    <footer
      data-testid="hint-bar"
      className="flex h-8 shrink-0 items-center justify-between gap-4 bg-shell px-4 text-xs text-foreground-secondary select-none"
    >
      <div className="flex min-w-0 items-center gap-3 overflow-hidden">
        {shortcuts.map((item) => (
          <span key={item.keycap} className="inline-flex shrink-0 items-center gap-1.5">
            <kbd className="kbd">{item.keycap}</kbd>
            <span className="truncate">{item.label}</span>
          </span>
        ))}
      </div>

      <div data-testid="shell-ready-indicator" className="shrink-0 flex items-center">
        <Badge
          color="var(--color-success-icon)"
          text={<span className="text-xs text-foreground-secondary">{t`就绪`}</span>}
        />
      </div>
    </footer>
  );
};

// 4. Props 类型定义
export type HintBarProps = Record<string, never>;

// 5. 导出与 Memo
export const HintBar = memo(_HintBar);
