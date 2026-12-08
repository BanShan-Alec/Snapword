import { DeleteOutlined, EditOutlined, PlusOutlined, UserOutlined } from '@ant-design/icons';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import type { PersonaDto, SavePersonaInput } from '@shared/schemas/personas';
import {
  Button,
  Empty,
  Flex,
  Input,
  Modal,
  Popconfirm,
  Radio,
  Space,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import { memo, useState } from 'react';
import { AppCard } from '@/components/ui/AppCard';
import { CardTitle } from '@/components/ui/CardTitle';
import { StatusTag } from '@/components/ui/StatusTag';

// 1. 私有常量
const POPUP_CLASS_NAMES = { root: 'no-drag' } as const;
const MODAL_CLASS_NAMES = { root: 'no-drag', wrapper: 'no-drag' } as const;

// 2. 可抽离的纯逻辑/子渲染函数

// 3. 组件本体
const _PersonasCard = (props: PersonasCardProps) => {
  useLingui();

  // ① 变量声明、解构
  const { personas, isLoading, onSave, onDelete, onSetDefault } = props;

  // ② 组件状态
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [nameDraft, setNameDraft] = useState('');
  const [promptDraft, setPromptDraft] = useState('');

  // ③ 网络IO

  // ④ 数据转换 / 派生
  const canSubmit = nameDraft.trim().length > 0 && promptDraft.trim().length > 0;

  // ⑤ 逻辑处理函数
  const openCreateModal = () => {
    setEditingId(undefined);
    setNameDraft('');
    setPromptDraft('');
    setModalOpen(true);
  };

  const openEditModal = (persona: PersonaDto) => {
    setEditingId(persona.id);
    setNameDraft(persona.name);
    setPromptDraft(persona.prompt);
    setModalOpen(true);
  };

  const handleConfirmSave = async () => {
    if (!canSubmit) return;
    const ok = await onSave({
      id: editingId,
      name: nameDraft.trim(),
      prompt: promptDraft.trim(),
    });
    if (ok) {
      setModalOpen(false);
    }
  };

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  return (
    <section
      id="settings-section-personas"
      data-settings-section="personas"
      aria-labelledby="settings-heading-personas"
      className="scroll-mt-4"
    >
      <AppCard
        title={
          <div id="settings-heading-personas">
            <CardTitle
              icon={<UserOutlined />}
              title={t`翻译角色`}
              subtitle={t`自定义专业背景，用于无语境词义推断与领域译法偏向（随备份同步迁移）`}
            />
          </div>
        }
        extra={
          <Button size="small" icon={<PlusOutlined />} onClick={openCreateModal}>
            {t`新增角色`}
          </Button>
        }
      >
        {personas.length === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t`暂无翻译角色`} />
        ) : (
          <div className="flex flex-col gap-2.5 text-xs">
            {personas.map((persona) => (
              <div
                key={persona.id}
                className="flex items-start justify-between gap-3 bg-background-sunken p-3 rounded-control"
              >
                <div className="flex items-start gap-2.5 flex-1 min-w-0">
                  <Radio
                    aria-label={t`设为默认角色 ${persona.name}`}
                    checked={persona.isDefault}
                    disabled={isLoading}
                    onChange={() => onSetDefault(persona.id)}
                    className="mt-0.5"
                  />
                  <div className="flex-1 min-w-0">
                    <Flex align="center" gap={6} wrap="wrap">
                      <span className="text-sm font-semibold text-foreground">{persona.name}</span>
                      {persona.isDefault && <StatusTag tone="info">{t`当前默认`}</StatusTag>}
                      {persona.isSystem && <Tag>{t`系统内置`}</Tag>}
                    </Flex>
                    <Typography.Paragraph
                      type="secondary"
                      className="!mb-0 mt-1 max-w-prose text-xs leading-relaxed"
                    >
                      {persona.prompt}
                    </Typography.Paragraph>
                  </div>
                </div>

                <Space size="small">
                  <Button
                    size="small"
                    type="text"
                    icon={<EditOutlined />}
                    onClick={() => openEditModal(persona)}
                  >
                    {t`编辑`}
                  </Button>
                  {persona.isSystem ? (
                    <Tooltip classNames={POPUP_CLASS_NAMES} title={t`系统内置保底角色不可删除`}>
                      <Button size="small" type="text" danger disabled icon={<DeleteOutlined />}>
                        {t`删除`}
                      </Button>
                    </Tooltip>
                  ) : (
                    <Popconfirm
                      classNames={POPUP_CLASS_NAMES}
                      title={t`确认删除该角色？`}
                      description={t`若为当前默认角色，将自动回退至「通用技术」，不会删除已收藏生词。`}
                      okText={t`删除`}
                      cancelText={t`取消`}
                      okButtonProps={{ size: 'small', danger: true }}
                      cancelButtonProps={{ size: 'small' }}
                      onConfirm={() => onDelete(persona.id)}
                    >
                      <Button size="small" type="text" danger icon={<DeleteOutlined />}>
                        {t`删除`}
                      </Button>
                    </Popconfirm>
                  )}
                </Space>
              </div>
            ))}
          </div>
        )}

        <Modal
          open={modalOpen}
          width={440}
          classNames={MODAL_CLASS_NAMES}
          title={editingId ? t`编辑翻译角色` : t`新增翻译角色`}
          okText={t`保存`}
          cancelText={t`取消`}
          okButtonProps={{ size: 'small', disabled: !canSubmit, loading: isLoading }}
          cancelButtonProps={{ size: 'small' }}
          onOk={handleConfirmSave}
          onCancel={() => setModalOpen(false)}
          destroyOnHidden
        >
          <div className="flex flex-col gap-3 pt-2 text-xs">
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="persona-name-input"
                className="text-foreground-secondary font-semibold"
              >
                {t`角色名称（最多 12 字）`}
              </label>
              <Input
                id="persona-name-input"
                size="small"
                maxLength={12}
                showCount
                value={nameDraft}
                placeholder={t`例如：前端工程师 / 金融量化 / 生物医学`}
                onChange={(e) => setNameDraft(e.target.value)}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="persona-prompt-input"
                className="text-foreground-secondary font-semibold"
              >
                {t`专业背景描述（最多 300 字）`}
              </label>
              <Input.TextArea
                id="persona-prompt-input"
                rows={4}
                maxLength={300}
                showCount
                value={promptDraft}
                placeholder={t`例如：精通 React、TypeScript 与浏览器底层标准的资深前端工程师`}
                onChange={(e) => setPromptDraft(e.target.value)}
              />
            </div>
          </div>
        </Modal>
      </AppCard>
    </section>
  );
};

// 4. Props 类型定义
export interface PersonasCardProps {
  personas: PersonaDto[];
  isLoading: boolean;
  onSave: (input: SavePersonaInput) => Promise<boolean>;
  onDelete: (id: string) => Promise<void>;
  onSetDefault: (id: string) => Promise<void>;
}

// 5. 导出与 Memo
export const PersonasCard = memo(_PersonasCard);
