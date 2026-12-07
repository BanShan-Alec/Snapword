import {
  CheckSquareOutlined,
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import type { SaveTermInput, TermAction, TermDto, TermMatchType } from '@app/shared/schemas/terms';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Button, Checkbox, Empty, Input, Select, Switch, Tag } from 'antd';
import { clsx } from 'clsx';
import { memo, useState } from 'react';
import { AppCard } from '@/components/ui/AppCard';
import { CardTitle } from '@/components/ui/CardTitle';
import { StatusTag } from '@/components/ui/StatusTag';
import {
  MAX_TERM_LENGTH,
  MAX_TERM_TRANSLATION_LENGTH,
  type TermValidationErrorCode,
  type VocabSubView,
  validateTermDraft,
} from '../../lib/vocabularyHelpers';

// 1. 私有常量
const SELECT_POPUP_CLASS_NAMES = { popup: { root: 'no-drag' } } as const;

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
const _GlossaryPanel = (props: GlossaryPanelProps) => {
  useLingui();

  // ① 变量声明、解构
  const {
    terms,
    allTerms,
    totalCount,
    loading,
    isSaving,
    search,
    onSearchChange,
    selectedIds,
    onToggleSelectId,
    onToggleSelectAll,
    onResetFilters,
    onSaveTerm,
    onToggleEnabled,
    onRequestDeleteSingle,
    onRequestDeleteBatch,
    onChangeSubView,
  } = props;

  // ② 组件状态
  const [editingId, setEditingId] = useState<number | undefined>(undefined);
  const [termDraft, setTermDraft] = useState('');
  const [matchTypeDraft, setMatchTypeDraft] = useState<TermMatchType>('exact');
  const [actionDraft, setActionDraft] = useState<TermAction>('keep');
  const [translationDraft, setTranslationDraft] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [batchMode, setBatchMode] = useState(false);

  // ③ 网络IO

  // ④ 数据转换 / 派生
  const validation = validateTermDraft(
    {
      term: termDraft,
      matchType: matchTypeDraft,
      action: actionDraft,
      translation: translationDraft,
    },
    allTerms,
    editingId,
  );
  const termErrorMsg = submitted ? resolveValidationMessage(validation.termError) : null;
  const translationErrorMsg = submitted
    ? resolveValidationMessage(validation.translationError)
    : null;

  const filteredIds = terms.map((item) => item.id);
  const allSelected = filteredIds.length > 0 && filteredIds.every((id) => selectedIds.includes(id));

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
    if (!validation.valid) return;

    const payload: SaveTermInput = {
      id: editingId,
      term: termDraft.trim(),
      matchType: matchTypeDraft,
      action: actionDraft,
      translation: actionDraft === 'translate' ? translationDraft.trim() : null,
    };

    const ok = await onSaveTerm(payload);
    if (ok) {
      resetForm();
    }
  };

  const handleToggleBatch = () => {
    setBatchMode((prev) => !prev);
  };

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  return (
    <div
      data-testid="glossary-panel"
      className="flex-1 min-h-0 overflow-y-auto stable-scrollbar px-8 py-6 pb-12"
    >
      <div className="max-w-3xl mx-auto flex flex-col gap-5">
        {/* 页头 */}
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="flex flex-col gap-1">
            <h1 className="m-0 text-xl font-bold text-foreground leading-tight">{t`术语表`}</h1>
            <p className="m-0 text-13 leading-relaxed text-foreground-secondary max-w-prose">
              {t`精确控制高频专有名词的保留或固定译法，在句段翻译时自动注入约束；修改后对新的翻译生效，进行中的翻译不受影响。`}
            </p>
          </div>
          <Button
            size="small"
            data-testid="glossary-back-to-words-btn"
            onClick={() => onChangeSubView('words')}
          >
            {t`返回生词本`}
          </Button>
        </div>

        {/* 新增 / 编辑术语规则表单（纸感表单卡） */}
        <AppCard
          title={
            <CardTitle
              title={editingId ? t`编辑术语保护规则` : t`新增术语保护规则`}
              subtitle={t`支持完全匹配、包含匹配或正则表达式，按规则保留英文原文或强制指定译文`}
            />
          }
        >
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1.4fr)_112px_112px_minmax(0,1.4fr)_auto] gap-2.5 items-start">
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="glossary-term-input"
                  className="text-xs text-foreground-secondary font-medium"
                >
                  {t`英文词条`}
                </label>
                <Input
                  id="glossary-term-input"
                  size="middle"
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
                <label
                  htmlFor="glossary-match-select"
                  className="text-xs text-foreground-secondary font-medium"
                >
                  {t`匹配方式`}
                </label>
                <Select
                  id="glossary-match-select"
                  size="middle"
                  data-testid="glossary-match-select"
                  value={matchTypeDraft}
                  options={matchTypeOptions}
                  classNames={SELECT_POPUP_CLASS_NAMES}
                  onChange={(value) => setMatchTypeDraft(value as TermMatchType)}
                />
              </div>

              <div className="flex flex-col gap-1">
                <label
                  htmlFor="glossary-action-select"
                  className="text-xs text-foreground-secondary font-medium"
                >
                  {t`处理方式`}
                </label>
                <Select
                  id="glossary-action-select"
                  size="middle"
                  data-testid="glossary-action-select"
                  value={actionDraft}
                  options={actionOptions}
                  classNames={SELECT_POPUP_CLASS_NAMES}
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
                  className="text-xs text-foreground-secondary font-medium"
                >
                  {t`固定译法`}
                </label>
                <Input
                  id="glossary-translation-input"
                  size="middle"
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
                  size="middle"
                  data-testid="glossary-submit-btn"
                  loading={isSaving}
                  icon={editingId ? undefined : <PlusOutlined />}
                  onClick={() => void handleSubmit()}
                >
                  {editingId ? t`保存` : t`添加`}
                </Button>
                {editingId && (
                  <Button size="middle" onClick={resetForm}>
                    {t`取消`}
                  </Button>
                )}
              </div>
            </div>

            {(termErrorMsg || translationErrorMsg) && (
              <div role="alert" data-testid="glossary-form-error" className="text-xs text-danger">
                {termErrorMsg ?? translationErrorMsg}
              </div>
            )}
          </div>
        </AppCard>

        {/* 搜索与批量工具条（仅存在数据时展示） */}
        {totalCount > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <Input
              size="middle"
              data-testid="glossary-search-input"
              prefix={<SearchOutlined className="text-foreground-muted" />}
              allowClear
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={t`搜索词条或固定译法...`}
              className="max-w-xs"
            />

            <div className="flex items-center gap-2">
              {batchMode && terms.length > 0 && (
                <>
                  <Checkbox
                    checked={allSelected}
                    indeterminate={selectedIds.length > 0 && !allSelected}
                    onChange={onToggleSelectAll}
                  >
                    <span className="text-xs text-foreground-secondary">{t`全选`}</span>
                  </Checkbox>
                  <Button
                    size="small"
                    danger
                    data-testid="glossary-batch-delete-btn"
                    disabled={selectedIds.length === 0}
                    icon={<DeleteOutlined />}
                    onClick={onRequestDeleteBatch}
                  >
                    {t`删除所选 (${selectedIds.length})`}
                  </Button>
                </>
              )}

              <Button
                size="small"
                icon={<CheckSquareOutlined />}
                onClick={handleToggleBatch}
                className={clsx(
                  batchMode ? 'text-primary-text font-semibold border-border-accent' : '',
                )}
              >
                {batchMode ? t`完成` : t`批量管理`}
              </Button>
            </div>
          </div>
        )}

        {/* 术语规则列表 */}
        {loading && allTerms.length === 0 ? (
          <div className="flex flex-col gap-2">
            {[0, 1, 2].map((idx) => (
              <div
                key={idx}
                className="h-14 rounded-card border border-split bg-background-sunken"
              />
            ))}
          </div>
        ) : totalCount === 0 ? (
          <AppCard>
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={
                <div className="flex flex-col gap-1 text-13 text-foreground-secondary">
                  <span className="font-semibold text-foreground">{t`还没有术语保护规则`}</span>
                  <span className="text-xs text-foreground-secondary">
                    {t`在上方添加词条，即可让模型保持专有名词原文或采用固定中文译法`}
                  </span>
                </div>
              }
            />
          </AppCard>
        ) : terms.length === 0 ? (
          <AppCard>
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={
                <div className="flex flex-col items-center gap-2 text-13 text-foreground-secondary">
                  <span className="font-semibold text-foreground">{t`没有匹配的术语规则`}</span>
                  <Button size="small" onClick={onResetFilters}>
                    {t`清除筛选`}
                  </Button>
                </div>
              }
            />
          </AppCard>
        ) : (
          <div data-testid="glossary-list" className="flex flex-col gap-2">
            {terms.map((item) => {
              const checked = selectedIds.includes(item.id);
              return (
                <div
                  key={item.id}
                  data-testid={`glossary-row-${item.id}`}
                  className={clsx(
                    'rounded-card border px-4 py-3 flex items-center justify-between gap-3 transition-colors duration-150',
                    editingId === item.id
                      ? 'border-primary bg-background-sunken'
                      : 'border-split bg-canvas hover:border-border',
                    !item.enabled && 'opacity-70',
                  )}
                >
                  <div className="flex items-center gap-2.5 flex-wrap min-w-0">
                    {batchMode && (
                      <Checkbox
                        aria-label={t`选择术语 ${item.term}`}
                        checked={checked}
                        onChange={() => onToggleSelectId(item.id)}
                      />
                    )}
                    <span className="code-token font-semibold">{item.term}</span>
                    <Tag className="m-0 text-xs">{getMatchTypeLabel(item.matchType)}</Tag>
                    {item.action === 'keep' ? (
                      <StatusTag tone="info">{t`保持不译`}</StatusTag>
                    ) : (
                      <StatusTag tone="success">
                        {t`固定译法「${item.translation ?? ''}」`}
                      </StatusTag>
                    )}
                    {!item.enabled && <Tag className="m-0 text-xs">{t`已停用`}</Tag>}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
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
                      icon={<EditOutlined />}
                      onClick={() => handleStartEdit(item)}
                    >
                      {t`编辑`}
                    </Button>
                    <Button
                      type="text"
                      size="small"
                      danger
                      data-testid={`glossary-delete-${item.id}`}
                      icon={<DeleteOutlined />}
                      onClick={() => onRequestDeleteSingle(item)}
                    >
                      {t`删除`}
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

// 4. Props 类型定义
export interface GlossaryPanelProps {
  terms: TermDto[];
  allTerms: TermDto[];
  totalCount: number;
  loading: boolean;
  isSaving: boolean;
  search: string;
  onSearchChange: (value: string) => void;
  selectedIds: number[];
  onToggleSelectId: (id: number) => void;
  onToggleSelectAll: () => void;
  onResetFilters: () => void;
  onSaveTerm: (input: SaveTermInput) => Promise<boolean>;
  onToggleEnabled: (record: TermDto, enabled: boolean) => void;
  onRequestDeleteSingle: (record: TermDto) => void;
  onRequestDeleteBatch: () => void;
  onChangeSubView: (view: VocabSubView) => void;
}

// 5. 导出与 Memo
export const GlossaryPanel = memo(_GlossaryPanel);
