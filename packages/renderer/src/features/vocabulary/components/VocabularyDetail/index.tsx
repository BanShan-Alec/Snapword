import { CopyOutlined, DeleteOutlined, GlobalOutlined, PlusOutlined } from '@ant-design/icons';
import type { VocabularyRecordDto } from '@app/shared/schemas/vocabulary';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { App, Button, Empty, Input, Tag } from 'antd';
import { memo, useState } from 'react';
import {
  formatVocabularyCopyText,
  MAX_TAG_LENGTH,
  MAX_TAGS_PER_WORD,
  splitSentenceHighlightSegments,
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
      <div className="flex flex-1 items-center justify-center px-8 py-12">
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={
            <div className="flex flex-col gap-1 text-13 text-foreground-secondary max-w-sm">
              <span className="font-semibold text-foreground">{t`暂无选中的生词`}</span>
              <span className="text-xs text-foreground-secondary">
                {t`从左侧生词列表点选词条查看完整语境义与原句摘录，或在翻译页点击收藏图标加入新词。`}
              </span>
            </div>
          }
        />
      </div>
    );
  }

  const createdDate = formatSavedTimestamp(word.createdAt);
  const snippetSegments = word.contextSnippet
    ? splitSentenceHighlightSegments(word.contextSnippet, word.word)
    : [];
  const hasSourceMeta = Boolean(word.sourceTitle || word.sourceDomain);

  return (
    <div
      data-testid="vocab-detail-pane"
      className="relative flex-1 min-w-0 min-h-0 flex flex-col bg-canvas"
    >
      <div className="flex-1 min-h-0 overflow-y-auto stable-scrollbar px-8 py-6 pb-14">
        <div className="max-w-2xl flex flex-col gap-5">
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
                  <span className="rounded-full border border-split bg-background-sunken px-2.5 py-0.5 font-mono text-xs tabular-nums text-foreground-secondary">
                    {t`收藏于 ${createdDate}`}
                  </span>
                )}
              </div>

              {/* 标签管理 */}
              <div className="flex flex-wrap items-center gap-1.5" data-testid="vocab-detail-tags">
                {word.tags.map((tg) => (
                  <Tag
                    key={tg}
                    closable={!savingTags}
                    onClose={(e) => {
                      e.preventDefault();
                      void handleRemoveTag(tg);
                    }}
                    className="m-0 text-xs"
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
                      type="dashed"
                      data-testid="vocab-add-tag-btn"
                      disabled={savingTags}
                      icon={<PlusOutlined />}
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
                icon={<CopyOutlined />}
                onClick={() => void handleCopy()}
              >
                {t`复制释义`}
              </Button>
              <Button
                size="small"
                data-testid="vocab-delete-btn"
                icon={<DeleteOutlined />}
                onClick={() => onRequestDelete(word)}
                className="border-danger-border bg-danger-soft text-danger hover:bg-danger-soft-hover"
              >
                {t`删除`}
              </Button>
            </div>
          </div>

          {/* 语境义高亮框（3px 栗棕左刻线 + 中性暖灰底） */}
          {(word.contextSense || word.contextSnippet || hasSourceMeta) && (
            <section
              aria-label={t`语境释义`}
              className="rounded-panel border border-border-accent border-l-[3px] border-l-primary bg-background-sunken p-4 flex flex-col gap-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-primary-text">{t`收藏时的语境释义`}</span>
                {word.sourceDomain && (
                  <span className="inline-flex items-center gap-1 font-mono text-xs text-foreground-secondary">
                    <GlobalOutlined className="text-xs" />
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
                <div className="border-t border-split pt-2.5 flex flex-col gap-1">
                  <span className="text-xs font-medium text-foreground-muted">
                    {t`自动采集的原句上下文（只读）`}
                  </span>
                  <p className="m-0 text-13 leading-relaxed text-foreground-secondary select-text">
                    「
                    {snippetSegments.map((seg, idx) =>
                      seg.highlight ? (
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

          {/* 完整词典义项 */}
          {word.senses.length > 0 && (
            <section aria-label={t`完整词典义项`} className="flex flex-col gap-2.5">
              <h2 className="m-0 text-xs font-semibold uppercase tracking-wider text-foreground-muted">
                {t`完整词典义项`}
              </h2>
              <div className="flex flex-col gap-2">
                {word.senses.map((sense, idx) => (
                  <div
                    key={`${sense.pos}-${idx}`}
                    className="rounded-card border border-split bg-canvas px-4 py-3 flex flex-col gap-1.5"
                  >
                    <div className="flex items-baseline gap-2.5">
                      <span className="shrink-0 rounded-chip border border-border-accent bg-background-sunken px-1.5 py-0.5 font-mono text-xs font-semibold text-foreground-secondary">
                        {sense.pos}
                      </span>
                      <span className="text-sm leading-relaxed text-foreground select-text">
                        {sense.def}
                      </span>
                    </div>
                    {sense.example && (
                      <p className="m-0 pl-1 text-xs italic leading-relaxed text-foreground-secondary select-text">
                        {sense.example}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </section>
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
