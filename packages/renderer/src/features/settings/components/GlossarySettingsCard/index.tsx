import type { SaveTermInput, TermAction, TermDto, TermMatchType } from '@app/shared/schemas/terms';
import { MAX_TERM_LENGTH, MAX_TERM_TRANSLATION_LENGTH } from '@app/shared/schemas/terms';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Button, Input, Popconfirm, Select, Skeleton, Switch } from 'antd';
import { Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { memo, useState } from 'react';
import { EmptyState } from '@/components/ui/EmptyState';
import { HairlineRow } from '@/components/ui/HairlineRow';
import { Icon } from '@/components/ui/Icon';
import { PaperCard } from '@/components/ui/PaperCard';
import { StatusTag } from '@/components/ui/StatusTag';
import { type TermValidationErrorCode, validateTermDraft } from '@/lib/glossary';
import {
  SETTINGS_POPUP_CLASS_NAMES,
  SETTINGS_ROW_DESC_INLINE_CLASS,
  SETTINGS_ROW_LABEL_STACKED_CLASS,
  SETTINGS_ROW_TITLE_CLASS,
  SETTINGS_SELECT_POPUP_CLASS_NAMES,
} from '../../lib/surface-style';

// 1. 私有常量

// 2. 可抽离的纯逻辑/子渲染函数
function resolveValidationMessage(code?: TermValidationErrorCode): string | null {
  switch (code) {
    case 'term_empty':
      return t`词条不能为空`;
    case 'term_too_long':
      return t`词条最多 ${MAX_TERM_LENGTH} 个字符`;
    case 'invalid_regex':
      return t`正则表达式语法无效，请检查括号或转义符`;
    case 'duplicate_rule':
      return t`相同词条与匹配方式的规则已存在`;
    case 'translation_empty':
      return t`选择「固定译法」时必须填写中文译文`;
    case 'translation_too_long':
      return t`固定译法最多 ${MAX_TERM_TRANSLATION_LENGTH} 个字符`;
    default:
      return null;
  }
}

function getMatchTypeLabel(matchType: TermMatchType): string {
  switch (matchType) {
    case 'exact':
      return t`完全匹配`;
    case 'contains':
      return t`包含匹配`;
    case 'regex':
      return t`正则表达式`;
  }
}

// 3. 组件本体
const _GlossarySettingsCard = (props: GlossarySettingsCardProps) => {
  // ① 变量声明、解构
  const {
    terms,
    allTerms,
    error,
    totalCount,
    keepCount,
    translateCount,
    isSaving,
    search,
    onSearchChange,
    onSaveTerm,
    onToggleEnabled,
    onDeleteTerm,
    onResetFilters,
  } = props;
  useLingui();

  // ② 组件状态
  const [editingId, setEditingId] = useState<number | undefined>(undefined);
  const [termDraft, setTermDraft] = useState('');
  const [matchTypeDraft, setMatchTypeDraft] = useState<TermMatchType>('exact');
  const [actionDraft, setActionDraft] = useState<TermAction>('keep');
  const [translationDraft, setTranslationDraft] = useState('');
  const [submitted, setSubmitted] = useState(false);

  // ③ 网络IO（由设置分组上下文注入，本组件保持纯展示）

  // ④ 数据转换 / 派生
  const safeAllTerms = allTerms ?? [];
  // 校验要扫全量术语表，因此只在「已尝试提交」后才跑（提交前每次击键不必为反馈扫全表）
  const termDraftInput = {
    term: termDraft,
    matchType: matchTypeDraft,
    action: actionDraft,
    translation: translationDraft,
  };
  const validation = submitted ? validateTermDraft(termDraftInput, safeAllTerms, editingId) : null;
  const termErrorMsg = validation ? resolveValidationMessage(validation.termError) : null;
  const translationErrorMsg = validation
    ? resolveValidationMessage(validation.translationError)
    : null;

  /** 首屏数据未返回且无错误时展示骨架屏；数据到达（含空表）或首拉失败后退出骨架 */
  const showSkeleton = allTerms === null && !error;

  const matchTypeOptions = [
    { label: t`完全匹配`, value: 'exact' },
    { label: t`包含匹配`, value: 'contains' },
    { label: t`正则表达式`, value: 'regex' },
  ];
  const actionOptions = [
    { label: t`保持不译`, value: 'keep' },
    { label: t`固定译法`, value: 'translate' },
  ];

  // ⑤ 逻辑处理函数
  const resetForm = () => {
    setEditingId(undefined);
    setTermDraft('');
    setMatchTypeDraft('exact');
    setActionDraft('keep');
    setTranslationDraft('');
    setSubmitted(false);
  };

  const handleStartEdit = (record: TermDto) => {
    setEditingId(record.id);
    setTermDraft(record.term);
    setMatchTypeDraft(record.matchType);
    setActionDraft(record.action);
    setTranslationDraft(record.translation ?? '');
    setSubmitted(false);
  };

  const handleSubmit = async () => {
    setSubmitted(true);
    const current = validateTermDraft(termDraftInput, safeAllTerms, editingId);
    if (!current.valid) return;

    const payload: SaveTermInput = {
      id: editingId,
      term: termDraft.trim(),
      matchType: matchTypeDraft,
      action: actionDraft,
      translation: actionDraft === 'translate' ? translationDraft.trim() : null,
    };

    if (await onSaveTerm(payload)) {
      resetForm();
    }
  };

  // ⑥ 组件 Effect

  // ⑦ 组件渲染

  return (
    <div data-testid="glossary-settings-card" className="flex flex-col gap-4">
      {/* 新增 / 编辑规则：纸感表单卡，增删改全部就地完成 */}
      <PaperCard
        title={editingId ? t`编辑术语规则` : t`新增术语规则`}
        subtitle={t`按规则保留英文原文或强制指定译文，修改后对下一次翻译生效`}
      >
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-[minmax(0,1.4fr)_112px_112px_minmax(0,1.4fr)_auto] md:items-start">
            <div className="flex flex-col gap-1">
              <label htmlFor="glossary-term-input" className="text-13 text-foreground-secondary">
                {t`英文词条`}
              </label>
              <Input
                id="glossary-term-input"
                data-testid="glossary-term-input"
                className="font-mono"
                maxLength={MAX_TERM_LENGTH}
                status={termErrorMsg ? 'error' : undefined}
                placeholder={t`如 Scheduler`}
                value={termDraft}
                onChange={(e) => setTermDraft(e.target.value)}
                onPressEnter={() => void handleSubmit()}
              />
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="glossary-match-select" className="text-13 text-foreground-secondary">
                {t`匹配方式`}
              </label>
              <Select
                id="glossary-match-select"
                data-testid="glossary-match-select"
                value={matchTypeDraft}
                options={matchTypeOptions}
                classNames={SETTINGS_SELECT_POPUP_CLASS_NAMES}
                onChange={(value) => setMatchTypeDraft(value as TermMatchType)}
              />
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="glossary-action-select" className="text-13 text-foreground-secondary">
                {t`处理方式`}
              </label>
              <Select
                id="glossary-action-select"
                data-testid="glossary-action-select"
                value={actionDraft}
                options={actionOptions}
                classNames={SETTINGS_SELECT_POPUP_CLASS_NAMES}
                onChange={(value) => {
                  const nextAction = value as TermAction;
                  setActionDraft(nextAction);
                  if (nextAction === 'keep') {
                    setTranslationDraft('');
                  }
                }}
              />
            </div>

            <div className="flex flex-col gap-1">
              <label
                htmlFor="glossary-translation-input"
                className="text-13 text-foreground-secondary"
              >
                {t`固定译法`}
              </label>
              <Input
                id="glossary-translation-input"
                data-testid="glossary-translation-input"
                disabled={actionDraft === 'keep'}
                maxLength={MAX_TERM_TRANSLATION_LENGTH}
                status={translationErrorMsg ? 'error' : undefined}
                placeholder={t`保持不译时留空`}
                value={translationDraft}
                onChange={(e) => setTranslationDraft(e.target.value)}
                onPressEnter={() => void handleSubmit()}
              />
            </div>

            <div className="flex items-end gap-1.5 md:pt-5">
              <Button
                type="primary"
                data-testid="glossary-submit-btn"
                loading={isSaving}
                icon={editingId ? undefined : <Icon glyph={Plus} size="sm" />}
                onClick={() => void handleSubmit()}
              >
                {editingId ? t`保存` : t`添加`}
              </Button>
              {editingId && <Button onClick={resetForm}>{t`取消`}</Button>}
            </div>
          </div>

          {(termErrorMsg || translationErrorMsg) && (
            <div role="alert" data-testid="glossary-form-error" className="text-13 text-danger">
              {termErrorMsg ?? translationErrorMsg}
            </div>
          )}
        </div>
      </PaperCard>

      {/* 规则列表：纸面 + 发丝行，两类规则各一枚状态胶囊 */}
      <PaperCard
        flush
        title={t`术语规则`}
        subtitle={t`保持不译 ${keepCount} 条 · 固定译法 ${translateCount} 条`}
        extra={
          totalCount > 0 ? (
            <Input
              size="small"
              data-testid="glossary-search-input"
              prefix={<Icon glyph={Search} size="sm" className="text-foreground-muted" />}
              allowClear
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={t`搜索词条或固定译法`}
              className="w-44"
            />
          ) : null
        }
      >
        {showSkeleton ? (
          <div className="px-4 py-3">
            <Skeleton paragraph={{ rows: 3 }} />
          </div>
        ) : allTerms === null && error ? (
          <div className="px-4 py-6">
            <EmptyState title={t`读取术语表失败`} description={error.message || t`请稍后重试`} />
          </div>
        ) : totalCount === 0 ? (
          <div className="px-4 py-6">
            <EmptyState
              title={t`还没有术语规则`}
              description={t`在上方添加词条，即可让模型保持专有名词原文或采用固定中文译法`}
            />
          </div>
        ) : terms.length === 0 ? (
          <div className="px-4 py-6">
            <EmptyState
              title={t`没有匹配的术语规则`}
              action={
                <Button size="small" type="text" onClick={onResetFilters}>
                  {t`清除筛选`}
                </Button>
              }
            />
          </div>
        ) : (
          terms.map((item, index) => (
            <HairlineRow key={item.id} first={index === 0}>
              <div
                data-testid={`glossary-row-${item.id}`}
                className={SETTINGS_ROW_LABEL_STACKED_CLASS}
              >
                <span className={`${SETTINGS_ROW_TITLE_CLASS} font-mono`}>{item.term}</span>
                <span className={SETTINGS_ROW_DESC_INLINE_CLASS}>
                  <span>{getMatchTypeLabel(item.matchType)}</span>
                  {item.action === 'keep' ? (
                    <StatusTag tone="info">{t`保持不译`}</StatusTag>
                  ) : (
                    <StatusTag tone="success">{t`固定译法「${item.translation ?? ''}」`}</StatusTag>
                  )}
                  {!item.enabled && <StatusTag tone="neutral">{t`已停用`}</StatusTag>}
                </span>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <Switch
                  size="small"
                  checked={item.enabled}
                  aria-label={t`启用术语 ${item.term}`}
                  onChange={(enabled) => onToggleEnabled(item, enabled)}
                />
                <Button
                  type="text"
                  size="small"
                  data-testid={`glossary-edit-${item.id}`}
                  icon={<Icon glyph={Pencil} size="sm" />}
                  onClick={() => handleStartEdit(item)}
                >
                  {t`编辑`}
                </Button>
                <Popconfirm
                  classNames={SETTINGS_POPUP_CLASS_NAMES}
                  title={t`删除这条术语规则？`}
                  description={t`删除后不再对该词条做保留或固定译法约束`}
                  okText={t`删除`}
                  cancelText={t`取消`}
                  okButtonProps={{ size: 'small', danger: true }}
                  cancelButtonProps={{ size: 'small' }}
                  onConfirm={() => onDeleteTerm(item)}
                >
                  <Button
                    type="text"
                    size="small"
                    danger
                    data-testid={`glossary-delete-${item.id}`}
                    icon={<Icon glyph={Trash2} size="sm" />}
                  >
                    {t`删除`}
                  </Button>
                </Popconfirm>
              </div>
            </HairlineRow>
          ))
        )}
      </PaperCard>
    </div>
  );
};

// 4. Props 类型定义
export interface GlossarySettingsCardProps {
  /** 当前筛选结果（渲染用） */
  terms: TermDto[];
  /** 全量规则（首屏未返回时为 null，同时作为重复校验的比对基准） */
  allTerms: TermDto[] | null;
  error?: Error | undefined;
  totalCount: number;
  keepCount: number;
  translateCount: number;
  isSaving: boolean;
  search: string;
  onSearchChange: (value: string) => void;
  onSaveTerm: (input: SaveTermInput) => Promise<boolean>;
  onToggleEnabled: (record: TermDto, enabled: boolean) => void;
  onDeleteTerm: (record: TermDto) => void;
  onResetFilters: () => void;
}

// 5. 导出与 Memo
export const GlossarySettingsCard = memo(_GlossarySettingsCard);
