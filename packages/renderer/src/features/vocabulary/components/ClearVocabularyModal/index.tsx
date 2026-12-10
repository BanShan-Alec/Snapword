import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Button, Input, Modal } from 'antd';
import { CircleAlert } from 'lucide-react';
import { memo, useState } from 'react';
import { Icon } from '@/components/ui/Icon';

// 1. 私有常量
const CONFIRM_KEYWORD = 'delete';

// 2. 可抽离的纯逻辑/子渲染函数

// 3. 组件本体
const _ClearVocabularyModal = (props: ClearVocabularyModalProps) => {
  useLingui();

  // ① 变量声明、解构
  const { open, totalCount, onCancel, onConfirm } = props;

  // ② 组件状态
  const [confirmInput, setConfirmInput] = useState('');

  // ③ 网络IO

  // ④ 数据转换 / 派生
  const canConfirm = confirmInput.trim().toLowerCase() === CONFIRM_KEYWORD;

  // ⑤ 逻辑处理函数
  const handleClose = () => {
    setConfirmInput('');
    onCancel();
  };

  const handleConfirm = () => {
    if (!canConfirm) return;
    setConfirmInput('');
    onConfirm();
  };

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  return (
    <Modal
      rootClassName="no-drag"
      open={open}
      title={
        <span className="inline-flex items-center gap-2 text-foreground">
          <Icon glyph={CircleAlert} size="sm" className="text-danger" />
          <span>{t`清空全部生词本档案？`}</span>
        </span>
      }
      width={440}
      onCancel={handleClose}
      destroyOnHidden
      footer={[
        <Button key="cancel" size="small" onClick={handleClose}>
          {t`取消`}
        </Button>,
        <Button
          key="delete"
          size="small"
          danger
          type="primary"
          disabled={!canConfirm}
          onClick={handleConfirm}
        >
          {t`确认清空`}
        </Button>,
      ]}
    >
      <div className="flex flex-col gap-3 py-1 text-13 leading-relaxed">
        <p className="m-0 text-foreground-secondary">
          {t`此操作将移除当前全部 ${totalCount} 条已收藏生词及其语境摘录（5 秒内仍可在主窗口底部撤销恢复）。为防止误触，请在下方输入`}{' '}
          <span className="code-token font-semibold text-danger">{CONFIRM_KEYWORD}</span>{' '}
          {t`后确认：`}
        </p>
        <Input
          autoFocus
          size="middle"
          data-testid="clear-vocab-confirm-input"
          className="font-mono"
          placeholder={t`请输入 delete 确认`}
          value={confirmInput}
          onChange={(e) => setConfirmInput(e.target.value)}
          onPressEnter={handleConfirm}
        />
      </div>
    </Modal>
  );
};

// 4. Props 类型定义
export interface ClearVocabularyModalProps {
  open: boolean;
  totalCount: number;
  onCancel: () => void;
  onConfirm: () => void;
}

// 5. 导出与 Memo
export const ClearVocabularyModal = memo(_ClearVocabularyModal);
