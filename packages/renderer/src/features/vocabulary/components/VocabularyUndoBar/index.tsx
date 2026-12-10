import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Undo2 } from 'lucide-react';
import { memo } from 'react';
import { Icon } from '@/components/ui/Icon';
import type { UndoDeleteState } from '../../hooks/useUndoBar';

// 1. 私有常量

// 2. 可抽离的纯逻辑/子渲染函数
function formatUndoDescription(undoState: UndoDeleteState): string {
  const { domain, affectedCount, subjectLabel } = undoState;
  if (domain === 'glossary') {
    if (affectedCount === 1 && subjectLabel) {
      return t`已移除术语「${subjectLabel}」`;
    }
    return t`已移除 ${affectedCount} 条术语规则`;
  }
  if (affectedCount === 1 && subjectLabel) {
    return t`已移除生词「${subjectLabel}」`;
  }
  return affectedCount > 1 ? t`已移除 ${affectedCount} 个生词` : t`已移除该生词`;
}

// 3. 组件本体
const _VocabularyUndoBar = (props: VocabularyUndoBarProps) => {
  useLingui();

  // ① 变量声明、解构
  const { undoState, onUndo } = props;

  // ② 组件状态

  // ③ 网络IO

  // ④ 数据转换 / 派生

  // ⑤ 逻辑处理函数

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  if (!undoState) return null;

  const description = formatUndoDescription(undoState);

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="vocabulary-undo-bar"
      style={{
        backgroundColor: 'var(--color-undo-bg)',
        color: 'var(--color-undo-text)',
        boxShadow: 'var(--shadow-popover)',
      }}
      className="no-drag card-content-fade absolute bottom-[18px] left-1/2 -translate-x-1/2 z-40 flex items-center gap-3 rounded-card px-3.5 py-2 text-13 select-none"
    >
      <span>{description}</span>
      <span
        data-testid="vocabulary-undo-countdown"
        style={{ color: 'var(--color-undo-countdown)' }}
        className="font-mono text-xs tabular-nums"
      >
        {undoState.remainingSeconds}s
      </span>
      <button
        type="button"
        data-testid="vocabulary-undo-btn"
        onClick={onUndo}
        style={{
          backgroundColor: 'var(--color-undo-btn-bg)',
          color: 'var(--color-undo-text)',
          borderColor: 'var(--color-undo-countdown)',
        }}
        className="inline-flex items-center gap-1.5 rounded-control border px-2.5 py-1 text-xs font-semibold cursor-pointer transition-colors duration-150 hover:bg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
      >
        <Icon glyph={Undo2} size="sm" className="text-xs" />
        <span>{t`撤销恢复`}</span>
      </button>
    </div>
  );
};

// 4. Props 类型定义
export interface VocabularyUndoBarProps {
  undoState: UndoDeleteState | null;
  onUndo: () => void;
}

// 5. 导出与 Memo
export const VocabularyUndoBar = memo(_VocabularyUndoBar);
