import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Button, Modal } from 'antd';
import { CircleAlert } from 'lucide-react';
import { memo } from 'react';
import { Icon } from '@/components/ui/Icon';

// 1. 私有常量

// 2. 可抽离的纯逻辑/子渲染函数

// 3. 组件本体
const _DeleteConfirmModal = (props: DeleteConfirmModalProps) => {
  useLingui();

  // ① 变量声明、解构
  const { open, title, scopeDescription, confirmLabel, onCancel, onConfirm } = props;

  // ② 组件状态

  // ③ 网络IO

  // ④ 数据转换 / 派生

  // ⑤ 逻辑处理函数

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  return (
    <Modal
      rootClassName="no-drag"
      open={open}
      title={
        <span className="inline-flex items-center gap-2 text-foreground">
          <Icon glyph={CircleAlert} size="sm" className="text-danger" />
          <span>{title}</span>
        </span>
      }
      width={440}
      onCancel={onCancel}
      footer={[
        <Button key="cancel" size="small" onClick={onCancel}>
          {t`取消`}
        </Button>,
        <Button key="confirm" size="small" danger type="primary" onClick={onConfirm}>
          {confirmLabel ?? t`确认删除`}
        </Button>,
      ]}
    >
      <div className="flex flex-col gap-2 py-1 text-13 leading-relaxed text-foreground-secondary">
        <p className="m-0 text-foreground">{scopeDescription}</p>
        <p className="m-0 text-xs text-foreground-secondary">
          {t`删除后 5 秒内可通过底部撤销条完整恢复；超时后将永久移除且不可恢复。`}
        </p>
      </div>
    </Modal>
  );
};

// 4. Props 类型定义
export interface DeleteConfirmModalProps {
  open: boolean;
  title: string;
  scopeDescription: string;
  confirmLabel?: string;
  onCancel: () => void;
  onConfirm: () => void;
}

// 5. 导出与 Memo
export const DeleteConfirmModal = memo(_DeleteConfirmModal);
