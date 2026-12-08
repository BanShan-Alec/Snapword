import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import type {
  BackupImportMode,
  ImportBackupInput,
  SelectBackupResult,
} from '@shared/schemas/backup';
import { Alert, Descriptions, Divider, Modal, Radio, Space } from 'antd';
import { memo } from 'react';

// 1. 私有常量
const MODAL_CLASS_NAMES = { root: 'no-drag', wrapper: 'no-drag' } as const;

// 2. 可抽离的纯逻辑/子渲染函数

// 3. 组件本体
const _BackupImportModal = (props: BackupImportModalProps) => {
  useLingui();

  // ① 变量声明、解构
  const { selectedBackup, importMode, isImporting, onConfirm, onModeChange, onCancel } = props;

  // ② 组件状态

  // ③ 网络IO

  // ④ 数据转换 / 派生
  const preview = selectedBackup?.preview ?? null;
  const filePath = selectedBackup?.filePath;
  const canConfirmImport = Boolean(filePath);

  // ⑤ 逻辑处理函数
  const handleConfirmImport = async () => {
    if (!filePath || !canConfirmImport) return;
    await onConfirm({ filePath, mode: importMode });
  };

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  return (
    <Modal
      open={Boolean(selectedBackup && preview)}
      width={480}
      classNames={MODAL_CLASS_NAMES}
      title={t`确认导入备份迁移包`}
      okText={importMode === 'overwrite' ? t`确认覆盖导入` : t`开始导入`}
      cancelText={t`取消`}
      okButtonProps={{
        size: 'small',
        danger: importMode === 'overwrite',
        disabled: !canConfirmImport,
        loading: isImporting,
      }}
      cancelButtonProps={{ size: 'small' }}
      onOk={handleConfirmImport}
      onCancel={onCancel}
      destroyOnHidden
    >
      {preview && (
        <div className="flex flex-col gap-3 pt-2 text-xs">
          <Descriptions size="small" column={2} bordered>
            <Descriptions.Item label={t`生词本`}>{preview.vocabularyCount}</Descriptions.Item>
            <Descriptions.Item label={t`术语表`}>{preview.termCount}</Descriptions.Item>
            <Descriptions.Item label={t`翻译角色`}>{preview.personaCount}</Descriptions.Item>
            <Descriptions.Item label={t`偏好设置`}>{preview.settingCount}</Descriptions.Item>
          </Descriptions>

          <Divider className="my-1" />

          <div className="flex flex-col gap-1.5">
            <span className="font-medium text-foreground">{t`冲突处理模式`}</span>
            <Radio.Group
              value={importMode}
              onChange={(e) => onModeChange(e.target.value as BackupImportMode)}
            >
              <Space direction="vertical" size="small">
                <Radio value="merge">
                  <span className="text-xs">
                    {t`智能合并（推荐）：按时间戳与版本保留最新记录，不误删本机独有数据`}
                  </span>
                </Radio>
                <Radio value="overwrite">
                  <span className="text-xs">
                    {t`完整覆盖：清空本机现有生词本、术语表与自定义角色并替换为备份包内容`}
                  </span>
                </Radio>
              </Space>
            </Radio.Group>
          </div>

          {importMode === 'overwrite' && (
            <Alert
              type="warning"
              showIcon
              title={t`完整覆盖将清空本机现有的生词本、术语表与自定义角色（导入前会自动保留一份自动回滚备份）`}
            />
          )}
        </div>
      )}
    </Modal>
  );
};

// 4. Props 类型定义
export interface BackupImportModalProps {
  selectedBackup: SelectBackupResult | null;
  importMode: BackupImportMode;
  isImporting: boolean;
  onConfirm: (input: ImportBackupInput) => Promise<unknown>;
  onModeChange: (mode: BackupImportMode) => void;
  onCancel: () => void;
}

// 5. 导出与 Memo
export const BackupImportModal = memo(_BackupImportModal);
