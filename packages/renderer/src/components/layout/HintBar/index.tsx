import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { memo } from 'react';
import { Keycap } from '@/components/ui/Keycap';
import { StatusDot } from '@/components/ui/StatusDot';

// 1. 私有常量

// 2. 可抽离的纯逻辑/子渲染函数

// 3. 组件本体
const _HintBar = () => {
  useLingui();

  // ① 变量声明、解构

  // ② 组件状态

  // ③ 网络IO

  // ④ 数据转换 / 派生
  // 顺序沿用原型：检索补全 → 新建 → 折叠 → 提交 → 划词
  const shortcuts = [
    { keycap: 'Ctrl+P', label: t`检索历史与命令` },
    { keycap: 'Ctrl+N', label: t`新建翻译` },
    { keycap: 'Ctrl+B', label: t`折叠侧栏` },
    { keycap: 'Ctrl+↵', label: t`立即翻译` },
    { keycap: 'Alt+W', label: t`全局划词` },
  ];

  // ⑤ 逻辑处理函数

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  return (
    <footer
      data-testid="hint-bar"
      className="flex h-8 shrink-0 items-center justify-between gap-4 bg-shell px-3.5 text-xs text-foreground-muted select-none"
    >
      <div className="flex min-w-0 items-center gap-3.5 overflow-hidden">
        {shortcuts.map((item) => (
          <span key={item.keycap} className="inline-flex shrink-0 items-center gap-1.5">
            <Keycap variant="weak">{item.keycap}</Keycap>
            <span className="truncate">{item.label}</span>
          </span>
        ))}
      </div>

      <div data-testid="shell-ready-indicator" className="flex shrink-0 items-center gap-1.5">
        <StatusDot tone="success" />
        <span className="truncate text-foreground-muted">{t`本地词典已就绪`}</span>
      </div>
    </footer>
  );
};

// 4. Props 类型定义
export type HintBarProps = Record<string, never>;

// 5. 导出与 Memo
export const HintBar = memo(_HintBar);
