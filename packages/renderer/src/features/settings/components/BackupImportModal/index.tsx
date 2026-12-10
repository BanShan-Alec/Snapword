import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import type {
  BackupImportMode,
  ImportBackupInput,
  SelectBackupResult,
} from '@shared/schemas/backup';
import { Alert, Modal } from 'antd';
import { FileText } from 'lucide-react';
import { memo } from 'react';
import { ChoiceCard } from '@/components/ui/ChoiceCard';
import { Icon } from '@/components/ui/Icon';
import { formatBackupFileName, summarizeBackupPreview } from '../../lib/backup-summary';
import { SETTINGS_MODAL_CLASS_NAMES } from '../../lib/surface-style';

// 1. 私有常量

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
  const fileName = formatBackupFileName(filePath);
  const stats = preview ? summarizeBackupPreview(preview) : [];

  // ⑤ 逻辑处理函数
  const handleConfirmImport = async () => {
    if (!filePath) return;
    await onConfirm({ filePath, mode: importMode });
  };

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  return (
    <Modal
      open={Boolean(selectedBackup && preview)}
      width={540}
      classNames={SETTINGS_MODAL_CLASS_NAMES}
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
        <div className="flex flex-col gap-4 pt-2 text-xs">
          {/* 文件名胶囊 + 四枚统计胶囊，替代带网格线的详情表格 */}
          <div className="flex flex-col gap-2">
            {fileName && (
              <div
                data-testid="import-file-pill"
                className="flex max-w-full items-center gap-1.5 self-start rounded-chip border border-split px-2.5 py-1"
              >
                <Icon glyph={FileText} size="sm" className="shrink-0 text-foreground-muted" />
                <span className="truncate font-mono text-xs text-foreground-secondary">
                  {fileName}
                </span>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {stats.map((stat) => (
                <div
                  key={stat.testId}
                  data-testid={stat.testId}
                  className="flex min-w-28 flex-1 flex-col gap-0.5 rounded-control border border-split px-3 py-2"
                >
                  <span className="text-xs text-foreground-secondary">{stat.label}</span>
                  <span className="text-sm font-semibold text-foreground tabular-nums">
                    {stat.value}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* 冲突处理策略：两张整卡可点选卡 */}
          <fieldset className="flex min-w-0 flex-col gap-2 border-0 p-0">
            <legend className="text-sm font-semibold text-foreground">{t`冲突处理模式`}</legend>
            <div data-testid="import-strategy-merge">
              <ChoiceCard
                selected={importMode === 'merge'}
                title={t`智能合并（推荐）`}
                description={t`按时间戳与版本保留最新记录，不误删本机独有数据`}
                onSelect={() => onModeChange('merge')}
              />
            </div>
            <div data-testid="import-strategy-overwrite">
              <ChoiceCard
                selected={importMode === 'overwrite'}
                title={t`完整覆盖`}
                description={t`清空本机现有生词本、术语表与自定义角色并替换为备份包内容`}
                onSelect={() => onModeChange('overwrite')}
              />
            </div>
          </fieldset>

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
