import { UndoOutlined } from '@ant-design/icons';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Badge, Button } from 'antd';
import { memo } from 'react';
import type { UndoDeleteState } from '../../hooks/useVocabulary';

// 1. 私有常量

// 2. 可抽离的纯逻辑/子渲染函数

// 3. 组件本体
const _VocabularyUndoBar = (props: VocabularyUndoBarProps) => {
  useLingui();
  // ① 变量声明、解构
  const { undoState, onUndo } = props;

  // ⑦ 组件渲染
  if (!undoState) return null;

  const count = undoState.affectedCount;
  const seconds = undoState.remainingSeconds;

  return (
    <div
      role="alert"
      className="fixed bottom-10 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 px-4 py-2 rounded-panel bg-background-elevated text-foreground shadow-overlay border border-border transition-opacity duration-150 select-none"
    >
      <div className="flex items-center gap-2 text-xs text-foreground-secondary">
        <Badge status="warning" color="var(--color-warning)" />
        <span>
          {count > 1 ? t`已删除 ${count} 个单词` : t`已删除该生词`} ·{' '}
          <strong className="text-foreground font-semibold tabular-nums">{seconds}s</strong>{' '}
          {t`内可撤销`}
        </span>
      </div>

      <Button type="primary" size="small" icon={<UndoOutlined />} onClick={onUndo}>
        {t`撤销`}
      </Button>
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
