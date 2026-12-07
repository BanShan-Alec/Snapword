import { CloudDownloadOutlined, CloudUploadOutlined, SafetyOutlined } from '@ant-design/icons';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import type {
  BackupImportMode,
  ExportBackupInput,
  ImportBackupInput,
  ImportBackupResult,
  SelectBackupResult,
} from '@shared/schemas/backup';
import {
  Alert,
  Button,
  Checkbox,
  Descriptions,
  Divider,
  Flex,
  Input,
  Modal,
  Radio,
  Space,
  Tag,
} from 'antd';
import { memo, useState } from 'react';
import { AppCard } from '@/components/ui/AppCard';
import { CardTitle } from '@/components/ui/CardTitle';
import { StatusTag } from '@/components/ui/StatusTag';

// 1. 私有常量
const MODAL_CLASS_NAMES = { root: 'no-drag', wrapper: 'no-drag' } as const;

// 2. 可抽离的纯逻辑/子渲染函数

// 3. 组件本体
const _BackupCard = (props: BackupCardProps) => {
  useLingui();

  // ① 变量声明、解构
  const { isExporting, isSelecting, isImporting, onExport, onSelectBackup, onImport } = props;

  // ② 组件状态
  const [includeCredentials, setIncludeCredentials] = useState(false);
  const [exportPassphrase, setExportPassphrase] = useState('');
  const [exportPassphraseConfirm, setExportPassphraseConfirm] = useState('');

  const [selectedBackup, setSelectedBackup] = useState<SelectBackupResult | null>(null);
  const [importMode, setImportMode] = useState<BackupImportMode>('merge');
  const [importPassphrase, setImportPassphrase] = useState('');
  const [skipCredentials, setSkipCredentials] = useState(false);

  // ③ 网络IO

  // ④ 数据转换 / 派生
  const passphraseMismatch =
    includeCredentials &&
    exportPassphraseConfirm.length > 0 &&
    exportPassphrase !== exportPassphraseConfirm;
  const canExport =
    !includeCredentials ||
    (exportPassphrase.trim().length > 0 && exportPassphrase === exportPassphraseConfirm);

  const preview = selectedBackup?.preview;
  const needImportPassphrase = Boolean(preview?.hasEncryptedCredentials && !skipCredentials);
  const canConfirmImport =
    Boolean(selectedBackup?.filePath) &&
    (!needImportPassphrase || importPassphrase.trim().length > 0);

  // ⑤ 逻辑处理函数
  const handleTriggerExport = async () => {
    if (!canExport) return;
    const ok = await onExport({
      includeCredentials,
      passphrase: includeCredentials ? exportPassphrase.trim() : undefined,
    });
    if (ok) {
      setExportPassphrase('');
      setExportPassphraseConfirm('');
    }
  };

  const handleOpenImportDialog = async () => {
    const res = await onSelectBackup();
    if (!res || res.cancelled || !res.filePath || !res.preview) return;
    setSelectedBackup(res);
    setImportMode('merge');
    setImportPassphrase('');
    setSkipCredentials(false);
  };

  const handleConfirmImport = async () => {
    if (!selectedBackup?.filePath || !canConfirmImport) return;
    const res = await onImport({
      filePath: selectedBackup.filePath,
      mode: importMode,
      passphrase: needImportPassphrase ? importPassphrase.trim() : undefined,
      skipCredentials,
    });
    if (res) {
      setSelectedBackup(null);
      setImportPassphrase('');
    }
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
              subtitle={t`单文件 JSON 快照导入导出（含生词本、术语表、翻译角色与可同步偏好；不含 500 条历史记录）`}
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
                  {t`生成单文件 JSON 快照，默认不含 API Key 与 Base URL，也不包含翻译历史`}
                </span>
              </div>
              <Button
                size="small"
                icon={<CloudDownloadOutlined />}
                disabled={!canExport}
                loading={isExporting}
                onClick={handleTriggerExport}
              >
                {t`导出备份包`}
              </Button>
            </Flex>

            <Checkbox
              checked={includeCredentials}
              onChange={(e) => setIncludeCredentials(e.target.checked)}
            >
              <span className="text-xs text-foreground">
                {t`选择性包含 API Key 与 Base URL（使用迁移口令 AES-256-GCM 加密，绝不明文落盘）`}
              </span>
            </Checkbox>

            {includeCredentials && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                <Input.Password
                  size="small"
                  className="font-mono"
                  value={exportPassphrase}
                  placeholder={t`设置迁移口令（换机导入时需输入）`}
                  onChange={(e) => setExportPassphrase(e.target.value)}
                />
                <Input.Password
                  size="small"
                  className="font-mono"
                  value={exportPassphraseConfirm}
                  status={passphraseMismatch ? 'error' : undefined}
                  placeholder={t`再次确认迁移口令`}
                  onChange={(e) => setExportPassphraseConfirm(e.target.value)}
                />
              </div>
            )}

            {passphraseMismatch && (
              <Alert type="error" showIcon title={t`两次输入的迁移口令不一致`} />
            )}
          </div>

          {/* 导入迁移区块 */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-background-sunken p-3 rounded-control">
            <div className="flex-1 min-w-48">
              <span className="block text-sm font-semibold text-foreground">
                {t`导入备份迁移包`}
              </span>
              <span className="block max-w-prose text-xs text-foreground-secondary">
                {t`导入前先展示统计预检，并自动备份当前数据库与配置；支持智能合并与完整覆盖`}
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
          onCancel={() => setSelectedBackup(null)}
          destroyOnHidden
        >
          {preview && (
            <div className="flex flex-col gap-3 pt-2 text-xs">
              <Descriptions size="small" column={2} bordered>
                <Descriptions.Item label={t`生词本`}>{preview.vocabularyCount}</Descriptions.Item>
                <Descriptions.Item label={t`术语表`}>{preview.termCount}</Descriptions.Item>
                <Descriptions.Item label={t`翻译角色`}>{preview.personaCount}</Descriptions.Item>
                <Descriptions.Item label={t`偏好设置`}>{preview.settingCount}</Descriptions.Item>
                <Descriptions.Item label={t`加密凭据`} span={2}>
                  {preview.hasEncryptedCredentials ? (
                    <StatusTag tone="success">{t`包含加密 API Key / Base URL`}</StatusTag>
                  ) : (
                    <Tag>{t`不含敏感凭据`}</Tag>
                  )}
                </Descriptions.Item>
              </Descriptions>

              <Divider className="my-1" />

              <div className="flex flex-col gap-1.5">
                <span className="font-medium text-foreground">{t`冲突处理模式`}</span>
                <Radio.Group
                  value={importMode}
                  onChange={(e) => setImportMode(e.target.value as BackupImportMode)}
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

              {preview.hasEncryptedCredentials && (
                <div className="flex flex-col gap-2 bg-background-sunken p-2.5 rounded-control">
                  <Checkbox
                    checked={skipCredentials}
                    onChange={(e) => setSkipCredentials(e.target.checked)}
                  >
                    <span className="text-xs">{t`跳过凭据解密，仅导入生词/角色/普通偏好`}</span>
                  </Checkbox>
                  {!skipCredentials && (
                    <Input.Password
                      size="small"
                      className="font-mono"
                      value={importPassphrase}
                      placeholder={t`请输入导出时设置的迁移口令`}
                      onChange={(e) => setImportPassphrase(e.target.value)}
                    />
                  )}
                </div>
              )}
            </div>
          )}
        </Modal>
      </AppCard>
    </section>
  );
};

// 4. Props 类型定义
export interface BackupCardProps {
  isExporting: boolean;
  isSelecting: boolean;
  isImporting: boolean;
  onExport: (input: ExportBackupInput) => Promise<boolean>;
  onSelectBackup: () => Promise<SelectBackupResult | null>;
  onImport: (input: ImportBackupInput) => Promise<ImportBackupResult | null>;
}

// 5. 导出与 Memo
export const BackupCard = memo(_BackupCard);
