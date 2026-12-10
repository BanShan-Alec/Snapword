import type { VocabularyRecordDto } from '@app/shared/schemas/vocabulary';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { App, Button, Input, Tag } from 'antd';
import { clsx } from 'clsx';
import { Copy, Globe, Plus, Trash2 } from 'lucide-react';
import { memo, useState } from 'react';
import { EmptyState } from '@/components/ui/EmptyState';
import { HairlineRow } from '@/components/ui/HairlineRow';
import { Icon } from '@/components/ui/Icon';
import { PaperCard } from '@/components/ui/PaperCard';
import { StatusTag } from '@/components/ui/StatusTag';
import { splitHighlightSegments } from '@/lib/highlight';
import {
  formatVocabularyCopyText,
  MAX_TAG_LENGTH,
  MAX_TAGS_PER_WORD,
  resolveMatchedSenseIndex,
} from '../../lib/vocabularyHelpers';

// 1. 私有常量

// 2. 可抽离的纯逻辑/子渲染函数
function formatSavedTimestamp(iso: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(undefined, {
    dateStyle: 'short',
    timeStyle: 'short',
  });
}

// 3. 组件本体
const _VocabularyDetail = (props: VocabularyDetailProps) => {
  useLingui();
  const { message } = App.useApp();

  // ① 变量声明、解构
  const { word, onRequestDelete, onUpdateTags } = props;

  // ② 组件状态
  const [addingTag, setAddingTag] = useState(false);
  const [tagDraft, setTagDraft] = useState('');
  const [savingTags, setSavingTags] = useState(false);

  // ③ 网络IO

  // ④ 数据转换 / 派生

  // ⑤ 逻辑处理函数
  const handleCopy = async () => {
    if (!word) return;
    try {
      await navigator.clipboard.writeText(formatVocabularyCopyText(word));
      message.success(t`已复制「${word.word}」的完整释义`);
    } catch {
      message.error(t`复制失败，请检查剪贴板权限`);
    }
  };

  const handleAddTagSubmit = async () => {
    if (!word) return;
    const clean = tagDraft.trim();
    setAddingTag(false);
    setTagDraft('');
    if (!clean) return;
    if (word.tags.includes(clean)) {
      message.info(t`标签「${clean}」已存在`);
      return;
    }
    if (word.tags.length >= MAX_TAGS_PER_WORD) {
      message.warning(t`每个生词最多保留 ${MAX_TAGS_PER_WORD} 个标签`);
      return;
    }
    setSavingTags(true);
    try {
      await onUpdateTags(word, [...word.tags, clean]);
    } finally {
      setSavingTags(false);
    }
  };

  const handleRemoveTag = async (tagToRemove: string) => {
    if (!word) return;
    const nextTags = word.tags.filter((item) => item !== tagToRemove);
    setSavingTags(true);
    try {
      await onUpdateTags(word, nextTags);
    } finally {
      setSavingTags(false);
    }
  };

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  if (!word) {
    return (
      <div className="flex flex-1 items-center justify-center px-8">
        <EmptyState
          title={t`暂无选中的生词`}
          description={t`从左侧生词列表点选词条查看完整语境义与原句摘录，或在翻译页点击收藏图标加入新词。`}
        />
      </div>
    );
  }

  const createdDate = formatSavedTimestamp(word.createdAt);
  const snippetSegments = word.contextSnippet
    ? splitHighlightSegments(word.contextSnippet, word.word)
    : [];
  const hasContextBlock = Boolean(word.contextSense || word.contextSnippet || word.sourceTitle);
  const matchedSenseIndex = resolveMatchedSenseIndex(word);

  return (
    <div
      data-testid="vocab-detail-pane"
      className="relative flex-1 min-w-0 min-h-0 flex flex-col bg-canvas"
    >
      <div className="flex-1 min-h-0 overflow-y-auto stable-scrollbar px-8 py-6 pb-16">
        <div className="max-w-[600px] flex flex-col gap-5">
          {/* 词头与动作栏 */}
          <div className="flex items-start justify-between gap-4">
            <div className="flex flex-col gap-2 min-w-0">
              <div className="flex items-baseline gap-3 flex-wrap">
                <h1
                  data-testid="vocab-detail-word"
                  className="m-0 text-2xl font-bold tracking-tight text-foreground leading-tight"
                >
                  {word.word}
                </h1>
                {createdDate && (
                  <span className="rounded-pill bg-background-sunken px-2.5 py-0.5 font-mono text-xs tabular-nums text-foreground-secondary">
                    {t`收藏于 ${createdDate}`}
                  </span>
                )}
              </div>

              {/* 标签管理：胶囊无边框，间距交给父级 gap */}
              <div className="flex flex-wrap items-center gap-1.5" data-testid="vocab-detail-tags">
                {word.tags.map((tg) => (
                  <Tag
                    key={tg}
                    bordered={false}
                    closable={!savingTags}
                    onClose={(e) => {
                      e.preventDefault();
                      void handleRemoveTag(tg);
                    }}
                    className="m-0 rounded-chip bg-background-sunken text-xs text-foreground-secondary"
                  >
                    {tg}
                  </Tag>
                ))}
                {addingTag ? (
                  <Input
                    autoFocus
                    size="small"
                    data-testid="vocab-add-tag-input"
                    maxLength={MAX_TAG_LENGTH}
                    value={tagDraft}
                    placeholder={t`输入标签后回车`}
                    className="w-32"
                    onChange={(e) => setTagDraft(e.target.value)}
                    onPressEnter={() => void handleAddTagSubmit()}
                    onBlur={() => void handleAddTagSubmit()}
                  />
                ) : (
                  word.tags.length < MAX_TAGS_PER_WORD && (
                    <Button
                      size="small"
                      type="text"
                      data-testid="vocab-add-tag-btn"
                      disabled={savingTags}
                      icon={<Icon glyph={Plus} size="sm" />}
                      onClick={() => setAddingTag(true)}
                      className="h-6 px-2 text-xs text-foreground-secondary"
                    >
                      {t`添加标签`}
                    </Button>
                  )
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <Button
                size="small"
                data-testid="vocab-copy-btn"
                icon={<Icon glyph={Copy} size="sm" />}
                onClick={() => void handleCopy()}
                className="bg-paper"
              >
                {t`复制释义`}
              </Button>
              <Button
                size="small"
                data-testid="vocab-delete-btn"
                icon={<Icon glyph={Trash2} size="sm" />}
                onClick={() => onRequestDelete(word)}
                className="border-danger-border bg-danger-soft text-danger hover:bg-danger-soft-hover"
              >
                {t`删除`}
              </Button>
            </div>
          </div>

          {/* 语境义高亮框（2px 栗棕左刻线 + 中性暖灰底） */}
          {hasContextBlock && (
            <section
              aria-label={t`语境释义`}
              className="rounded-panel border border-border-accent border-l-2 border-l-primary bg-background-sunken p-4 flex flex-col gap-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-primary-text">{t`收藏时的语境释义`}</span>
                {word.sourceDomain && (
                  <span className="inline-flex items-center gap-1 font-mono text-xs text-foreground-secondary">
                    <Icon glyph={Globe} size="sm" className="text-xs" />
                    <span>{word.sourceDomain}</span>
                  </span>
                )}
              </div>

              {word.contextSense && (
                <p className="m-0 text-base font-medium leading-relaxed text-foreground">
                  {word.contextSense}
                </p>
              )}

              {word.contextSnippet && (
                <div className="rounded-button border-l-[3px] border-l-primary bg-paper px-3 py-2.5 flex flex-col gap-1">
                  <span className="text-xs font-medium text-foreground-muted">
                    {t`自动采集的原句上下文（只读）`}
                  </span>
                  <p className="m-0 text-13 leading-relaxed text-foreground-secondary select-text">
                    「
                    {snippetSegments.map((seg, idx) =>
                      seg.highlighted ? (
                        <mark
                          key={`${idx}-${seg.text}`}
                          className="rounded-chip bg-mark px-1 text-foreground font-semibold"
                        >
                          {seg.text}
                        </mark>
                      ) : (
                        <span key={`${idx}-${seg.text}`}>{seg.text}</span>
                      ),
                    )}
                    」
                  </p>
                </div>
              )}

              {word.sourceTitle && (
                <div className="text-xs text-foreground-muted truncate" title={word.sourceTitle}>
                  {t`来源页面：${word.sourceTitle}`}
                </div>
              )}
            </section>
          )}

          {/* 完整词典义项：纸面卡 + 发丝线分隔行，语境命中的义项单独高亮 */}
          {word.senses.length > 0 && (
            <PaperCard
              title={t`完整词典义项`}
              subtitle={t`共 ${word.senses.length} 条义项`}
              // 行内自带左右内边距与发丝线，卡体不再叠一层 padding
              bodyClassName="gap-0 px-0! py-0!"
            >
              {word.senses.map((sense, idx) => {
                const matched = idx === matchedSenseIndex;
                return (
                  <HairlineRow
                    key={`${sense.pos}-${idx}`}
                    first={idx === 0}
                    className={clsx(
                      'items-start',
                      matched && 'bg-canvas border-l-2 border-l-primary',
                    )}
                  >
                    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                      <div className="flex items-baseline gap-2.5">
                        <span className="shrink-0 rounded-chip bg-primary-light px-1.5 py-0.5 font-mono text-xs font-semibold text-primary-text">
                          {sense.pos}
                        </span>
                        <span className="text-sm leading-relaxed text-foreground select-text">
                          {sense.def}
                        </span>
                        {matched && <StatusTag tone="info">{t`语境命中`}</StatusTag>}
                      </div>
                      {sense.example && (
                        <p className="m-0 border-l-2 border-split pl-2.5 text-13 leading-relaxed text-foreground-secondary select-text">
                          {sense.example}
                        </p>
                      )}
                    </div>
                  </HairlineRow>
                );
              })}
            </PaperCard>
          )}
        </div>
      </div>

      <div
        aria-hidden="true"
        style={{
          background: 'linear-gradient(to top, var(--color-bg-canvas), transparent)',
        }}
        className="pointer-events-none absolute inset-x-0 bottom-0 h-5"
      />
    </div>
  );
};

// 4. Props 类型定义
export interface VocabularyDetailProps {
  word: VocabularyRecordDto | null;
  onRequestDelete: (record: VocabularyRecordDto) => void;
  onUpdateTags: (record: VocabularyRecordDto, tags: string[]) => Promise<boolean>;
}

// 5. 导出与 Memo
export const VocabularyDetail = memo(_VocabularyDetail);
