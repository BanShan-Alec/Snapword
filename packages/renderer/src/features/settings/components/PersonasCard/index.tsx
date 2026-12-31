import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import type { PersonaDto, SavePersonaInput } from '@shared/schemas/personas';
import { PERSONA_NAME_MAX_LENGTH, PERSONA_PROMPT_MAX_LENGTH } from '@shared/schemas/personas';
import { Button, Input, Modal, Popconfirm, Radio, Skeleton, Tooltip } from 'antd';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { memo, useState } from 'react';
import { EmptyState } from '@/components/ui/EmptyState';
import { HairlineRow } from '@/components/ui/HairlineRow';
import { Icon } from '@/components/ui/Icon';
import { PaperCard } from '@/components/ui/PaperCard';
import { StatusTag } from '@/components/ui/StatusTag';
import { type PersonaValidationErrorCode, validatePersonaDraft } from '../../lib/personas';
import {
  SETTINGS_MODAL_CLASS_NAMES,
  SETTINGS_POPUP_CLASS_NAMES,
  SETTINGS_ROW_DESC_RELAXED_CLASS,
  SETTINGS_ROW_LABEL_CLASS,
  SETTINGS_ROW_TITLE_CLASS,
} from '../../lib/surface-style';

// 1. 私有常量

// 2. 可抽离的纯逻辑/子渲染函数
function resolveValidationMessage(code?: PersonaValidationErrorCode): string | null {
  switch (code) {
    case 'name_empty':
      return t`角色名称不能为空`;
    case 'name_too_long':
      return t`角色名称最多 ${PERSONA_NAME_MAX_LENGTH} 字`;
    case 'prompt_empty':
      return t`专业背景描述不能为空`;
    case 'prompt_too_long':
      return t`专业背景描述最多 ${PERSONA_PROMPT_MAX_LENGTH} 字`;
    default:
      return null;
  }
}

// 3. 组件本体
const _PersonasCard = (props: PersonasCardProps) => {
  // ① 变量声明、解构
  const { personas, error, isLoading, onSave, onDelete, onSetDefault } = props;
  useLingui();

  // ② 组件状态
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [nameDraft, setNameDraft] = useState('');
  const [promptDraft, setPromptDraft] = useState('');
  const [submitted, setSubmitted] = useState(false);

  // ③ 网络IO（由设置分组上下文注入，本组件保持纯展示）

  // ④ 数据转换 / 派生
  const showSkeleton = personas === null && !error;
  const safePersonas = personas ?? [];
  const validation = validatePersonaDraft({ name: nameDraft, prompt: promptDraft });
  const nameErrorMsg = submitted ? resolveValidationMessage(validation.nameError) : null;
  const promptErrorMsg = submitted ? resolveValidationMessage(validation.promptError) : null;

  // ⑤ 逻辑处理函数
  const openCreateModal = () => {
    setEditingId(undefined);
    setNameDraft('');
    setPromptDraft('');
    setSubmitted(false);
    setModalOpen(true);
  };

  const openEditModal = (persona: PersonaDto) => {
    setEditingId(persona.id);
    setNameDraft(persona.name);
    setPromptDraft(persona.prompt);
    setSubmitted(false);
    setModalOpen(true);
  };

  const handleConfirmSave = async () => {
    setSubmitted(true);
    if (!validation.valid) return;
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
    <div data-testid="personas-card" className="flex flex-col gap-4">
      <PaperCard
        flush
        title={t`已有角色`}
        subtitle={t`单选默认角色；系统内置的「通用技术」保底不可删除`}
        extra={
          <Button size="small" icon={<Icon glyph={Plus} size="sm" />} onClick={openCreateModal}>
            {t`新增角色`}
          </Button>
        }
      >
        {showSkeleton ? (
          <div className="px-4 py-3">
            <Skeleton paragraph={{ rows: 3 }} />
          </div>
        ) : personas === null && error ? (
          <div className="px-4 py-6">
            <EmptyState title={t`读取翻译角色失败`} description={error.message || t`请稍后重试`} />
          </div>
        ) : safePersonas.length === 0 ? (
          <div className="px-4 py-6">
            <EmptyState
              title={t`暂无翻译角色`}
              description={t`新增一个角色，为特定写作场景固定翻译语气与专业背景`}
            />
          </div>
        ) : (
          safePersonas.map((persona, index) => (
            <HairlineRow key={persona.id} first={index === 0}>
              <Radio
                aria-label={t`设为默认角色 ${persona.name}`}
                checked={persona.isDefault}
                disabled={isLoading || persona.isDefault}
                onChange={() => onSetDefault(persona.id)}
                className="mt-0.5 shrink-0"
              />
              <div className={`${SETTINGS_ROW_LABEL_CLASS} ps-2.5`}>
                <span className="flex flex-wrap items-center gap-2">
                  <span className={SETTINGS_ROW_TITLE_CLASS}>{persona.name}</span>
                  {persona.isDefault && <StatusTag tone="info">{t`当前默认`}</StatusTag>}
                  {persona.isSystem && <StatusTag tone="neutral">{t`系统内置`}</StatusTag>}
                </span>
                <span className={SETTINGS_ROW_DESC_RELAXED_CLASS}>{persona.prompt}</span>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  size="small"
                  type="text"
                  icon={<Icon glyph={Pencil} size="sm" />}
                  onClick={() => openEditModal(persona)}
                >
                  {t`编辑`}
                </Button>
                {persona.isSystem ? (
                  <Tooltip
                    classNames={SETTINGS_POPUP_CLASS_NAMES}
                    title={t`系统内置保底角色不可删除`}
                  >
                    <Button
                      size="small"
                      type="text"
                      danger
                      disabled
                      icon={<Icon glyph={Trash2} size="sm" />}
                    >
                      {t`删除`}
                    </Button>
                  </Tooltip>
                ) : (
                  <Popconfirm
                    classNames={SETTINGS_POPUP_CLASS_NAMES}
                    title={t`确认删除该角色？`}
                    description={t`若为当前默认角色，将自动回退至「通用技术」，不会删除已收藏生词。`}
                    okText={t`删除`}
                    cancelText={t`取消`}
                    okButtonProps={{ size: 'small', danger: true }}
                    cancelButtonProps={{ size: 'small' }}
                    onConfirm={() => onDelete(persona.id)}
                  >
                    <Button
                      size="small"
                      type="text"
                      danger
                      icon={<Icon glyph={Trash2} size="sm" />}
                    >
                      {t`删除`}
                    </Button>
                  </Popconfirm>
                )}
              </div>
            </HairlineRow>
          ))
        )}
      </PaperCard>

      <Modal
        open={modalOpen}
        width={440}
        classNames={SETTINGS_MODAL_CLASS_NAMES}
        title={editingId ? t`编辑翻译角色` : t`新增翻译角色`}
        okText={t`保存`}
        cancelText={t`取消`}
        okButtonProps={{ size: 'small', disabled: !validation.valid, loading: isLoading }}
        cancelButtonProps={{ size: 'small' }}
        onOk={handleConfirmSave}
        onCancel={() => setModalOpen(false)}
        destroyOnHidden
      >
        <div className="flex flex-col gap-3 pt-2">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="persona-name-input" className="text-13 text-foreground-secondary">
              {t`角色名称（最多 ${PERSONA_NAME_MAX_LENGTH} 字）`}
            </label>
            <Input
              id="persona-name-input"
              maxLength={PERSONA_NAME_MAX_LENGTH}
              showCount
              status={nameErrorMsg ? 'error' : undefined}
              value={nameDraft}
              placeholder={t`例如：前端工程师 / 金融量化 / 生物医学`}
              onChange={(e) => setNameDraft(e.target.value)}
            />
            {nameErrorMsg && (
              <span role="alert" className="text-13 text-danger">
                {nameErrorMsg}
              </span>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="persona-prompt-input" className="text-13 text-foreground-secondary">
              {t`专业背景描述（最多 ${PERSONA_PROMPT_MAX_LENGTH} 字）`}
            </label>
            <Input.TextArea
              id="persona-prompt-input"
              rows={4}
              maxLength={PERSONA_PROMPT_MAX_LENGTH}
              showCount
              status={promptErrorMsg ? 'error' : undefined}
              value={promptDraft}
              placeholder={t`例如：精通 React、TypeScript 与浏览器底层标准的资深前端工程师`}
              onChange={(e) => setPromptDraft(e.target.value)}
            />
            {promptErrorMsg && (
              <span role="alert" className="text-13 text-danger">
                {promptErrorMsg}
              </span>
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
};

// 4. Props 类型定义
export interface PersonasCardProps {
  personas: PersonaDto[] | null;
  error?: Error | undefined;
  isLoading: boolean;
  onSave: (input: SavePersonaInput) => Promise<boolean>;
  onDelete: (id: string) => Promise<void>;
  onSetDefault: (id: string) => Promise<void>;
}

// 5. 导出与 Memo
export const PersonasCard = memo(_PersonasCard);
