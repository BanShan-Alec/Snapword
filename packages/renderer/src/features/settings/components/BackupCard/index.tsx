import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import type {
  BackupImportMode,
  ImportBackupInput,
  ImportBackupResult,
  SelectBackupResult,
} from '@shared/schemas/backup';
import { Button } from 'antd';
import { CloudDownload, CloudUpload } from 'lucide-react';
import { memo, useState } from 'react';
import { HairlineRow } from '@/components/ui/HairlineRow';
import { Icon } from '@/components/ui/Icon';
import { PaperCard } from '@/components/ui/PaperCard';
import { BackupImportModal } from '../BackupImportModal';

// 1. 私有常量
/** 行文案块：14px 标题 + 13px 说明，与设置页其余分组同一套行排版 */
const ROW_LABEL_CLASS = 'flex flex-1 min-w-44 flex-col gap-0.5';
const ROW_TITLE_CLASS = 'text-sm font-semibold text-foreground';
const ROW_DESC_CLASS = 'text-13 text-foreground-secondary';

// 2. 可抽离的纯逻辑/子渲染函数

// 3. 组件本体
const _BackupCard = (props: BackupCardProps) => {
  useLingui();

  // ① 变量声明、解构
  const { summary, isExporting, isSelecting, isImporting, onExport, onSelectBackup, onImport } =
    props;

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
    <>
      <PaperCard flush>
        {/* 导出备份行：导出是全组唯一实心主按钮 */}
        <HairlineRow first>
          <div className={ROW_LABEL_CLASS}>
            <span className={ROW_TITLE_CLASS}>{t`导出迁移备份包`}</span>
            <span className={ROW_DESC_CLASS}>
              {t`生成纯业务 JSON 快照，只含生词本、术语表、角色与通用偏好，绝不含模型服务商与 API Key，换机后重填即可`}
            </span>
            {summary && (
              <span
                data-testid="backup-export-summary"
                className="text-13 font-medium text-foreground tabular-nums"
              >
                {summary}
              </span>
            )}
          </div>
          <Button
            type="primary"
            size="small"
            icon={<Icon glyph={CloudDownload} size="sm" />}
            loading={isExporting}
            onClick={handleTriggerExport}
          >
            {t`导出备份包`}
          </Button>
        </HairlineRow>

        {/* 导入备份行 */}
        <HairlineRow>
          <div className={ROW_LABEL_CLASS}>
            <span className={ROW_TITLE_CLASS}>{t`导入备份迁移包`}</span>
            <span className={ROW_DESC_CLASS}>
              {t`导入前先展示统计预检，并自动备份当前数据库与配置；支持智能合并与完整覆盖，全程无需口令`}
            </span>
          </div>
          <Button
            size="small"
            icon={<Icon glyph={CloudUpload} size="sm" />}
            loading={isSelecting}
            onClick={handleOpenImportDialog}
          >
            {t`选择备份文件导入`}
          </Button>
        </HairlineRow>
      </PaperCard>

      {/* 导入确认与预览弹窗 */}
      <BackupImportModal
        selectedBackup={selectedBackup}
        importMode={importMode}
        isImporting={isImporting}
        onConfirm={handleConfirmImport}
        onModeChange={setImportMode}
        onCancel={handleCancelImport}
      />
    </>
  );
};

// 4. Props 类型定义
export interface BackupCardProps {
  /** 当前可导出条数摘要；计数尚未就绪时为 null，整行隐藏 */
  summary?: string | null;
  isExporting: boolean;
  isSelecting: boolean;
  isImporting: boolean;
  onExport: () => Promise<boolean>;
  onSelectBackup: () => Promise<SelectBackupResult | null>;
  onImport: (input: ImportBackupInput) => Promise<ImportBackupResult | null>;
}

// 5. 导出与 Memo
export const BackupCard = memo(_BackupCard);
