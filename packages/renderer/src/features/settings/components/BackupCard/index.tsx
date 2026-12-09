import { CloudDownloadOutlined, CloudUploadOutlined, SafetyOutlined } from '@ant-design/icons';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import type {
  BackupImportMode,
  ImportBackupInput,
  ImportBackupResult,
  SelectBackupResult,
} from '@shared/schemas/backup';
import { Button, Flex } from 'antd';
import { memo, useState } from 'react';
import { AppCard } from '@/components/ui/AppCard';
import { CardTitle } from '@/components/ui/CardTitle';
import { BackupImportModal } from '../BackupImportModal';

// 1. 私有常量

// 2. 可抽离的纯逻辑/子渲染函数

// 3. 组件本体
const _BackupCard = (props: BackupCardProps) => {
  useLingui();

  // ① 变量声明、解构
  const { isExporting, isSelecting, isImporting, onExport, onSelectBackup, onImport } = props;

  // ② 组件状态
  const [selectedBackup, setSelectedBackup] = useState<SelectBackupResult | null>(null);
  const [importMode, setImportMode] = useState<BackupImportMode>('merge');

  // ③ 网络IO

  // ④ 数据转换 / 派生

  // ⑤ 逻辑处理函数
  const handleTriggerExport = async () => {
    await onExport();
  };

  const handleOpenImportDialog = async () => {
    const res = await onSelectBackup();
    if (!res || res.cancelled || !res.filePath || !res.preview) return;
    setSelectedBackup(res);
    setImportMode('merge');
  };

  const handleConfirmImport = async (input: ImportBackupInput) => {
    const res = await onImport(input);
    if (res) {
      setSelectedBackup(null);
    }
  };

  const handleCancelImport = () => {
    setSelectedBackup(null);
  };

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  return (
    <section
      id="settings-section-backup"
      data-settings-section="backup"
      aria-labelledby="settings-heading-backup"
      className="scroll-mt-4"
    >
      <AppCard
        title={
          <div id="settings-heading-backup">
            <CardTitle
              icon={<SafetyOutlined />}
              title={t`备份与迁移`}
              subtitle={t`单文件 JSON 快照导入导出（含生词本、术语表、翻译角色与可同步偏好；不含翻译历史与任何服务商密钥）`}
            />
          </div>
        }
      >
        <div className="flex flex-col gap-3 text-xs">
          {/* 导出备份区块 */}
          <div className="flex flex-col gap-3 bg-background-sunken p-3 rounded-control">
            <Flex justify="space-between" align="center" wrap="wrap" gap={8}>
              <div className="flex-1 min-w-48">
                <span className="block text-sm font-semibold text-foreground">
                  {t`导出迁移备份包`}
                </span>
                <span className="block max-w-prose text-xs text-foreground-secondary">
                  {t`生成纯业务 JSON 快照，只含生词本、术语表、角色与通用偏好，绝不含模型服务商与 API Key，换机后重填即可`}
                </span>
              </div>
              <Button
                size="small"
                icon={<CloudDownloadOutlined />}
                loading={isExporting}
                onClick={handleTriggerExport}
              >
                {t`导出备份包`}
              </Button>
            </Flex>
          </div>

          {/* 导入迁移区块 */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-background-sunken p-3 rounded-control">
            <div className="flex-1 min-w-48">
              <span className="block text-sm font-semibold text-foreground">
                {t`导入备份迁移包`}
              </span>
              <span className="block max-w-prose text-xs text-foreground-secondary">
                {t`导入前先展示统计预检，并自动备份当前数据库与配置；支持智能合并与完整覆盖，全程无需口令`}
              </span>
            </div>
            <Button
              size="small"
              icon={<CloudUploadOutlined />}
              loading={isSelecting}
              onClick={handleOpenImportDialog}
            >
              {t`选择备份文件导入`}
            </Button>
          </div>
        </div>

        {/* 导入确认与预览弹窗 */}
        <BackupImportModal
          selectedBackup={selectedBackup}
          importMode={importMode}
          isImporting={isImporting}
          onConfirm={handleConfirmImport}
          onModeChange={setImportMode}
          onCancel={handleCancelImport}
        />
      </AppCard>
    </section>
  );
};

// 4. Props 类型定义
export interface BackupCardProps {
  isExporting: boolean;
  isSelecting: boolean;
  isImporting: boolean;
  onExport: () => Promise<boolean>;
  onSelectBackup: () => Promise<SelectBackupResult | null>;
  onImport: (input: ImportBackupInput) => Promise<ImportBackupResult | null>;
}

// 5. 导出与 Memo
export const BackupCard = memo(_BackupCard);
